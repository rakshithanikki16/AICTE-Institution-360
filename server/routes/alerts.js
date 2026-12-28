'use strict';

const express = require('express');
const { z } = require('zod');
const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');
const { alertsFor, getAlert } = require('../services/alerts');
const { createCaseFromAlert } = require('../services/cases');
const { audit } = require('../services/audit');

const router = express.Router();
// Scoped to /alerts so this router cannot interfere with other /api paths.
router.use('/alerts', requireAuth, requireRole('BUREAU_OFFICER'));

router.get('/alerts', (req, res) => {
  res.json({ alerts: alertsFor(req.user) });
});

const statusSchema = z.object({
  status: z.enum(['ACKNOWLEDGED', 'DISMISSED']),
  reason: z.string().trim().optional().nullable(),
});

router.patch('/alerts/:id', validateBody(statusSchema), (req, res) => {
  const alert = getAlert(req.params.id);
  if (!alert) return res.status(404).json({ error: 'Alert not found.' });
  const visible = alertsFor(req.user).some((a) => a.id === alert.id);
  if (!visible) return res.status(403).json({ error: 'This alert is not visible to your department.' });
  if (req.body.status === 'DISMISSED' && (!req.body.reason || req.body.reason.trim().length < 5)) {
    return res.status(400).json({ error: 'A reason is required to dismiss an alert.' });
  }
  db.prepare(`UPDATE alerts SET status=?, dismiss_reason=?, updated_at=datetime('now') WHERE id=?`)
    .run(req.body.status, req.body.reason || null, alert.id);
  audit({ actor: req.user, event: `ALERT_${req.body.status}`, target: alert.id, details: { reason: req.body.reason || null }, ip: req.ip });
  res.json({ ok: true });
});

const caseSchema = z.object({ title: z.string().trim().max(160).optional().nullable() });

/** Open a cross-bureau case room from an alert. */
router.post('/alerts/:id/open-case', validateBody(caseSchema), (req, res) => {
  const alert = getAlert(req.params.id);
  if (!alert) return res.status(404).json({ error: 'Alert not found.' });
  const visible = alertsFor(req.user).some((a) => a.id === alert.id);
  if (!visible) return res.status(403).json({ error: 'This alert is not visible to your department.' });
  if (alert.case_id) return res.status(409).json({ error: 'A case has already been opened for this alert.', caseId: alert.case_id });

  const caseId = createCaseFromAlert(req.user, alert, req.body.title || null);
  db.prepare(`UPDATE alerts SET status='CASE_OPENED', case_id=?, updated_at=datetime('now') WHERE id=?`).run(caseId, alert.id);
  res.status(201).json({ caseId });
});

module.exports = router;
