'use strict';

const express = require('express');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');
const { aggregateStats, casesFor } = require('../services/cases');
const { sourceStatus } = require('../services/sync');

const router = express.Router();
router.use('/stats', requireAuth);

/**
 * Dashboard summary.
 *  - Bureau officers get counts scoped to their own department.
 *  - Executives and admins get aggregated counts only; no complaint-level or
 *    confidential fields are ever included here.
 */
router.get('/stats/summary', (req, res) => {
  const today = new Date().toISOString().slice(0, 10);

  if (req.user.role === 'BUREAU_OFFICER') {
    const deptId = req.user.department_id;
    const complaints = db.prepare(`
      SELECT COUNT(DISTINCT c.id) n FROM complaints c
      JOIN complaint_routes r ON r.complaint_id = c.id WHERE r.department_id = ?
    `).get(deptId).n;
    const openComplaints = db.prepare(`
      SELECT COUNT(DISTINCT c.id) n FROM complaints c
      JOIN complaint_routes r ON r.complaint_id = c.id
      WHERE r.department_id = ? AND c.status NOT IN ('Closed','Rejected')
    `).get(deptId).n;
    const alerts = db.prepare(`
      SELECT COUNT(*) n FROM alerts WHERE (department_id = ? OR (department_id IS NULL AND bureau_id = ?)) AND status = 'NEW'
    `).get(deptId, req.user.bureau_id).n;
    const myCases = casesFor(req.user);
    const overdue = db.prepare(`
      SELECT COUNT(*) n FROM actions a
      JOIN case_participants p ON p.case_id = a.case_id AND p.user_id = ?
      WHERE a.due_date IS NOT NULL AND a.due_date < ? AND a.status NOT IN ('DONE','CANCELLED')
    `).get(req.user.id, today).n;

    return res.json({
      scope: 'DEPARTMENT',
      departmentId: deptId,
      complaints,
      openComplaints,
      newAlerts: alerts,
      cases: myCases.length,
      openCases: myCases.filter((c) => c.status === 'OPEN').length,
      overdueActions: overdue,
      sync: sourceStatus(),
    });
  }

  // Aggregate-only view for EXECUTIVE_OFFICER / ADMIN
  const totalComplaints = db.prepare('SELECT COUNT(*) n FROM complaints').get().n;
  const windowDays = 30;
  const recent = db.prepare(`SELECT COUNT(*) n FROM complaints WHERE created_at >= datetime('now', ?)`).get(`-${windowDays} days`).n;
  const byBureau = db.prepare(`
    SELECT b.id AS bureauId, b.name AS bureau, COUNT(DISTINCT c.id) AS n
    FROM complaint_routes r
    JOIN bureaus b ON b.id = r.bureau_id
    JOIN complaints c ON c.id = r.complaint_id
    GROUP BY b.id ORDER BY n DESC
  `).all();
  const byDepartment = db.prepare(`
    SELECT d.id AS departmentId, d.name AS department, b.name AS bureau, COUNT(DISTINCT c.id) AS n
    FROM complaint_routes r
    JOIN departments d ON d.id = r.department_id
    JOIN bureaus b ON b.id = d.bureau_id
    JOIN complaints c ON c.id = r.complaint_id
    GROUP BY d.id ORDER BY n DESC
  `).all();
  const byStatus = db.prepare('SELECT status, COUNT(*) n FROM complaints GROUP BY status').all();
  const alertsByType = db.prepare('SELECT type, COUNT(*) n FROM alerts GROUP BY type').all();

  return res.json({
    scope: 'AGGREGATE',
    totalComplaints,
    recentComplaints: recent,
    windowDays,
    byBureau,
    byDepartment,
    byStatus,
    alertsByType,
    cases: aggregateStats(),
    sync: sourceStatus(),
  });
});

router.get('/stats/overview', (req, res) => {
  if (!['BUREAU_OFFICER', 'EXECUTIVE_OFFICER', 'ADMIN'].includes(req.user.role)) return res.sendStatus(403);
  const days = String(req.query.days ?? '0');
  if (!['0', '30', '90', '365'].includes(days)) return res.status(400).json({error: 'Invalid period.'});
  const clauses = [], params = [];
  if (req.user.role === 'BUREAU_OFFICER') {
    clauses.push('EXISTS (SELECT 1 FROM complaint_routes r WHERE r.complaint_id = c.id AND r.department_id = ?)');
    params.push(req.user.department_id);
  }
  if (days !== '0') { clauses.push("datetime(c.created_at) >= datetime('now', ?)"); params.push('-' + days + ' days'); }
  const where = clauses.length ? ' WHERE ' + clauses.join(' AND ') : '';
  const group = (expr) => db.prepare('SELECT ' + expr + ' AS label, COUNT(*) AS n FROM complaints c' + where + ' GROUP BY 1 ORDER BY 1').all(...params);
  const statuses = group('c.status');
  const total = statuses.reduce((sum, row) => sum + row.n, 0);
  const count = (label) => statuses.find(row => row.label === label)?.n || 0;
  const closed = count('Closed'), rejected = count('Rejected');
  res.json({total, closed, rejected, open: total - closed - rejected, statuses,
    monthly: group("strftime('%Y-%m', c.created_at)"), categories: group('c.category')});
});

// Experimental complaint-based triage index, not an accreditation rating.
router.get('/stats/risk', (req, res) => {
  if (!['EXECUTIVE_OFFICER', 'ADMIN'].includes(req.user.role)) return res.sendStatus(403);
  const days = String(req.query.days ?? '0');
  if (!['0','30','90','365'].includes(days)) return res.status(400).json({error:'Invalid period.'});
  const rows = db.prepare(`WITH scoped AS (
    SELECT c.id, c.institution_id, c.category, c.urgency, c.created_at,
      c.status NOT IN ('Closed','Rejected') AS active,
      (SELECT COUNT(DISTINCT r.bureau_id) FROM complaint_routes r WHERE r.complaint_id=c.id) AS bureaus
    FROM complaints c WHERE c.institution_id IS NOT NULL
      AND (? = '0' OR datetime(c.created_at) >= datetime('now', '-' || ? || ' days'))
  ), recurring AS (
    SELECT institution_id, category FROM scoped WHERE active=1 GROUP BY institution_id, category HAVING COUNT(*) >= 3
  ) SELECT i.name, i.id, COUNT(s.id) AS total,
    SUM(CASE WHEN s.active=1 THEN 1 ELSE 0 END) AS unresolved,
    SUM(CASE WHEN s.active=1 AND lower(s.urgency) IN ('high','critical','urgent') THEN 1 ELSE 0 END) AS priority,
    SUM(CASE WHEN s.active=1 AND EXISTS (SELECT 1 FROM recurring r WHERE r.institution_id=s.institution_id AND r.category=s.category) THEN 1 ELSE 0 END) AS recurring,
    SUM(CASE WHEN s.active=1 AND datetime(s.created_at) < datetime('now','-30 days') THEN 1 ELSE 0 END) AS aged,
    SUM(CASE WHEN s.active=1 AND s.bureaus>1 THEN 1 ELSE 0 END) AS crossBureau
    FROM institutions i LEFT JOIN scoped s ON s.institution_id=i.id GROUP BY i.id,i.name`).all(days,days);
  const weights = {unresolved:30, priority:25, recurring:20, aged:15, crossBureau:10};
  const institutions = rows.map(r => {
    const score = r.total >= 5 ? Math.round(Object.entries(weights).reduce((sum,[key,w])=>sum+w*r[key]/r.total,0)) : null;
    return {...r,score,level:score===null?'Insufficient data':score>=80?'Critical':score>=60?'High':score>=30?'Moderate':'Low'};
  }).sort((a,b)=>(b.score??-1)-(a.score??-1));
  res.json({institutions,weights});
});

/** Aggregate stats for a single institution (for Executive/Admin view) */
router.get('/stats/institution/:id', (req, res) => {
  if (!['EXECUTIVE_OFFICER', 'ADMIN'].includes(req.user.role)) return res.sendStatus(403);
  const instId = req.params.id;
  const inst = db.prepare('SELECT * FROM institutions WHERE id = ?').get(instId);
  if (!inst) return res.status(404).json({ error: 'Institution not found.' });

  const total = db.prepare('SELECT COUNT(*) n FROM complaints WHERE institution_id = ?').get(instId).n;
  const open = db.prepare("SELECT COUNT(*) n FROM complaints WHERE institution_id = ? AND status NOT IN ('Closed','Rejected')").get(instId).n;
  const byDept = db.prepare(`
    SELECT d.name, b.name AS bureau, COUNT(DISTINCT r.complaint_id) AS count
    FROM complaint_routes r
    JOIN departments d ON d.id = r.department_id
    JOIN bureaus b ON b.id = d.bureau_id
    JOIN complaints c ON c.id = r.complaint_id
    WHERE c.institution_id = ?
    GROUP BY d.id ORDER BY count DESC
  `).all(instId);

  res.json({
    id: instId,
    name: inst.name,
    total,
    open,
    involvedDepts: byDept.length,
    byDepartment: byDept,
  });
});

module.exports = router;
