'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const db = require('../db');
const { newId } = require('../lib/ids');
const { requireAuth, requireRole } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');
const { audit, listAudit } = require('../services/audit');

const router = express.Router();
router.use('/admin', requireAuth, requireRole('ADMIN'));

function publicUser(u) {
  if (!u) return null;
  const b = u.bureau_id ? db.prepare('SELECT name FROM bureaus WHERE id = ?').get(u.bureau_id) : null;
  const d = u.department_id ? db.prepare('SELECT name FROM departments WHERE id = ?').get(u.department_id) : null;
  return {
    id: u.id, name: u.name, email: u.email, role: u.role, status: u.status,
    bureauId: u.bureau_id, bureauName: b ? b.name : null,
    departmentId: u.department_id, departmentName: d ? d.name : null,
    isDemo: Boolean(u.is_demo), createdAt: u.created_at,
  };
}

router.get('/admin/users', (_req, res) => {
  const rows = db.prepare('SELECT * FROM users ORDER BY role, bureau_id, department_id, name').all();
  res.json({ users: rows.map(publicUser) });
});

const createSchema = z.object({
  name: z.string().trim().min(2),
  email: z.string().trim().email(),
  role: z.enum(['BUREAU_OFFICER', 'EXECUTIVE_OFFICER', 'ADMIN']),
  bureauId: z.string().trim().optional().nullable(),
  departmentId: z.string().trim().optional().nullable(),
  password: z.string().min(8, 'Password must be at least 8 characters.'),
});

router.post('/admin/users', validateBody(createSchema), (req, res) => {
  const b = req.body;
  if (db.prepare('SELECT 1 FROM users WHERE lower(email)=lower(?)').get(b.email)) {
    return res.status(409).json({ error: 'An account with that email already exists.' });
  }
  if (b.role === 'BUREAU_OFFICER') {
    if (!b.bureauId || !b.departmentId) return res.status(400).json({ error: 'A bureau officer needs both a bureau and a department.' });
    const dept = db.prepare('SELECT * FROM departments WHERE id = ?').get(b.departmentId);
    if (!dept || dept.bureau_id !== b.bureauId) return res.status(400).json({ error: 'The department does not belong to the selected bureau.' });
  }
  const id = newId('usr');
  db.prepare(`
    INSERT INTO users (id, name, email, role, bureau_id, department_id, password_hash, status, is_demo)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE', 0)
  `).run(id, b.name, b.email, b.role,
    b.role === 'BUREAU_OFFICER' ? b.bureauId : null,
    b.role === 'BUREAU_OFFICER' ? b.departmentId : null,
    bcrypt.hashSync(b.password, 10));
  audit({ actor: req.user, event: 'USER_CREATED', target: id, details: { role: b.role }, ip: req.ip });
  return res.status(201).json({ user: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(id)) });
});

const patchSchema = z.object({
  status: z.enum(['ACTIVE', 'DISABLED']).optional(),
  role: z.enum(['BUREAU_OFFICER', 'EXECUTIVE_OFFICER', 'ADMIN']).optional(),
  bureauId: z.string().trim().optional().nullable(),
  departmentId: z.string().trim().optional().nullable(),
  name: z.string().trim().min(2).optional(),
});

router.patch('/admin/users/:id', validateBody(patchSchema), (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found.' });
  const next = {
    name: req.body.name ?? user.name,
    role: req.body.role ?? user.role,
    status: req.body.status ?? user.status,
    bureau_id: req.body.bureauId !== undefined ? req.body.bureauId : user.bureau_id,
    department_id: req.body.departmentId !== undefined ? req.body.departmentId : user.department_id,
    id: user.id,
  };
  if (next.role === 'BUREAU_OFFICER') {
    if (!next.bureau_id || !next.department_id) return res.status(400).json({ error: 'A bureau officer needs both a bureau and a department.' });
    const dept = db.prepare('SELECT * FROM departments WHERE id = ?').get(next.department_id);
    if (!dept || dept.bureau_id !== next.bureau_id) return res.status(400).json({ error: 'The department does not belong to the selected bureau.' });
  } else {
    next.bureau_id = null;
    next.department_id = null;
  }
  db.prepare(`
    UPDATE users SET name=@name, role=@role, status=@status, bureau_id=@bureau_id, department_id=@department_id,
      failed_attempts=0, locked_until=NULL, updated_at=datetime('now')
    WHERE id=@id
  `).run(next);
  audit({ actor: req.user, event: 'USER_UPDATED', target: user.id, details: { status: next.status, role: next.role }, ip: req.ip });
  res.json({ user: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(user.id)) });
});

const resetSchema = z.object({ password: z.string().min(8, 'Password must be at least 8 characters.') });

router.post('/admin/users/:id/reset-password', validateBody(resetSchema), (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found.' });
  db.prepare(`UPDATE users SET password_hash=?, failed_attempts=0, locked_until=NULL, updated_at=datetime('now') WHERE id=?`)
    .run(bcrypt.hashSync(req.body.password, 10), user.id);
  audit({ actor: req.user, event: 'PASSWORD_RESET', target: user.id, ip: req.ip });
  res.json({ ok: true });
});

router.get('/admin/audit', (req, res) => {
  const limit = Math.min(500, parseInt(req.query.limit || '200', 10) || 200);
  res.json({ logs: listAudit({ limit }) });
});

module.exports = router;
