'use strict';

/**
 * Shared test harness.
 *
 * Every test file runs in its own Node process, so this module gives each one
 * an isolated throw-away SQLite database and upload folder under the OS temp
 * directory. Nothing here touches data/ or uploads/.
 */

const os = require('os');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aicte360-test-'));

// Environment must be set BEFORE anything under server/ is required, because
// server/config/index.js reads process.env once at load time.
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-only-secret-do-not-use-in-production-0001';
process.env.DATABASE_FILE = path.join(tmpRoot, 'test.db');
process.env.UPLOAD_DIR = path.join(tmpRoot, 'uploads');
process.env.SESSION_HOURS = '1';
process.env.LOGIN_MAX_ATTEMPTS = '5';
process.env.LOGIN_LOCK_MINUTES = '15';
process.env.ALERT_HOTSPOT_N = '3';
process.env.ALERT_WINDOW_DAYS = '30';
process.env.PUBLIC_FORM_MAX = '100000';          // effectively disable the public limiter
process.env.PUBLIC_FORM_WINDOW_MINUTES = '1';

const db = require('../server/db');
const { BUREAUS, DEPARTMENTS } = require('../server/config/bureaus');
const { app, server } = require('../server/index');

// --- Master data (same placeholders the real seed script installs) ----------
for (const b of BUREAUS) {
  db.prepare('INSERT OR REPLACE INTO bureaus (id, name, is_placeholder) VALUES (?, ?, 1)').run(b.id, b.name);
}
for (const d of DEPARTMENTS) {
  db.prepare('INSERT OR REPLACE INTO departments (id, bureau_id, name, is_placeholder) VALUES (?, ?, ?, 1)')
    .run(d.id, d.bureauId, d.name);
}

const PASSWORD = 'Test@12345';

function createUser({
  name, email, role, bureauId = null, departmentId = null, password = PASSWORD, status = 'ACTIVE',
}) {
  const id = `usr_${crypto.randomBytes(8).toString('hex')}`;
  db.prepare(`
    INSERT INTO users (id, name, email, role, bureau_id, department_id, password_hash, status, is_demo)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
  `).run(id, name, email, role, bureauId, departmentId, bcrypt.hashSync(password, 4), status);
  return { id, name, email, role, bureauId, departmentId, password };
}

// --- HTTP server -------------------------------------------------------------
let baseUrl = null;

function startServer() {
  return new Promise((resolve, reject) => {
    if (baseUrl) {
      resolve(baseUrl);
      return;
    }
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      resolve(baseUrl);
    });
  });
}

function stopServer() {
  return new Promise((resolve) => {
    if (!server.listening) {
      resolve();
      return;
    }
    server.close(() => resolve());
  });
}

function getBaseUrl() {
  return baseUrl;
}

function cleanup() {
  try {
    db.close();
  } catch {
    /* already closed */
  }
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  } catch {
    /* best effort on Windows file locks */
  }
}

// --- Minimal fetch client with a cookie jar ---------------------------------
function client() {
  const jar = new Map();

  async function request(method, urlPath, body, extraHeaders) {
    const headers = { ...(extraHeaders || {}) };
    if (jar.size) {
      headers.Cookie = [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    }
    let payload;
    if (body instanceof FormData) {
      payload = body;
    } else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method, headers, body: payload, redirect: 'manual',
    });
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const raw of setCookies) {
      const pair = raw.split(';')[0];
      const eq = pair.indexOf('=');
      if (eq > 0) jar.set(pair.slice(0, eq), pair.slice(eq + 1));
    }
    return res;
  }

  return {
    jar,
    token: () => jar.get('aicte360_token'),
    request,
    get: (p, h) => request('GET', p, undefined, h),
    post: (p, b, h) => request('POST', p, b, h),
    patch: (p, b) => request('PATCH', p, b),
    async json(p) {
      const res = await request('GET', p);
      return { status: res.status, body: await res.json().catch(() => null) };
    },
  };
}

async function login(cli, {
  mode = 'bureau', bureauId, departmentId, email, password = PASSWORD,
} = {}) {
  const res = await cli.post('/api/auth/login', { mode, bureauId, departmentId, email, password });
  const body = await res.json().catch(() => null);
  return { status: res.status, body };
}

function loginOfficer(cli, account) {
  return login(cli, {
    mode: 'bureau',
    bureauId: account.bureauId,
    departmentId: account.departmentId,
    email: account.email,
    password: account.password,
  });
}

/** A valid public complaint payload; override any field as needed. */
function complaintPayload(overrides = {}) {
  return {
    category: 'Fee / refund issue',
    subject: 'Test complaint subject',
    description:
      'This is a test complaint description that is comfortably longer than fifty characters so that it satisfies the minimum length validation rule.',
    urgency: 'Normal',
    complainant_type: 'Student',
    complainant_name: 'Test Complainant',
    complainant_email: 'complainant@example.com',
    complainant_mobile: '9876543210',
    institution_name: 'Test Institute of Technology',
    declaration: 'on',
    ...overrides,
  };
}

/** Direct service-level submission (no HTTP, no rate limit). */
function submitViaService(overrides = {}) {
  // eslint-disable-next-line global-require
  const { createComplaint } = require('../server/services/complaints');
  const p = complaintPayload(overrides);
  return createComplaint({
    category: p.category,
    subject: p.subject,
    description: p.description,
    urgency: p.urgency,
    complainant_type: p.complainant_type,
    complainant_name: p.complainant_name,
    complainant_email: p.complainant_email,
    complainant_mobile: p.complainant_mobile,
    confidential: p.confidential === 'on' || p.confidential === true,
    institution: {
      id: p.institution_id || '',
      name: p.institution_name,
      aicte_id: p.institution_aicte_id || '',
      type: p.institution_type || '',
      state: p.institution_state || '',
      district: p.institution_district || '',
    },
  }, []);
}

module.exports = {
  db,
  app,
  server,
  BUREAUS,
  DEPARTMENTS,
  PASSWORD,
  createUser,
  startServer,
  stopServer,
  getBaseUrl,
  cleanup,
  client,
  login,
  loginOfficer,
  complaintPayload,
  submitViaService,
};
