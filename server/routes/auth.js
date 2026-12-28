'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const db = require('../db');
const config = require('../config');
const { audit } = require('../services/audit');
const { signToken, setAuthCookie, clearAuthCookie, requireAuth } = require('../middleware/auth');
const { validateBody } = require('../middleware/validate');
const { loginLimiter } = require('../middleware/limits');

const router = express.Router();

const loginSchema = z.object({
  mode: z.enum(['bureau', 'executive']).default('bureau'),
  bureauId: z.string().trim().optional(),
  departmentId: z.string().trim().optional(),
  email: z.string().trim().email(),
  password: z.string().min(1),
});

const findByEmail = db.prepare('SELECT * FROM users WHERE lower(email) = lower(?)');

router.post('/auth/login', loginLimiter, validateBody(loginSchema), (req, res) => {
  const { mode, bureauId, departmentId, email, password } = req.body;
  const ip = req.ip;
  // Generic error message to avoid account harvesting, but scoped to the mode.
  const GENERIC = mode === 'bureau'
    ? { error: 'Invalid credentials for the selected bureau and department.' }
    : { error: 'Invalid email or password.' };

  const user = findByEmail.get(email);

  const fail = (reason) => {
    audit({ actorLabel: email, event: 'LOGIN_FAILED', target: mode, details: { reason }, ip });
    if (user) {
      const attempts = (user.failed_attempts || 0) + 1;
      if (attempts >= config.loginMaxAttempts) {
        db.prepare(`UPDATE users SET failed_attempts = 0, locked_until = datetime('now', ?) WHERE id = ?`)
          .run(`+${config.loginLockMinutes} minutes`, user.id);
        audit({ event: 'ACCOUNT_LOCKED', target: user.id, details: { minutes: config.loginLockMinutes }, ip });
      } else {
        db.prepare('UPDATE users SET failed_attempts = ? WHERE id = ?').run(attempts, user.id);
      }
    }
    return res.status(401).json(GENERIC);
  };

  if (!user) return fail('unknown_account');
  if (user.status !== 'ACTIVE') return fail('disabled');
  if (user.locked_until && new Date(user.locked_until.replace(' ', 'T') + 'Z') > new Date()) {
    audit({ actorLabel: email, event: 'LOGIN_BLOCKED_LOCKED', target: user.id, ip });
    return res.status(423).json({ error: 'Account temporarily locked after repeated failed attempts. Try again later.' });
  }
  if (!bcrypt.compareSync(password, user.password_hash)) return fail('bad_password');

  if (mode === 'bureau') {
    if (user.role !== 'BUREAU_OFFICER') return fail('role_mismatch');
    if (!bureauId || !departmentId || user.bureau_id !== bureauId || user.department_id !== departmentId) {
      return fail('bureau_department_mismatch');
    }
  } else {
    // Executive login: no department. Allowed for EXECUTIVE_OFFICER and ADMIN.
    if (user.role !== 'EXECUTIVE_OFFICER' && user.role !== 'ADMIN') return fail('role_mismatch');
  }

  db.prepare('UPDATE users SET failed_attempts = 0, locked_until = NULL, updated_at = datetime(\'now\') WHERE id = ?').run(user.id);
  const token = signToken(user);
  setAuthCookie(res, token);
  audit({ actor: user, event: 'LOGIN_SUCCESS', target: mode, details: { bureau: user.bureau_id, department: user.department_id }, ip });

  return res.json({
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      bureauId: user.bureau_id,
      departmentId: user.department_id,
    },
  });
});

router.post('/auth/logout', (req, res) => {
  if (req.user) audit({ actor: req.user, event: 'LOGOUT', ip: req.ip });
  clearAuthCookie(res);
  res.json({ ok: true });
});

router.get('/auth/me', requireAuth, (req, res) => {
  const u = req.user;
  const bureau = u.bureau_id ? db.prepare('SELECT name FROM bureaus WHERE id = ?').get(u.bureau_id) : null;
  const dept = u.department_id ? db.prepare('SELECT name FROM departments WHERE id = ?').get(u.department_id) : null;
  res.json({
    user: {
      id: u.id,
      name: u.name,
      email: u.email,
      role: u.role,
      bureauId: u.bureau_id,
      bureauName: bureau ? bureau.name : null,
      departmentId: u.department_id,
      departmentName: dept ? dept.name : null,
      canAccessChat: u.role === 'BUREAU_OFFICER',
    },
  });
});

module.exports = router;
