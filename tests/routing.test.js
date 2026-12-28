'use strict';

/**
 * Routing tests.
 *
 * Covers the two-stage routing engine:
 *   1. CATEGORY_ROUTES -> exactly one primary department per category.
 *   2. KEYWORD_RULES   -> explainable keyword scorer suggesting secondary depts.
 *   3. ALWAYS_CC       -> safety escalation for ragging / harassment.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { routeComplaint, scoreSecondaryDepartments } = require('../server/services/routing');
const { CATEGORY_ROUTES, ALWAYS_CC, KEYWORD_RULES } = require('../server/config/routing');

const LONG = 'This is a long enough description used to exercise the routing engine without tripping any keyword rules at all.';

test('every configured category maps to exactly one primary department', () => {
  for (const category of Object.keys(CATEGORY_ROUTES)) {
    const { routes, primary } = routeComplaint({ category, description: LONG });
    const primaries = routes.filter((r) => r.isPrimary);
    assert.equal(primaries.length, 1, `category "${category}" must have exactly one primary route`);
    assert.equal(routes[0].departmentId, primary.departmentId);
    assert.equal(routes[0].origin, 'CATEGORY_MAP');
    assert.equal(routes[0].confidence, 1.0);
  }
});

test('an unknown category falls back to the default department', () => {
  const { primary, routes } = routeComplaint({ category: 'No such category', description: LONG });
  assert.equal(primary.departmentId, 'PGRC_WELF');
  assert.equal(routes[0].departmentId, 'PGRC_WELF');
});

test('fee / refund complaints go to Finance and Fees as the primary route', () => {
  const { primary, routes, bureauCount } = routeComplaint({
    category: 'Fee / refund issue',
    description: LONG,
  });
  assert.equal(primary.bureauId, 'PGRC');
  assert.equal(primary.departmentId, 'PGRC_FIN');
  assert.equal(routes.length, 1, 'a plain fee complaint must not fan out');
  assert.equal(bureauCount, 1);
});

test('the keyword scorer suggests a secondary department from the description', () => {
  // Primary route is Finance, but the description also mentions lab equipment.
  const { routes } = routeComplaint({
    category: 'Fee / refund issue',
    description: 'They withheld my refund and the laboratory equipment and apparatus in the workshop are missing as well.',
  });

  const secondary = routes.find((r) => r.departmentId === 'RB_INSP');
  assert.ok(secondary, 'infrastructure department should be suggested');
  assert.equal(secondary.isPrimary, false);
  assert.equal(secondary.origin, 'KEYWORD_SCORER');
  assert.ok(secondary.confidence > 0.3 && secondary.confidence <= 0.9, `confidence out of range: ${secondary.confidence}`);
  assert.match(secondary.reason, /infrastructure/i);
  assert.match(secondary.reason, /hit/i);

  // The primary department must never be returned again as a suggestion.
  const financeDuplicates = routes.filter((r) => r.departmentId === 'PGRC_FIN');
  assert.equal(financeDuplicates.length, 1);
});

test('the keyword scorer never suggests the primary department', () => {
  const suggestions = scoreSecondaryDepartments(
    'my exam result certificate and marksheet were withheld and the exam revaluation was ignored',
    'PGRC_EXAM',
  );
  assert.equal(suggestions.some((s) => s.departmentId === 'PGRC_EXAM'), false);
});

test('confidence rises with the number of keyword hits and is capped', () => {
  const one = scoreSecondaryDepartments('the canteen was dirty', 'PGRC_EXAM')[0];
  const many = scoreSecondaryDepartments(
    'ragging, harassment, bullying, abuse and discrimination in the hostel mess and canteen transport',
    'PGRC_EXAM',
  )[0];
  assert.ok(one.confidence < many.confidence, 'more hits must raise confidence');
  assert.ok(many.confidence <= 0.9, 'confidence must be capped at 0.9');
});

test('ragging escalates to a second bureau (safety escalation)', () => {
  const { routes, bureauCount } = routeComplaint({ category: 'Ragging', description: LONG });
  assert.equal(bureauCount, 2, 'ragging must touch both bureaus');
  const safety = routes.find((r) => r.origin === 'SAFETY_ESCALATION');
  assert.ok(safety, 'a safety escalation route is expected');
  assert.equal(safety.departmentId, 'RB_APPR');
  assert.equal(safety.isPrimary, false);
  assert.ok(Object.keys(ALWAYS_CC).includes('Ragging'));
});

test('routing output is deterministic and stable for the same input', () => {
  const input = {
    category: 'Infrastructure / labs / library',
    description: 'The library building has no furniture and the workshop equipment is broken.',
  };
  const a = JSON.stringify(routeComplaint(input).routes);
  const b = JSON.stringify(routeComplaint(input).routes);
  assert.equal(a, b);
});

test('every keyword rule targets a real department and the config stays consistent', () => {
  const validDepartments = new Set(
    Object.values(CATEGORY_ROUTES).map((r) => r.departmentId)
      .concat(KEYWORD_RULES.map((r) => r.departmentId))
      .concat(Object.values(ALWAYS_CC).flat().map((r) => r.departmentId)),
  );
  for (const rule of KEYWORD_RULES) {
    assert.ok(validDepartments.has(rule.departmentId), `unknown department in keyword rule: ${rule.departmentId}`);
    assert.ok(Array.isArray(rule.keywords) && rule.keywords.length > 0);
  }
});
