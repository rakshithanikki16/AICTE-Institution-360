'use strict';

/**
 * PLACEHOLDER bureau / department master data.
 *
 * These values are NOT the official AICTE list. Replace the two arrays below
 * with the official bureau and department list before any real deployment and
 * then re-run `npm run seed:reset`.
 *
 * Rule: every department belongs to exactly ONE bureau.
 */

const BUREAUS = [
  { id: 'PGRC', name: 'PGRC (Placeholder)', note: 'Public Grievance Redressal Committee - placeholder name' },
  { id: 'RB', name: 'Regional Bureau (Placeholder)', note: 'Regional Bureau - placeholder name' },
];

/**
 * `officerEmail` is optional. When set, `npm run seed` uses it for that
 * department's BUREAU_OFFICER account instead of the generated
 * `officer.<department>@example.com` placeholder address. Remove the line
 * to fall back to the generated address.
 */
const DEPARTMENTS = [
  // --- PGRC ---
  { id: 'PGRC_FIN', bureauId: 'PGRC', name: 'Finance and Fees (Placeholder)' },
  { id: 'PGRC_EXAM', bureauId: 'PGRC', name: 'Examinations (Placeholder)' },
  { id: 'PGRC_WELF', bureauId: 'PGRC', name: 'Student Welfare and Anti-Ragging (Placeholder)' },
  { id: 'PGRC_SCHOL', bureauId: 'PGRC', name: 'Scholarships (Placeholder)' },
  // --- RB ---
  { id: 'RB_APPR', bureauId: 'RB', name: 'Approvals and Compliance (Placeholder)' },
  { id: 'RB_FHR', bureauId: 'RB', name: 'Faculty and HR (Placeholder)' },
  { id: 'RB_INSP', bureauId: 'RB', name: 'Infrastructure and Inspection (Placeholder)' },
];

module.exports = { BUREAUS, DEPARTMENTS };
