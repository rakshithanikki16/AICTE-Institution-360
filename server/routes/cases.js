'use strict';

const express = require('express');
const path = require('path');
const { z } = require('zod');
const db = require('../db');
const config = require('../config');
const { newId } = require('../lib/ids');
const { requireAuth } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');
const { caseUpload } = require('../middleware/upload');
const cases = require('../services/cases');

const router = express.Router();
router.use('/cases', requireAuth);

/** Hard block for executives/admins on every case endpoint. */
function requireCaseAccess(req, res, next) {
  if (!cases.canAccessCases(req.user)) {
    return res.status(403).json({
      error: 'Case rooms (including chat) are restricted to bureau officers who are participants. Executives and admins have aggregate-only access.',
    });
  }
  return next();
}

router.get('/cases', requireCaseAccess, (req, res) => {
  res.json({ cases: cases.casesFor(req.user) });
});

router.get('/cases/aggregate', (req, res) => {
  if (req.user.role !== 'EXECUTIVE_OFFICER' && req.user.role !== 'ADMIN') {
    return res.status(403).json({ error: 'Aggregate case statistics are available to executives and admins.' });
  }
  return res.json({ stats: cases.aggregateStats() });
});

router.get('/cases/:id', requireCaseAccess, (req, res) => {
  const result = cases.getForUser(req.user, req.params.id);
  if (result.notFound) return res.status(404).json({ error: 'Case not found.' });
  if (result.forbidden) return res.status(403).json({ error: 'You are not a participant in this case.' });
  return res.json(result);
});

router.get('/cases/:id/messages', requireCaseAccess, (req, res) => {
  const result = cases.getForUser(req.user, req.params.id);
  if (result.notFound) return res.status(404).json({ error: 'Case not found.' });
  if (result.forbidden) return res.status(403).json({ error: 'You are not a participant in this case.' });
  return res.json({ messages: result.messages });
});

const messageSchema = z.object({ body: z.string().trim().min(1, 'Message cannot be empty.').max(4000) });

router.post('/cases/:id/messages', requireCaseAccess, validateBody(messageSchema), (req, res) => {
  const out = cases.addMessage(req.user, req.params.id, req.body.body);
  if (out.forbidden) return res.status(403).json({ error: 'You are not a participant in this case.' });
  return res.status(201).json({ id: out.id });
});

const participantSchema = z.object({ colleagueId: z.string().trim().min(1) });

router.post('/cases/:id/participants', requireCaseAccess, validateBody(participantSchema), (req, res) => {
  const out = cases.addParticipant(req.user, req.params.id, req.body.colleagueId);
  if (out.forbidden) return res.status(403).json({ error: out.error || 'Not permitted.' });
  if (out.notFound) return res.status(404).json({ error: out.error || 'Not found.' });
  return res.json({ ok: true });
});

router.get('/cases/:id/actions', requireCaseAccess, (req, res) => {
  const result = cases.getForUser(req.user, req.params.id);
  if (result.notFound) return res.status(404).json({ error: 'Case not found.' });
  if (result.forbidden) return res.status(403).json({ error: 'You are not a participant in this case.' });
  return res.json({ actions: result.data.actions });
});

const actionSchema = z.object({
  title: z.string().trim().min(3).max(200),
  bureau_id: z.string().trim().optional().nullable(),
  assignee_id: z.string().trim().optional().nullable(),
  due_date: z.string().trim().optional().nullable(),
  priority: z.enum(['Low', 'Normal', 'High', 'Critical']).default('Normal'),
});

router.post('/cases/:id/actions', requireCaseAccess, validateBody(actionSchema), (req, res) => {
  const out = cases.createAction(req.user, req.params.id, req.body);
  if (out.forbidden) return res.status(403).json({ error: 'You are not a participant in this case.' });
  return res.status(201).json({ id: out.id });
});

const actionPatchSchema = z.object({
  title: z.string().trim().min(3).max(200).optional(),
  due_date: z.string().trim().optional().nullable(),
  priority: z.enum(['Low', 'Normal', 'High', 'Critical']).optional(),
  status: z.enum(['PENDING', 'IN_PROGRESS', 'DONE', 'CANCELLED']).optional(),
  assignee_id: z.string().trim().optional().nullable(),
});

router.patch('/cases/:id/actions/:actionId', requireCaseAccess, validateBody(actionPatchSchema), (req, res) => {
  const out = cases.updateAction(req.user, req.params.id, req.params.actionId, req.body);
  if (out.forbidden) return res.status(403).json({ error: 'You are not a participant in this case.' });
  if (out.notFound) return res.status(404).json({ error: 'Action not found.' });
  return res.json({ ok: true });
});

router.post('/cases/:id/close', requireCaseAccess, (req, res) => {
  const out = cases.closeCase(req.user, req.params.id);
  if (out.forbidden) return res.status(403).json({ error: 'You are not a participant in this case.' });
  return res.json({ ok: true });
});

router.post('/cases/:id/attachments', requireCaseAccess, caseUpload, (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded.' });
  const result = cases.getForUser(req.user, req.params.id);
  if (result.notFound) return res.status(404).json({ error: 'Case not found.' });
  if (result.forbidden) return res.status(403).json({ error: 'You are not a participant in this case.' });

  const id = newId('catt');
  db.prepare(`
    INSERT INTO case_attachments (id, case_id, message_id, filename, stored_name, size, mimetype, uploaded_by)
    VALUES (?, ?, NULL, ?, ?, ?, ?, ?)
  `).run(id, req.params.id, req.file.originalname, req.file.filename, req.file.size, req.file.mimetype, req.user.id);
  db.prepare(`INSERT INTO messages (id, case_id, user_id, kind, body) VALUES (?, ?, ?, 'SYSTEM', ?)`)
    .run(newId('msg'), req.params.id, null, `Attachment uploaded: ${req.file.originalname}`);
  res.status(201).json({ id, filename: req.file.originalname });
});

router.get('/cases/:id/attachments/:attachmentId/download', requireCaseAccess, (req, res) => {
  const result = cases.getForUser(req.user, req.params.id);
  if (result.forbidden) return res.status(403).json({ error: 'You are not a participant in this case.' });
  const att = db.prepare('SELECT * FROM case_attachments WHERE id = ? AND case_id = ?').get(req.params.attachmentId, req.params.id);
  if (!att) return res.status(404).json({ error: 'Attachment not found.' });
  return res.sendFile(path.join(config.uploadDir, att.stored_name));
});

module.exports = router;
