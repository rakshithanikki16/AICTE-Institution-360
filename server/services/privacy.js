'use strict';

/**
 * Confidentiality helpers.
 *
 * When a complainant ticks "Keep my identity confidential from the institution",
 * the name, email and mobile are stripped from every officer-facing payload and
 * from CSV exports. Internal storage keeps the original values so the reviewing
 * authority (and the audit trail) remains complete.
 */

const HIDDEN = 'Withheld (confidential)';

function isConfidential(row) {
  return Number(row && row.confidential) === 1;
}

/** Strip identifying fields for officer/institution-facing output. */
function redactComplaint(row) {
  if (!row) return row;
  const out = { ...row };
  if (isConfidential(row)) {
    out.complainant_name = HIDDEN;
    out.complainant_email = null;
    out.complainant_mobile = null;
    out.id_number = null;
    out.student_name = null;
    out.identity_redacted = true;
  } else {
    out.identity_redacted = false;
  }
  return out;
}

/** Fields that must never appear in an export when confidential. */
function exportRow(row) {
  const safe = redactComplaint(row);
  return {
    reference: safe.id,
    institution: safe.institution_name,
    category: safe.category,
    urgency: safe.urgency,
    status: safe.status,
    submitted_at: safe.created_at,
    complainant: safe.complainant_name || '',
    email: safe.confidential ? 'WITHHELD' : (safe.complainant_email || ''),
    mobile: safe.confidential ? 'WITHHELD' : (safe.complainant_mobile || ''),
  };
}

function csvEscape(value) {
  const str = value === null || value === undefined ? '' : String(value);
  return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

function toCsv(rows) {
  const headers = ['reference', 'institution', 'category', 'urgency', 'status', 'submitted_at', 'complainant', 'email', 'mobile'];
  const lines = [headers.join(',')];
  for (const r of rows) {
    lines.push(headers.map((h) => csvEscape(r[h])).join(','));
  }
  return lines.join('\n');
}

module.exports = { isConfidential, redactComplaint, exportRow, toCsv, HIDDEN };
