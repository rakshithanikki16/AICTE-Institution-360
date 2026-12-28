'use strict';

/**
 * Alert engine tests: one test per rule plus the de-duplication contract.
 *
 *   Rule A  same-department hotspot (N complaints, same institution, same
 *           department, within the window)
 *   Rule B  cross-bureau complaint (one complaint routed to >1 bureau)
 *   Rule C  cross-bureau institution pattern (same institution in >=2 bureaus)
 */

const { test, after } = require('node:test');
const assert = require('node:assert/strict');

const h = require('./helpers');
const { reevaluateAlerts } = require('../server/services/alerts');
const { submitViaService } = require('./helpers');

after(() => h.cleanup());

function alertByKey(key) {
  return h.db.prepare('SELECT * FROM alerts WHERE dedupe_key = ?').get(key);
}

function institutionByName(name) {
  return h.db.prepare('SELECT * FROM institutions WHERE name = ?').get(name);
}

// ---------------------------------------------------------------------------
// Rule A
// ---------------------------------------------------------------------------
test('Rule A: three complaints about one institution to one department raise a hotspot alert', () => {
  const NAME = 'Hotspot Test Institute';
  for (let i = 0; i < 3; i += 1) {
    submitViaService({
      category: 'Fee / refund issue',
      subject: `Refund not processed (${i + 1})`,
      description:
        'The refund of the caution deposit was not processed by the accounts section even after several written reminders and visits to the office.',
      complainant_email: `hotspot${i}@example.com`,
      institution_name: NAME,
    });
  }

  const inst = institutionByName(NAME);
  assert.ok(inst, 'institution should have been created');

  const alert = alertByKey(`A:PGRC_FIN:${inst.id}`);
  assert.ok(alert, 'hotspot alert should exist');
  assert.equal(alert.type, 'HOTSPOT');
  assert.match(alert.rule, /hotspot/i);
  assert.equal(alert.status, 'NEW');

  const counts = JSON.parse(alert.counts_json);
  assert.equal(counts.complaints, 3);
  assert.equal(counts.threshold, 3);
  assert.equal(counts.windowDays, 30);

  const ids = JSON.parse(alert.complaint_ids);
  assert.equal(ids.length, 3, 'the alert must link all three complaints');
});

test('Rule A does not fire below the threshold', () => {
  const NAME = 'Below Threshold Institute';
  submitViaService({
    category: 'Fee / refund issue',
    description: 'The refund of the caution deposit was not processed by the accounts section after one written reminder only.',
    complainant_email: 'below1@example.com',
    institution_name: NAME,
  });
  const inst = institutionByName(NAME);
  assert.equal(alertByKey(`A:PGRC_FIN:${inst.id}`), undefined);
});

// ---------------------------------------------------------------------------
// Rule B
// ---------------------------------------------------------------------------
test('Rule B: one complaint touching two bureaus alerts both bureaus', () => {
  const NAME = 'Cross Bureau Complaint Institute';
  const complaintId = submitViaService({
    category: 'Ragging',
    subject: 'Ragging in the hostel',
    description:
      'Senior students have repeatedly harassed and bullied first year students in the hostel and nobody from the institute has acted on the written complaint.',
    complainant_email: 'ragging@example.com',
    institution_name: NAME,
  });

  const alerts = h.db.prepare(
    "SELECT * FROM alerts WHERE type = 'CROSS_BUREAU_COMPLAINT' AND complaint_ids LIKE ?",
  ).all(`%${complaintId}%`);

  assert.ok(alerts.length >= 2, 'both bureaus must be alerted');
  const bureaus = new Set(alerts.map((a) => a.bureau_id));
  assert.ok(bureaus.has('PGRC'));
  assert.ok(bureaus.has('RB'));
  for (const a of alerts) {
    assert.match(a.rule, /cross-bureau complaint/i);
    assert.equal(JSON.parse(a.counts_json).bureaus, 2);
  }
});

// ---------------------------------------------------------------------------
// Rule C
// ---------------------------------------------------------------------------
test('Rule C: an institution with complaints in two bureaus raises a pattern alert for each bureau', () => {
  const NAME = 'Pattern Test Institute';
  submitViaService({
    category: 'Fee / refund issue',
    subject: 'Accounts did not respond',
    description: 'The office did not respond to my written representation about the pending matter for several weeks in a row.',
    complainant_email: 'pattern1@example.com',
    institution_name: NAME,
  });
  submitViaService({
    category: 'Faculty shortage / quality',
    subject: 'No reply from the section',
    description: 'The matter was brought to the notice of the concerned section but no reply was received at any point in time.',
    complainant_email: 'pattern2@example.com',
    institution_name: NAME,
  });

  const inst = institutionByName(NAME);
  const alerts = h.db.prepare(
    "SELECT * FROM alerts WHERE type = 'CROSS_BUREAU_PATTERN' AND institution_id = ?",
  ).all(inst.id);

  assert.equal(alerts.length, 2, 'one pattern alert per concerned bureau');
  const bureaus = alerts.map((a) => a.bureau_id).sort();
  assert.deepEqual(bureaus, ['PGRC', 'RB']);
  for (const a of alerts) {
    assert.equal(a.department_id, null, 'pattern alerts are bureau-wide, not department-scoped');
    assert.match(a.rule, /cross-bureau institution pattern/i);
    assert.ok(JSON.parse(a.counts_json).bureaus >= 2);
  }
});

// ---------------------------------------------------------------------------
// De-duplication / idempotency
// ---------------------------------------------------------------------------
test('re-evaluation is idempotent: no duplicate alerts are created', () => {
  const before = h.db.prepare('SELECT COUNT(*) AS n FROM alerts').get().n;
  const created = reevaluateAlerts();
  const after = h.db.prepare('SELECT COUNT(*) AS n FROM alerts').get().n;
  assert.equal(created.length, 0, 'no new alerts should be created by a second pass');
  assert.equal(after, before, 'alert count must not change');
});

test('a dismissed alert is never resurrected by re-evaluation', () => {
  const alert = h.db.prepare("SELECT * FROM alerts WHERE type = 'HOTSPOT' LIMIT 1").get();
  assert.ok(alert, 'expected at least one hotspot alert from an earlier test');
  h.db.prepare("UPDATE alerts SET status = 'DISMISSED', dismiss_reason = 'Handled directly' WHERE id = ?").run(alert.id);

  reevaluateAlerts();

  const afterRow = h.db.prepare('SELECT status, dismiss_reason FROM alerts WHERE id = ?').get(alert.id);
  assert.equal(afterRow.status, 'DISMISSED');
  assert.equal(afterRow.dismiss_reason, 'Handled directly');
});

test('acknowledged alerts are refreshed but keep their human status', () => {
  const alert = h.db.prepare("SELECT * FROM alerts WHERE status = 'NEW' LIMIT 1").get();
  assert.ok(alert, 'expected at least one NEW alert');
  h.db.prepare("UPDATE alerts SET status = 'ACKNOWLEDGED' WHERE id = ?").run(alert.id);

  reevaluateAlerts();

  const afterRow = h.db.prepare('SELECT status FROM alerts WHERE id = ?').get(alert.id);
  assert.equal(afterRow.status, 'ACKNOWLEDGED');
});

test('alerts are only visible to the department they concern (or the whole bureau for pattern alerts)', () => {
  // eslint-disable-next-line global-require
  const { alertsFor } = require('../server/services/alerts');

  const welfareVisible = alertsFor({ id: 'u1', role: 'BUREAU_OFFICER', bureau_id: 'PGRC', department_id: 'PGRC_WELF' });
  const financeVisible = alertsFor({ id: 'u2', role: 'BUREAU_OFFICER', bureau_id: 'PGRC', department_id: 'PGRC_FIN' });

  const financeHotspot = h.db.prepare(
    "SELECT * FROM alerts WHERE dedupe_key LIKE 'A:PGRC_FIN:%'",
  ).all();
  assert.ok(financeHotspot.length > 0);

  // The finance hotspot must be visible to the finance officer...
  for (const a of financeHotspot) {
    assert.ok(financeVisible.some((x) => x.id === a.id), 'finance officer must see their own hotspot');
    assert.equal(welfareVisible.some((x) => x.id === a.id), false, 'welfare officer must not see a finance hotspot');
  }

  // ...and a bureau-wide pattern alert is visible to every officer of that bureau.
  const pgrcPattern = h.db.prepare(
    "SELECT * FROM alerts WHERE type = 'CROSS_BUREAU_PATTERN' AND bureau_id = 'PGRC' AND department_id IS NULL",
  ).all();
  assert.ok(pgrcPattern.length > 0);
  for (const a of pgrcPattern) {
    assert.ok(welfareVisible.some((x) => x.id === a.id));
    assert.ok(financeVisible.some((x) => x.id === a.id));
  }
});
