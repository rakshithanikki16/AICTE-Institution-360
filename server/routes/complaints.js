'use strict';

const express = require('express');
const { z } = require('zod');
const db = require('../db');
const { newId } = require('../lib/ids');
const { audit } = require('../services/audit');
const { requireAuth, requireComplaintScope } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');
const { listForOfficer, getForOfficer } = require('../services/complaints');
const { reevaluateAlerts } = require('../services/alerts');
const { exportRow, toCsv } = require('../services/privacy');

const router = express.Router();

// Scoped to this router's own paths only. A bare router.use() would run for
// every /api/* request (these routers are all mounted at /api) and would, for
// example, block GET /api/cases/aggregate for executives before it is reached.
router.use(['/complaints', '/department-requests'], requireAuth, requireComplaintScope);

router.get('/complaints', (req, res) => {
  const rows = listForOfficer(req.user, {
    status: req.query.status ? String(req.query.status) : undefined,
    institutionId: req.query.institutionId ? String(req.query.institutionId) : undefined,
    search: req.query.q ? String(req.query.q) : undefined,
  });
  res.json({ complaints: rows });
});

router.get('/complaints/export.csv', (req, res) => {
  const rows = listForOfficer(req.user, {});
  const csv = toCsv(rows.map(exportRow));
  audit({ actor: req.user, event: 'EXPORT_CSV', target: req.user.department_id, details: { count: rows.length }, ip: req.ip });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="aicte360-complaints.csv"');
  res.send(csv);
});

router.get('/complaints/:id', (req, res) => {
  const result = getForOfficer(req.user, req.params.id);
  if (result.notFound) return res.status(404).json({ error: 'Complaint not found.' });
  if (result.forbidden) return res.status(403).json({ error: 'This complaint is not routed to your department.' });
  return res.json(result);
});

const statusSchema = z.object({ status: z.enum(['Received', 'Under Review', 'Action Taken', 'Closed', 'Rejected']) });

router.post('/complaints/:id/status', validateBody(statusSchema), (req, res) => {
  const check = getForOfficer(req.user, req.params.id);
  if (check.notFound) return res.status(404).json({ error: 'Complaint not found.' });
  if (check.forbidden) return res.status(403).json({ error: 'This complaint is not routed to your department.' });
  db.prepare("UPDATE complaints SET status = ?, updated_at = datetime('now') WHERE id = ?").run(req.body.status, req.params.id);
  audit({ actor: req.user, event: 'COMPLAINT_STATUS', target: req.params.id, details: { status: req.body.status }, ip: req.ip });
  res.json({ ok: true, status: req.body.status });
});

const requestSchema = z.object({
  toDepartmentId: z.string().trim().min(1),
  reason: z.string().trim().min(10, 'Please give a reason of at least 10 characters.'),
});

/** Officer asks another department to take a complaint. */
router.post('/complaints/:id/request-department', validateBody(requestSchema), (req, res) => {
  const check = getForOfficer(req.user, req.params.id);
  if (check.notFound) return res.status(404).json({ error: 'Complaint not found.' });
  if (check.forbidden) return res.status(403).json({ error: 'This complaint is not routed to your department.' });

  const target = db.prepare('SELECT * FROM departments WHERE id = ?').get(req.body.toDepartmentId);
  if (!target) return res.status(400).json({ error: 'Unknown target department.' });
  if (target.id === req.user.department_id) return res.status(400).json({ error: 'That is already your department.' });

  const id = newId('req');
  db.prepare(`
    INSERT INTO department_requests (id, complaint_id, from_department_id, to_department_id, reason, status, requested_by)
    VALUES (?, ?, ?, ?, ?, 'PENDING', ?)
  `).run(id, req.params.id, req.user.department_id, target.id, req.body.reason, req.user.id);
  audit({ actor: req.user, event: 'DEPARTMENT_REQUESTED', target: req.params.id, details: { to: target.id, reason: req.body.reason }, ip: req.ip });
  res.status(201).json({ id });
});

/** Incoming requests addressed to the officer's own department. */
router.get('/department-requests', (req, res) => {
  const rows = db.prepare(`
    SELECT dr.*, c.subject, c.institution_name, fs.name AS from_department_name, fc.name AS from_bureau_name
    FROM department_requests dr
    JOIN complaints c ON c.id = dr.complaint_id
    JOIN departments fs ON fs.id = dr.from_department_id
    JOIN bureaus fc ON fc.id = fs.bureau_id
    WHERE dr.to_department_id = ?
    ORDER BY dr.created_at DESC
  `).all(req.user.department_id);
  res.json({ requests: rows });
});

const decisionSchema = z.object({ note: z.string().trim().optional().nullable() });

router.post('/department-requests/:id/accept', validateBody(decisionSchema), (req, res) => {
  const r = db.prepare('SELECT * FROM department_requests WHERE id = ?').get(req.params.id);
  if (!r) return res.status(404).json({ error: 'Request not found.' });
  if (r.to_department_id !== req.user.department_id) return res.status(403).json({ error: 'This request is not addressed to your department.' });
  if (r.status !== 'PENDING') return res.status(409).json({ error: 'This request has already been decided.' });

  db.prepare(`UPDATE department_requests SET status='ACCEPTED', decided_by=?, decision_note=?, decided_at=datetime('now') WHERE id=?`)
    .run(req.user.id, req.body.note || null, r.id);
  db.prepare(`
    INSERT INTO complaint_routes (id, complaint_id, bureau_id, department_id, reason, confidence, is_primary, origin)
    VALUES (?, ?, ?, ?, ?, 1.0, 0, 'REQUEST_ACCEPTED')
  `).run(newId('rte'), r.complaint_id, req.user.bureau_id, req.user.department_id, `Accepted transfer request: ${r.reason}`);
  audit({ actor: req.user, event: 'DEPARTMENT_REQUEST_ACCEPTED', target: r.complaint_id, details: { requestId: r.id }, ip: req.ip });
  reevaluateAlerts();
  res.json({ ok: true });
});

router.post('/department-requests/:id/reject', validateBody(decisionSchema), (req, res) => {
  const r = db.prepare('SELECT * FROM department_requests WHERE id = ?').get(req.params.id);
  if (!r) return res.status(404).json({ error: 'Request not found.' });
  if (r.to_department_id !== req.user.department_id) return res.status(403).json({ error: 'This request is not addressed to your department.' });
  if (r.status !== 'PENDING') return res.status(409).json({ error: 'This request has already been decided.' });

  db.prepare(`UPDATE department_requests SET status='REJECTED', decided_by=?, decision_note=?, decided_at=datetime('now') WHERE id=?`)
    .run(req.user.id, req.body.note || null, r.id);
  audit({ actor: req.user, event: 'DEPARTMENT_REQUEST_REJECTED', target: r.complaint_id, details: { requestId: r.id, note: req.body.note || null }, ip: req.ip });
  res.json({ ok: true });
});

module.exports = router;
