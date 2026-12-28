'use strict';

/**
 * Department isolation + confidentiality + login verification (HTTP level).
 * Everything here goes through the real Express app and the real auth cookie.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

const h = require('./helpers');

let finance;
let exams;
let executive;

before(async () => {
  await h.startServer();
  finance = h.createUser({
    name: 'Finance Officer', email: 'fin@test.local', role: 'BUREAU_OFFICER', bureauId: 'PGRC', departmentId: 'PGRC_FIN',
  });
  exams = h.createUser({
    name: 'Exams Officer', email: 'exam@test.local', role: 'BUREAU_OFFICER', bureauId: 'PGRC', departmentId: 'PGRC_EXAM',
  });
  executive = h.createUser({
    name: 'Executive Officer', email: 'exec@test.local', role: 'EXECUTIVE_OFFICER',
  });
});

after(async () => {
  await h.stopServer();
  h.cleanup();
});

async function financeClient() {
  const c = h.client();
  const res = await h.loginOfficer(c, finance);
  assert.equal(res.status, 200, 'finance officer should be able to log in');
  return c;
}

async function examsClient() {
  const c = h.client();
  const res = await h.loginOfficer(c, exams);
  assert.equal(res.status, 200);
  return c;
}

async function executiveClient() {
  const c = h.client();
  const res = await h.login(c, { mode: 'executive', email: executive.email, password: executive.password });
  assert.equal(res.status, 200, 'executive should be able to log in');
  return c;
}

// ---------------------------------------------------------------------------
// Login verification
// ---------------------------------------------------------------------------
test('login is generic-rejected when the bureau/department does not match the account', async () => {
  const c = h.client();
  // Finance account, but the form claims the Examinations department.
  const wrongDept = await h.loginOfficer(c, { ...finance, departmentId: 'PGRC_EXAM' });
  assert.equal(wrongDept.status, 401);
  assert.match(wrongDept.body.error, /invalid credentials/i);

  const wrongBureau = await h.loginOfficer(c, { ...finance, bureauId: 'RB' });
  assert.equal(wrongBureau.status, 401);
  assert.match(wrongBureau.body.error, /invalid credentials/i);

  const unknown = await h.login(c, {
    bureauId: 'PGRC', departmentId: 'PGRC_FIN', email: 'nobody@test.local', password: 'whatever',
  });
  assert.equal(unknown.status, 401);
  assert.match(unknown.body.error, /invalid credentials/i);
});

test('a bureau officer cannot use the executive login mode', async () => {
  const c = h.client();
  const res = await h.login(c, { mode: 'executive', email: finance.email, password: finance.password });
  assert.equal(res.status, 401);
  assert.match(res.body.error, /invalid email or password/i);
});

// ---------------------------------------------------------------------------
// The core acceptance cases
// ---------------------------------------------------------------------------
test('officer of Finance sees only Finance-routed complaints', async () => {
  const pub = h.client();
  const res = await pub.post('/api/complaints', h.complaintPayload({
    category: 'Fee / refund issue',
    institution_name: 'Isolation Test Institute',
    subject: 'Refund not processed',
  }));
  assert.equal(res.status, 201);
  const { reference } = await res.json();
  assert.match(reference, /^C360-\d{8}-[0-9A-F]{6}$/);

  const fin = await financeClient();
  const finList = await (await fin.get('/api/complaints')).json();
  assert.ok(finList.complaints.some((c) => c.id === reference), 'finance officer must see the fee complaint');

  const ex = await examsClient();
  const examList = await (await ex.get('/api/complaints')).json();
  assert.equal(examList.complaints.some((c) => c.id === reference), false, 'exams officer must not see a fee complaint');
});

test('an officer of another department cannot fetch the complaint by guessing the id', async () => {
  const pub = h.client();
  const created = await (await pub.post('/api/complaints', h.complaintPayload({
    category: 'Fee / refund issue',
    institution_name: 'Isolation Test Institute',
    subject: 'Second refund complaint',
  }))).json();

  const ex = await examsClient();
  const res = await ex.get(`/api/complaints/${created.reference}`);
  assert.equal(res.status, 403, 'guessing the id must be refused server-side');

  const missing = await ex.get('/api/complaints/C360-19700101-AAAAAA');
  assert.equal(missing.status, 404, 'unknown ids must not leak their existence');
});

test('an officer cannot update the status of a complaint outside their department', async () => {
  const pub = h.client();
  const created = await (await pub.post('/api/complaints', h.complaintPayload({
    category: 'Scholarship issue',
    institution_name: 'Isolation Test Institute',
    subject: 'Scholarship not credited',
  }))).json();

  const fin = await financeClient();
  const res = await fin.post(`/api/complaints/${created.reference}/status`, { status: 'Closed' });
  assert.equal(res.status, 403);
});

test('confidential complainant identity is withheld from officer views and CSV exports', async () => {
  const pub = h.client();
  const created = await (await pub.post('/api/complaints', h.complaintPayload({
    category: 'Fee / refund issue',
    institution_name: 'Isolation Test Institute',
    subject: 'Confidential refund complaint',
    confidential: 'on',
    complainant_name: 'Secret Person',
    complainant_email: 'secret.person@example.com',
    complainant_mobile: '9123456780',
  }))).json();

  const fin = await financeClient();
  const detail = await (await fin.get(`/api/complaints/${created.reference}`)).json();

  assert.equal(detail.complaint.confidential, 1);
  assert.equal(detail.complaint.complainant_name, 'Withheld (confidential)');
  assert.equal(detail.complaint.complainant_email, null);
  assert.equal(detail.complaint.complainant_mobile, null);
  assert.equal(detail.complaint.identity_redacted, true);

  const csv = await (await fin.get('/api/complaints/export.csv')).text();
  assert.equal(csv.includes('secret.person@example.com'), false, 'the email must not leak into the export');
  assert.equal(csv.includes('9123456780'), false, 'the mobile must not leak into the export');
  assert.ok(csv.includes('WITHHELD'), 'the export should mark withheld fields');
});

test('a non-confidential complaint keeps its identity for the routed officer', async () => {
  const pub = h.client();
  const created = await (await pub.post('/api/complaints', h.complaintPayload({
    category: 'Fee / refund issue',
    institution_name: 'Isolation Test Institute',
    subject: 'Ordinary refund complaint',
    complainant_name: 'Open Person',
  }))).json();

  const fin = await financeClient();
  const detail = await (await fin.get(`/api/complaints/${created.reference}`)).json();
  assert.equal(detail.complaint.complainant_name, 'Open Person');
  assert.equal(detail.complaint.identity_redacted, false);
});

// ---------------------------------------------------------------------------
// Aggregate-only scope
// ---------------------------------------------------------------------------
test('executives cannot read complaint-level records but do get aggregate stats', async () => {
  const ex = await executiveClient();

  assert.equal((await ex.get('/api/complaints')).status, 403);
  assert.equal((await ex.get('/api/complaints/C360-20261027-ABCDEF')).status, 403);
  assert.equal((await ex.get('/api/complaints/export.csv')).status, 403);

  const stats = await ex.get('/api/stats/summary');
  assert.equal(stats.status, 200);
  const body = await stats.json();
  assert.equal(body.scope, 'AGGREGATE');
  assert.equal(typeof body.totalComplaints, 'number');
  assert.equal(body.complaints, undefined, 'no complaint rows in the aggregate payload');
  assert.equal(JSON.stringify(body).includes('complainant_email'), false, 'no confidential fields in aggregate stats');
});

test('officer stats are scoped to their own department', async () => {
  const fin = await financeClient();
  const res = await fin.get('/api/stats/summary');
  const body = await res.json();
  assert.equal(body.scope, 'DEPARTMENT');
  assert.equal(body.departmentId, 'PGRC_FIN');
  assert.equal(typeof body.complaints, 'number');
});

test('anonymous requests to officer endpoints are rejected with 401', async () => {
  const anon = h.client();
  assert.equal((await anon.get('/api/complaints')).status, 401);
  assert.equal((await anon.get('/api/alerts')).status, 401);
  assert.equal((await anon.get('/api/stats/summary')).status, 401);
});

// ---------------------------------------------------------------------------
// Public tracking page contract
// ---------------------------------------------------------------------------
test('public tracking requires both the reference and the filing email, and never exposes officer names', async () => {
  const pub = h.client();
  const created = await (await pub.post('/api/complaints', h.complaintPayload({
    category: 'Fee / refund issue',
    institution_name: 'Isolation Test Institute',
    subject: 'Trackable complaint',
    complainant_email: 'tracker@example.com',
  }))).json();

  assert.equal((await pub.get(`/api/track?reference=${created.reference}`)).status, 400);
  assert.equal((await pub.get(`/api/track?reference=${created.reference}&email=wrong@example.com`)).status, 404);

  const ok = await pub.get(`/api/track?reference=${created.reference}&email=tracker@example.com`);
  assert.equal(ok.status, 200);
  const body = await ok.json();
  assert.equal(body.complaint.reference, created.reference);
  assert.ok(Array.isArray(body.timeline) && body.timeline.length >= 1);
  const serialised = JSON.stringify(body);
  assert.equal(serialised.includes('Finance Officer'), false, 'officer names must never appear on the tracking page');
  assert.equal(serialised.toLowerCase().includes('messages'), false, 'internal chat must never appear on the tracking page');
});
