'use strict';

const db = require('../db');
const config = require('../config');
const { newId } = require('../lib/ids');
const { audit } = require('./audit');

const WINDOW = `-${config.alertWindowDays} days`;
const N = config.alertHotspotN;

function json(arr) {
  return JSON.stringify(arr || []);
}

/**
 * Upsert an alert by its stable dedupe key.
 * Human decisions are respected: DISMISSED and CASE_OPENED alerts are never
 * resurrected or overwritten by re-evaluation.
 */
const upsert = db.transaction((a) => {
  const existing = db.prepare('SELECT * FROM alerts WHERE dedupe_key = ?').get(a.dedupeKey);
  if (existing) {
    if (existing.status === 'NEW' || existing.status === 'ACKNOWLEDGED') {
      db.prepare(`
        UPDATE alerts SET complaint_ids = ?, counts_json = ?, message = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(json(a.complaintIds), JSON.stringify(a.counts), a.message, existing.id);
      return { created: false, alertId: existing.id };
    }
    return { created: false, alertId: existing.id, locked: true };
  }

  const id = newId('alr');
  db.prepare(`
    INSERT INTO alerts (id, type, rule, institution_id, bureau_id, department_id,
                        complaint_ids, counts_json, message, status, dedupe_key)
    VALUES (@id, @type, @rule, @institutionId, @bureauId, @departmentId,
            @complaintIds, @counts, @message, 'NEW', @dedupeKey)
  `).run({
    id,
    type: a.type,
    rule: a.rule,
    institutionId: a.institutionId || null,
    bureauId: a.bureauId || null,
    departmentId: a.departmentId || null,
    complaintIds: json(a.complaintIds),
    counts: JSON.stringify(a.counts),
    message: a.message,
    dedupeKey: a.dedupeKey,
  });
  audit({ event: 'ALERT_RAISED', target: id, details: { rule: a.rule, counts: a.counts } });
  return { created: true, alertId: id };
});

/**
 * Re-evaluate every alert rule over the current data set.
 * Idempotent: safe to call on every new complaint and every routing change.
 */
function reevaluateAlerts() {
  const created = [];

  // ---- Rule A: same-department hotspot -------------------------------------
  const hotspots = db.prepare(`
    SELECT r.department_id AS departmentId, r.bureau_id AS bureauId,
           c.institution_id AS institutionId, c.institution_name AS institutionName,
           COUNT(DISTINCT c.id) AS n,
           GROUP_CONCAT(DISTINCT c.id) AS ids
    FROM complaints c
    JOIN complaint_routes r ON r.complaint_id = c.id
    WHERE c.created_at >= datetime('now', ?)
    GROUP BY r.department_id, c.institution_id
    HAVING n >= ?
  `).all(WINDOW, N);

  for (const h of hotspots) {
    const ids = String(h.ids || '').split(',').filter(Boolean);
    const res = upsert({
      type: 'HOTSPOT',
      rule: 'A: same-department hotspot',
      institutionId: h.institutionId,
      bureauId: h.bureauId,
      departmentId: h.departmentId,
      complaintIds: ids,
      counts: { complaints: h.n, threshold: N, windowDays: config.alertWindowDays },
      message: `${h.n} complaints about "${h.institutionName}" reached this department within ${config.alertWindowDays} days (threshold ${N}).`,
      dedupeKey: `A:${h.departmentId}:${h.institutionId}`,
    });
    if (res.created) created.push(res.alertId);
  }

  // ---- Rule B: single complaint touching more than one bureau --------------
  const multiBureauComplaints = db.prepare(`
    SELECT c.id AS complaintId, c.institution_id AS institutionId, c.institution_name AS institutionName,
           COUNT(DISTINCT r.bureau_id) AS nb
    FROM complaints c
    JOIN complaint_routes r ON r.complaint_id = c.id
    GROUP BY c.id
    HAVING nb > 1
  `).all();

  for (const c of multiBureauComplaints) {
    const routes = db.prepare('SELECT DISTINCT bureau_id AS b, department_id AS d FROM complaint_routes WHERE complaint_id = ?').all(c.complaintId);
    for (const r of routes) {
      const res = upsert({
        type: 'CROSS_BUREAU_COMPLAINT',
        rule: 'B: cross-bureau complaint',
        institutionId: c.institutionId,
        bureauId: r.b,
        departmentId: r.d,
        complaintIds: [c.complaintId],
        counts: { bureaus: c.nb },
        message: `Complaint ${c.complaintId} about "${c.institutionName}" is routed to ${c.nb} bureaus and needs coordinated handling.`,
        dedupeKey: `B:${c.complaintId}:${r.d}`,
      });
      if (res.created) created.push(res.alertId);
    }
  }

  // ---- Rule C: institution appears in two or more bureaus ------------------
  const patterns = db.prepare(`
    SELECT c.institution_id AS institutionId, c.institution_name AS institutionName,
           COUNT(DISTINCT r.bureau_id) AS nb,
           COUNT(DISTINCT c.id) AS n,
           GROUP_CONCAT(DISTINCT c.id) AS ids,
           GROUP_CONCAT(DISTINCT r.bureau_id) AS bureaus
    FROM complaints c
    JOIN complaint_routes r ON r.complaint_id = c.id
    WHERE c.created_at >= datetime('now', ?)
    GROUP BY c.institution_id
    HAVING nb >= 2
  `).all(WINDOW);

  for (const p of patterns) {
    const ids = String(p.ids || '').split(',').filter(Boolean);
    const bureaus = String(p.bureaus || '').split(',').filter(Boolean);
    for (const bureauId of bureaus) {
      const res = upsert({
        type: 'CROSS_BUREAU_PATTERN',
        rule: 'C: cross-bureau institution pattern',
        institutionId: p.institutionId,
        bureauId,
        departmentId: null,
        complaintIds: ids,
        counts: { complaints: p.n, bureaus: p.nb, windowDays: config.alertWindowDays },
        message: `"${p.institutionName}" has complaints in ${p.nb} bureaus (${bureaus.join(', ')}) within ${config.alertWindowDays} days.`,
        dedupeKey: `C:${p.institutionId}:${bureauId}`,
      });
      if (res.created) created.push(res.alertId);
    }
  }

  return created;
}

/** Alerts visible to an officer: own department, or bureau-wide pattern alerts. */
function alertsFor(user) {
  if (!user || user.role !== 'BUREAU_OFFICER') return [];
  return db.prepare(`
    SELECT * FROM alerts
    WHERE department_id = ? OR (department_id IS NULL AND bureau_id = ?)
    ORDER BY created_at DESC
  `).all(user.department_id, user.bureau_id).map(decorate);
}

function decorate(row) {
  return {
    ...row,
    complaint_ids: JSON.parse(row.complaint_ids || '[]'),
    counts: JSON.parse(row.counts_json || '{}'),
    is_overdue_case: row.status === 'CASE_OPENED' ? undefined : undefined,
  };
}

function getAlert(id) {
  const row = db.prepare('SELECT * FROM alerts WHERE id = ?').get(id);
  return row ? decorate(row) : null;
}

module.exports = { reevaluateAlerts, alertsFor, getAlert, decorate };
