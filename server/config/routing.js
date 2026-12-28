'use strict';

/**
 * Complaint routing configuration.
 *
 * 1. CATEGORY_ROUTES maps every public complaint category (as used in
 *    complaint-module.html) to exactly ONE primary department.
 * 2. KEYWORD_RULES is the explainable keyword scorer used to SUGGEST secondary
 *    departments from the complaint description. It is a plain token matcher -
 *    it is NOT machine learning and the UI must not claim otherwise.
 * 3. Categories that are inherently multi-bureau (safety / harassment) get the
 *    additional departments listed in ALWAYS_CC.
 */

const CATEGORY_ROUTES = {
  'Fee / refund issue': { bureauId: 'PGRC', departmentId: 'PGRC_FIN' },
  'Admission irregularity': { bureauId: 'RB', departmentId: 'RB_APPR' },
  'Examination / results': { bureauId: 'PGRC', departmentId: 'PGRC_EXAM' },
  'Ragging': { bureauId: 'PGRC', departmentId: 'PGRC_WELF' },
  'Harassment (including workplace / women)': { bureauId: 'PGRC', departmentId: 'PGRC_WELF' },
  'Harassment of SC/ST/minority students or staff': { bureauId: 'PGRC', departmentId: 'PGRC_WELF' },
  'Faculty shortage / quality': { bureauId: 'RB', departmentId: 'RB_FHR' },
  'Infrastructure / labs / library': { bureauId: 'RB', departmentId: 'RB_INSP' },
  'Hostel / canteen / transport': { bureauId: 'PGRC', departmentId: 'PGRC_WELF' },
  'Placement misrepresentation': { bureauId: 'RB', departmentId: 'RB_APPR' },
  'Scholarship issue': { bureauId: 'PGRC', departmentId: 'PGRC_SCHOL' },
  'Fake approval / affiliation claim': { bureauId: 'RB', departmentId: 'RB_APPR' },
  'Certificate / document withholding': { bureauId: 'PGRC', departmentId: 'PGRC_EXAM' },
  'Other': { bureauId: 'PGRC', departmentId: 'PGRC_WELF' },
};

/** Fallback when a category is not present in CATEGORY_ROUTES. */
const DEFAULT_ROUTE = { bureauId: 'PGRC', departmentId: 'PGRC_WELF' };

/** Second department always copied in for safety-critical categories. */
const ALWAYS_CC = {
  'Ragging': [{ bureauId: 'RB', departmentId: 'RB_APPR', reason: 'Safety escalation is copied to Approvals and Compliance.' }],
  'Harassment (including workplace / women)': [{ bureauId: 'RB', departmentId: 'RB_APPR', reason: 'Safety escalation is copied to Approvals and Compliance.' }],
  'Harassment of SC/ST/minority students or staff': [{ bureauId: 'RB', departmentId: 'RB_APPR', reason: 'Safety escalation is copied to Approvals and Compliance.' }],
};

/**
 * Explainable keyword scorer. Each rule fires when the description contains at
 * least one of its tokens (whole-word, case-insensitive). Multiple hits raise
 * confidence. Confidence is a transparent count-based score, not a model.
 */
const KEYWORD_RULES = [
  { bureauId: 'RB', departmentId: 'RB_INSP', label: 'infrastructure / laboratory',
    keywords: ['laboratory', 'lab', 'labs', 'equipment', 'apparatus', 'infrastructure', 'classroom', 'building', 'library', 'workshop'] },
  { bureauId: 'PGRC', departmentId: 'PGRC_FIN', label: 'fees / refunds',
    keywords: ['fee', 'fees', 'refund', 'refunded', 'bursar', 'charges', 'tuition', 'caution deposit', 'overcharging'] },
  { bureauId: 'PGRC', departmentId: 'PGRC_SCHOL', label: 'scholarships',
    keywords: ['scholarship', 'stipend', 'reimbursement', 'waiver', 'financial aid'] },
  { bureauId: 'RB', departmentId: 'RB_FHR', label: 'faculty / HR',
    keywords: ['faculty', 'teacher', 'professor', 'lecturer', 'pay scale', 'salary', 'workload', 'appraisal'] },
  { bureauId: 'PGRC', departmentId: 'PGRC_WELF', label: 'welfare / safety',
    keywords: ['ragging', 'harassment', 'abuse', 'bullying', 'discrimination', 'hostel', 'mess', 'canteen', 'transport'] },
  { bureauId: 'PGRC', departmentId: 'PGRC_EXAM', label: 'examinations',
    keywords: ['exam', 'examination', 'result', 'results', 'revaluation', 'marksheet', 'certificate', 'degree', 'transcript'] },
  { bureauId: 'RB', departmentId: 'RB_APPR', label: 'approvals / compliance',
    keywords: ['approval', 'affiliation', 'recognition', 'aicte', 'compliance', 'placement', 'recruiter', 'package', 'misrepresentation', 'intake'] },
];

module.exports = { CATEGORY_ROUTES, DEFAULT_ROUTE, ALWAYS_CC, KEYWORD_RULES };
