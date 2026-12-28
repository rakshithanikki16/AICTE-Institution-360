'use strict';

const jwt = require('jsonwebtoken');
const config = require('../config');
const db = require('../db');

const COOKIE_NAME = 'aicte360_token';

function signToken(user) {
  return jwt.sign(
    { sub: user.id, role: user.role, bureauId: user.bureau_id, departmentId: user.department_id },
    config.jwtSecret,
    { expiresIn: `${config.sessionHours}h` }
  );
}

function cookieOptions() {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.env === 'production',
    maxAge: config.sessionHours * 60 * 60 * 1000,
    path: '/',
  };
}

function setAuthCookie(res, token) {
  res.cookie(COOKIE_NAME, token, cookieOptions());
}

function clearAuthCookie(res) {
  res.clearCookie(COOKIE_NAME, { ...cookieOptions(), maxAge: undefined });
}

function readToken(req) {
  if (req.cookies && req.cookies[COOKIE_NAME]) return req.cookies[COOKIE_NAME];
  // WebSocket upgrade requests do not use the express cookie parser.
  const header = req.headers && req.headers.cookie;
  if (header) {
    const match = header.split(';').map((c) => c.trim()).find((c) => c.startsWith(`${COOKIE_NAME}=`));
    if (match) return decodeURIComponent(match.slice(COOKIE_NAME.length + 1));
  }
  return null;
}

const findUser = db.prepare('SELECT * FROM users WHERE id = ?');

/** Populates req.user from the JWT cookie. Never throws; use requireAuth after. */
function attachUser(req, _res, next) {
  const token = readToken(req);
  if (token) {
    try {
      const payload = jwt.verify(token, config.jwtSecret);
      const user = findUser.get(payload.sub);
      if (user && user.status === 'ACTIVE') req.user = user;
    } catch {
      /* invalid/expired token -> anonymous */
    }
  }
  next();
}

function requireAuth(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Authentication required.' });
  return next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Authentication required.' });
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ error: 'Your role is not permitted to perform this action.' });
    }
    return next();
  };
}

/**
 * Complaint visibility scope.
 *  DEPARTMENT -> officer sees complaints routed to their own department only.
 *  AGGREGATE  -> executives and admins see statistics but never complaint rows.
 */
function scopeFor(user) {
  if (!user) return { level: 'NONE', departmentIds: [], bureauId: null };
  if (user.role === 'BUREAU_OFFICER' && user.department_id) {
    return { level: 'DEPARTMENT', departmentIds: [user.department_id], bureauId: user.bureau_id };
  }
  return { level: 'AGGREGATE', departmentIds: [], bureauId: user.bureau_id || null };
}

/** Blocks any complaint-level read for non-officers. */
function requireComplaintScope(req, res, next) {
  if (!req.user) return res.status(401).json({ error: 'Authentication required.' });
  if (req.user.role !== 'BUREAU_OFFICER') {
    return res.status(403).json({ error: 'Complaint-level records are only available to bureau officers.' });
  }
  return next();
}

module.exports = {
  COOKIE_NAME,
  signToken,
  setAuthCookie,
  clearAuthCookie,
  attachUser,
  requireAuth,
  requireRole,
  scopeFor,
  requireComplaintScope,
};
