'use strict';

const { CATEGORY_ROUTES, DEFAULT_ROUTE, ALWAYS_CC, KEYWORD_RULES } = require('../config/routing');

/**
 * Explainable keyword scorer over the complaint description.
 * Returns suggested secondary routes (never the primary department).
 * This is a deterministic token-frequency rule engine - not a language model.
 */
function scoreSecondaryDepartments(description, primaryDepartmentId) {
  const text = String(description || '').toLowerCase();
  const tokens = new Set(text.replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean));
  const results = [];

  for (const rule of KEYWORD_RULES) {
    if (rule.departmentId === primaryDepartmentId) continue;
    const hits = rule.keywords.filter((k) => tokens.has(k) || text.includes(k));
    if (hits.length === 0) continue;
    // Transparent count-based confidence: 1 hit => 0.45, each extra hit +0.15, capped 0.9.
    const confidence = Math.min(0.9, 0.3 + hits.length * 0.15);
    results.push({
      bureauId: rule.bureauId,
      departmentId: rule.departmentId,
      reason: `Keyword scorer matched ${rule.label}: ${hits.slice(0, 6).join(', ')} (${hits.length} hit${hits.length > 1 ? 's' : ''}).`,
      confidence: Number(confidence.toFixed(2)),
      isPrimary: false,
      origin: 'KEYWORD_SCORER',
    });
  }

  // Highest confidence first, then department id for stable ordering.
  results.sort((a, b) => b.confidence - a.confidence || a.departmentId.localeCompare(b.departmentId));
  return results;
}

/**
 * Full routing decision for a complaint.
 * @returns {{routes: Array, primary: Object, bureauCount: number}}
 */
function routeComplaint({ category, description }) {
  const primary = CATEGORY_ROUTES[category] || DEFAULT_ROUTE;

  const routes = [{
    bureauId: primary.bureauId,
    departmentId: primary.departmentId,
    reason: `Category "${category}" is mapped to this department (primary route).`,
    confidence: 1.0,
    isPrimary: true,
    origin: 'CATEGORY_MAP',
  }];

  // Safety-critical categories always copy a compliance department.
  for (const cc of (ALWAYS_CC[category] || [])) {
    if (!routes.some((r) => r.departmentId === cc.departmentId)) {
      routes.push({ ...cc, confidence: 0.8, isPrimary: false, origin: 'SAFETY_ESCALATION' });
    }
  }

  for (const suggestion of scoreSecondaryDepartments(description, primary.departmentId)) {
    if (!routes.some((r) => r.departmentId === suggestion.departmentId)) routes.push(suggestion);
  }

  const bureauCount = new Set(routes.map((r) => r.bureauId)).size;
  return { routes, primary, bureauCount };
}

module.exports = { routeComplaint, scoreSecondaryDepartments };
