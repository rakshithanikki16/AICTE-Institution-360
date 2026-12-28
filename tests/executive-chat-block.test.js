'use strict';

/**
 * Cross-bureau case room tests.
 *
 * Focus: the HARD RULE that EXECUTIVE_OFFICER and ADMIN can never touch case
 * chat or case detail - not through the REST API and not through the
 * WebSocket handshake - plus participant isolation and message immutability.
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const WebSocket = require('ws');

const h = require('./helpers');

let welfare;     // PGRC / PGRC_WELF  (will open the case)
let approvals;   // RB   / RB_APPR    (concerned bureau)
let outsider;    // PGRC / PGRC_FIN   (same bureau as welfare, but not concerned)
let executive;
let admin;

let welfareCli;
let approvalsCli;
let outsiderCli;
let executiveCli;
let adminCli;

let caseId;

before(async () => {
  await h.startServer();

  welfare = h.createUser({
    name: 'Welfare Officer', email: 'welfare@test.local', role: 'BUREAU_OFFICER', bureauId: 'PGRC', departmentId: 'PGRC_WELF',
  });
  approvals = h.createUser({
    name: 'Approvals Officer', email: 'approvals@test.local', role: 'BUREAU_OFFICER', bureauId: 'RB', departmentId: 'RB_APPR',
  });
  outsider = h.createUser({
    name: 'Finance Officer', email: 'finance@test.local', role: 'BUREAU_OFFICER', bureauId: 'PGRC', departmentId: 'PGRC_FIN',
  });
  executive = h.createUser({ name: 'Executive Officer', email: 'exec@test.local', role: 'EXECUTIVE_OFFICER' });
  admin = h.createUser({ name: 'Administrator', email: 'admin@test.local', role: 'ADMIN' });

  welfareCli = h.client();
  approvalsCli = h.client();
  outsiderCli = h.client();
  executiveCli = h.client();
  adminCli = h.client();

  assert.equal((await h.loginOfficer(welfareCli, welfare)).status, 200);
  assert.equal((await h.loginOfficer(approvalsCli, approvals)).status, 200);
  assert.equal((await h.loginOfficer(outsiderCli, outsider)).status, 200);
  assert.equal((await h.login(executiveCli, { mode: 'executive', email: executive.email, password: executive.password })).status, 200);
  assert.equal((await h.login(adminCli, { mode: 'executive', email: admin.email, password: admin.password })).status, 200);
});

after(async () => {
  await h.stopServer();
  h.cleanup();
});

function withTimeout(promise, ms = 5000) {
  return Promise.race([
    promise,
    new Promise((_resolve, reject) => { setTimeout(() => reject(new Error('timed out')), ms).unref(); }),
  ]);
}

function wsHandshake(id, token) {
  const url = `${h.getBaseUrl().replace(/^http/, 'ws')}/ws?caseId=${encodeURIComponent(id)}`;
  return new Promise((resolve) => {
    const socket = new WebSocket(url, { headers: { Cookie: `aicte360_token=${token}` } });
    let settled = false;
    const done = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    socket.on('open', () => done({ ok: true, socket }));
    socket.on('unexpected-response', (_req, res) => {
      res.resume();
      try { socket.terminate(); } catch { /* ignore */ }
      done({ ok: false, status: res.statusCode });
    });
    socket.on('error', (err) => done({ ok: false, error: err.message }));
  });
}

// ---------------------------------------------------------------------------
// Opening a case from an alert
// ---------------------------------------------------------------------------
test('opening a cross-bureau case creates a room with only the concerned officers', async () => {
  const pub = h.client();
  const res = await pub.post('/api/complaints', h.complaintPayload({
    category: 'Ragging',
    subject: 'Ragging in the hostel',
    description: 'Senior students have repeatedly harassed and bullied first year students in the hostel and nothing has been done about it.',
    institution_name: 'Case Room Test Institute',
  }));
  assert.equal(res.status, 201);

  const alertsBody = await (await welfareCli.get('/api/alerts')).json();
  const alert = alertsBody.alerts.find((a) => a.type === 'CROSS_BUREAU_COMPLAINT');
  assert.ok(alert, 'the welfare officer should see a cross-bureau alert');

  const opened = await welfareCli.post(`/api/alerts/${alert.id}/open-case`, { title: 'Hostel ragging case' });
  assert.equal(opened.status, 201);
  caseId = (await opened.json()).caseId;
  assert.ok(caseId);

  const detail = await welfareCli.get(`/api/cases/${caseId}`);
  assert.equal(detail.status, 200);
  const body = await detail.json();

  const participantNames = body.data.participants.map((p) => p.name).sort();
  assert.deepEqual(participantNames, ['Approvals Officer', 'Welfare Officer']);

  const participantRoles = new Set(body.data.participants.map((p) => p.role));
  assert.deepEqual([...participantRoles], ['BUREAU_OFFICER'], 'only bureau officers may ever be participants');

  assert.ok(body.messages.some((m) => m.kind === 'SYSTEM'), 'case creation must leave a system message');
});

// ---------------------------------------------------------------------------
// Participant isolation
// ---------------------------------------------------------------------------
test('a non-participant officer cannot read or write the case', async () => {
  assert.equal((await outsiderCli.get(`/api/cases/${caseId}`)).status, 403);
  assert.equal((await outsiderCli.get(`/api/cases/${caseId}/messages`)).status, 403);
  assert.equal((await outsiderCli.post(`/api/cases/${caseId}/messages`, { body: 'let me in' })).status, 403);
  assert.equal((await outsiderCli.get(`/api/cases/${caseId}/actions`)).status, 403);

  const mine = await (await outsiderCli.get('/api/cases')).json();
  assert.equal(mine.cases.some((c) => c.id === caseId), false, 'the case must not be listed for an outsider');
});

// ---------------------------------------------------------------------------
// HARD RULE: executives and admins
// ---------------------------------------------------------------------------
test('executives are refused on every case endpoint', async () => {
  assert.equal((await executiveCli.get('/api/cases')).status, 403);
  assert.equal((await executiveCli.get(`/api/cases/${caseId}`)).status, 403);
  assert.equal((await executiveCli.get(`/api/cases/${caseId}/messages`)).status, 403);
  assert.equal((await executiveCli.post(`/api/cases/${caseId}/messages`, { body: 'executive eavesdropping' })).status, 403);
  assert.equal((await executiveCli.post(`/api/cases/${caseId}/actions`, { title: 'executive action' })).status, 403);
  assert.equal((await executiveCli.get(`/api/cases/${caseId}/actions`)).status, 403);

  // Alerts (the door to case rooms) are officer-only too.
  assert.equal((await executiveCli.get('/api/alerts')).status, 403);
  assert.equal((await executiveCli.get(`/api/alerts/${'alr_x'}/x`)).status, 403);
});

test('admins are refused on every case endpoint as well', async () => {
  assert.equal((await adminCli.get('/api/cases')).status, 403);
  assert.equal((await adminCli.get(`/api/cases/${caseId}`)).status, 403);
  assert.equal((await adminCli.get(`/api/cases/${caseId}/messages`)).status, 403);
  assert.equal((await adminCli.post(`/api/cases/${caseId}/messages`, { body: 'admin eavesdropping' })).status, 403);
});

test('executives and admins see aggregate case counts only', async () => {
  const res = await executiveCli.get('/api/cases/aggregate');
  assert.equal(res.status, 200);
  const { stats } = await res.json();
  assert.equal(typeof stats.total, 'number');
  assert.equal(typeof stats.open, 'number');
  assert.equal(typeof stats.closed, 'number');
  assert.equal(typeof stats.overdue, 'number');
  assert.ok(stats.open >= 1, 'the freshly opened case must be counted');
  assert.equal(JSON.stringify(stats).includes('participant'), false, 'no participant detail in aggregate stats');

  assert.equal((await adminCli.get('/api/cases/aggregate')).status, 200);

  // A bureau officer must not get the aggregate endpoint (they get their own cases).
  assert.equal((await welfareCli.get('/api/cases/aggregate')).status, 403);
});

test('an executive websocket subscription is refused with HTTP 403', async () => {
  const attempt = await withTimeout(wsHandshake(caseId, executiveCli.token()));
  assert.equal(attempt.ok, false);
  assert.equal(attempt.status, 403);
});

test('an admin websocket subscription is refused with HTTP 403', async () => {
  const attempt = await withTimeout(wsHandshake(caseId, adminCli.token()));
  assert.equal(attempt.ok, false);
  assert.equal(attempt.status, 403);
});

test('a non-participant officer websocket subscription is refused with HTTP 403', async () => {
  const attempt = await withTimeout(wsHandshake(caseId, outsiderCli.token()));
  assert.equal(attempt.ok, false);
  assert.equal(attempt.status, 403);
});

test('an anonymous websocket subscription is refused with HTTP 401', async () => {
  const attempt = await withTimeout(wsHandshake(caseId, 'not-a-real-token'));
  assert.equal(attempt.ok, false);
  assert.equal(attempt.status, 401);
});

// ---------------------------------------------------------------------------
// Chat
// ---------------------------------------------------------------------------
test('a participant can chat over the websocket and the message is persisted', async () => {
  const a = await withTimeout(wsHandshake(caseId, welfareCli.token()));
  const b = await withTimeout(wsHandshake(caseId, approvalsCli.token()));
  assert.equal(a.ok, true);
  assert.equal(b.ok, true);

  const received = new Promise((resolve) => {
    b.socket.on('message', (raw) => {
      const m = JSON.parse(raw.toString());
      if (m.type === 'message') resolve(m.message);
    });
  });

  a.socket.send(JSON.stringify({ type: 'message', body: 'Please review the hostel complaint.' }));
  const message = await withTimeout(received);

  assert.equal(message.body, 'Please review the hostel complaint.');
  assert.equal(message.sender_name, 'Welfare Officer');

  const list = await (await welfareCli.get(`/api/cases/${caseId}/messages`)).json();
  const stored = list.messages.find((m) => m.body === 'Please review the hostel complaint.');
  assert.ok(stored, 'the websocket message must be stored in the database');
  assert.equal(stored.sender_name, 'Welfare Officer');
  assert.equal(stored.kind, 'USER');

  a.socket.close();
  b.socket.close();
});

test('a participant can post a message over REST and there is no edit or delete route', async () => {
  const posted = await approvalsCli.post(`/api/cases/${caseId}/messages`, { body: 'Acknowledged, reviewing today.' });
  assert.equal(posted.status, 201);
  const { id } = await posted.json();

  const list = await (await approvalsCli.get(`/api/cases/${caseId}/messages`)).json();
  assert.ok(list.messages.some((m) => m.id === id && m.body === 'Acknowledged, reviewing today.'));

  // Messages are append-only: no PATCH and no DELETE exist.
  assert.equal((await approvalsCli.patch(`/api/cases/${caseId}/messages/${id}`, { body: 'edited' })).status, 404);
  const del = await approvalsCli.request('DELETE', `/api/cases/${caseId}/messages/${id}`);
  assert.equal(del.status, 404);

  const after = await (await approvalsCli.get(`/api/cases/${caseId}/messages`)).json();
  assert.ok(after.messages.some((m) => m.body === 'Acknowledged, reviewing today.'), 'the message must still be intact');
});

test('an empty message is rejected', async () => {
  const res = await approvalsCli.post(`/api/cases/${caseId}/messages`, { body: '   ' });
  assert.equal(res.status, 400);
});

// ---------------------------------------------------------------------------
// Adding colleagues
// ---------------------------------------------------------------------------
test('an officer may only add a colleague from their own bureau', async () => {
  const crossBureau = await welfareCli.post(`/api/cases/${caseId}/participants`, { colleagueId: approvals.id });
  assert.equal(crossBureau.status, 403, 'cross-bureau additions must be refused');

  const ownBureau = await welfareCli.post(`/api/cases/${caseId}/participants`, { colleagueId: outsider.id });
  assert.equal(ownBureau.status, 200, 'own-bureau additions are allowed');

  // The new participant can now read the case room.
  assert.equal((await outsiderCli.get(`/api/cases/${caseId}`)).status, 200);
});

test('an officer cannot add an executive or an admin to a case', async () => {
  assert.equal((await welfareCli.post(`/api/cases/${caseId}/participants`, { colleagueId: executive.id })).status, 404);
  assert.equal((await welfareCli.post(`/api/cases/${caseId}/participants`, { colleagueId: admin.id })).status, 404);
});
