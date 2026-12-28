'use strict';

const path = require('path');
const crypto = require('crypto');
const fs = require('fs');
require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const ROOT = path.join(__dirname, '..', '..');

function int(name, fallback) {
  const v = parseInt(process.env[name] || '', 10);
  return Number.isFinite(v) ? v : fallback;
}

let jwtSecret = (process.env.JWT_SECRET || '').trim();
let jwtSecretGenerated = false;
if (jwtSecret.length < 16) {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET must be set (>=16 chars) in production. Refusing to start.');
  }
  jwtSecret = crypto.randomBytes(32).toString('hex');
  jwtSecretGenerated = true;
  // eslint-disable-next-line no-console
  console.warn(
    '\n*** [WARN] JWT_SECRET is not set. A temporary development secret was generated.\n' +
    '*** [WARN] Every restart invalidates all sessions. Set JWT_SECRET in .env.\n'
  );
}

const uploadDir = path.isAbsolute(process.env.UPLOAD_DIR || '')
  ? process.env.UPLOAD_DIR
  : path.join(ROOT, process.env.UPLOAD_DIR || 'uploads');

const dataDir = path.join(ROOT, 'data');
fs.mkdirSync(uploadDir, { recursive: true });
fs.mkdirSync(dataDir, { recursive: true });

const config = {
  root: ROOT,
  env: process.env.NODE_ENV || 'development',
  port: int('PORT', 3000),
  jwtSecret,
  jwtSecretGenerated,
  sessionHours: int('SESSION_HOURS', 8),

  databaseFile: path.isAbsolute(process.env.DATABASE_FILE || '')
    ? process.env.DATABASE_FILE
    : path.join(ROOT, process.env.DATABASE_FILE || 'data/aicte360.db'),

  uploadDir,
  maxUploadBytes: int('MAX_UPLOAD_MB', 5) * 1024 * 1024,
  maxUploadFiles: int('MAX_UPLOAD_FILES', 5),

  loginMaxAttempts: int('LOGIN_MAX_ATTEMPTS', 5),
  loginLockMinutes: int('LOGIN_LOCK_MINUTES', 15),

  alertHotspotN: int('ALERT_HOTSPOT_N', 3),
  alertWindowDays: int('ALERT_WINDOW_DAYS', 30),

  publicFormWindowMinutes: int('PUBLIC_FORM_WINDOW_MINUTES', 15),
  publicFormMax: int('PUBLIC_FORM_MAX', 10),

  sync: {
    pgrc: { url: (process.env.PGRC_API_URL || '').trim(), key: (process.env.PGRC_API_KEY || '').trim() },
    rb: { url: (process.env.RB_API_URL || '').trim(), key: (process.env.RB_API_KEY || '').trim() },
  },

  smtp: {
    host: (process.env.SMTP_HOST || '').trim(),
    port: int('SMTP_PORT', 587),
    user: (process.env.SMTP_USER || '').trim(),
    pass: (process.env.SMTP_PASS || '').trim(),
    from: (process.env.SMTP_FROM || '').trim(),
    get configured() { return Boolean(this.host && this.from); },
  },
};

module.exports = config;
