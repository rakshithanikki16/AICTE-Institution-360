'use strict';

const express = require('express');
const { z } = require('zod');
const db = require('../db');
const { BUREAUS, DEPARTMENTS } = require('../config/bureaus');
const { createComplaint, resolveInstitution } = require('../services/complaints');
const { publicFormLimiter, trackingLimiter } = require('../middleware/limits');
const { complaintUpload } = require('../middleware/upload');
const { validateBody } = require('../middleware/validate');

const router = express.Router();

/** Bureaus + departments for the login dropdowns (department -> one bureau). */
router.get('/bureaus', (_req, res) => {
  res.json({
    placeholder: true,
    note: 'Placeholder bureaus/departments. Replace server/config/bureaus.js with the official list.',
    bureaus: BUREAUS.map((b) => ({
      id: b.id,
      name: b.name,
      departments: DEPARTMENTS.filter((d) => d.bureauId === b.id).map((d) => ({ id: d.id, name: d.name })),
    })),
  });
});

/** Institution picker search against the local institutions table. */
router.get('/institutions', (req, res) => {
  const q = String(req.query.q || '').trim();
  const rows = q
    ? db.prepare(`
        SELECT id, name, aicte_id, type, state, district FROM institutions
        WHERE name LIKE ? OR aicte_id LIKE ?
        ORDER BY name LIMIT 15
      `).all(`%${q}%`, `%${q}%`)
    : db.prepare('SELECT id, name, aicte_id, type, state, district FROM institutions ORDER BY name LIMIT 15').all();
  res.json({ institutions: rows });
});

function parseBool(v) {
  return v === true || v === 'true' || v === 'on' || v === '1' || v === 'yes';
}

const complaintSchema = z.object({
  category: z.string().trim().min(1, 'Category is required.'),
  subject: z.string().trim().min(1, 'Subject is required.').max(200),
  description: z.string().trim().min(50, 'Please give at least 50 characters.'),
  urgency: z.string().trim().default('Normal'),
  incident_date: z.string().trim().optional().nullable(),
  raised_with_institution: z.string().trim().optional().nullable(),
  earlier_reference: z.string().trim().optional().nullable(),
  resolution_sought: z.string().trim().optional().nullable(),
  complainant_type: z.string().trim().min(1, 'Please tell us who is filing.'),
  complainant_name: z.string().trim().min(1, 'Name is required.'),
  complainant_email: z.string().trim().email('Enter a valid email address.'),
  complainant_mobile: z.string().trim().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit mobile number.'),
  confidential: z.any().optional(),
  id_number: z.string().trim().optional().nullable(),
  course: z.string().trim().optional().nullable(),
  year_of_study: z.string().trim().optional().nullable(),
  department: z.string().trim().optional().nullable(),
  student_name: z.string().trim().optional().nullable(),
  relationship: z.string().trim().optional().nullable(),
  passing_year: z.string().trim().optional().nullable(),
  // institution, either an existing id/name or free text
  institution_id: z.string().trim().optional().nullable(),
  institution_name: z.string().trim().min(1, 'Institution name is required.'),
  institution_aicte_id: z.string().trim().optional().nullable(),
  institution_type: z.string().trim().optional().nullable(),
  institution_state: z.string().trim().optional().nullable(),
  institution_district: z.string().trim().optional().nullable(),
  declaration: z.any().optional(),
});

/** Public complaint submission (rate-limited, evidence stored outside web root). */
router.post('/complaints', publicFormLimiter, complaintUpload, validateBody(complaintSchema), (req, res, next) => {
  try {
    const b = req.body;
    if (!parseBool(b.declaration)) {
      return res.status(400).json({ error: 'You must accept the declaration before submitting.' });
    }
    const ref = createComplaint({
      category: b.category,
      subject: b.subject,
      description: b.description,
      urgency: b.urgency,
      incident_date: b.incident_date || null,
      raised_with_institution: b.raised_with_institution || null,
      earlier_reference: b.earlier_reference || null,
      resolution_sought: b.resolution_sought || null,
      complainant_type: b.complainant_type,
      complainant_name: b.complainant_name,
      complainant_email: b.complainant_email,
      complainant_mobile: b.complainant_mobile,
      confidential: parseBool(b.confidential),
      id_number: b.id_number || null,
      course: b.course || null,
      year_of_study: b.year_of_study || null,
      department: b.department || null,
      student_name: b.student_name || null,
      relationship: b.relationship || null,
      passing_year: b.passing_year || null,
      institution: {
        id: b.institution_id || '',
        name: b.institution_name,
        aicte_id: b.institution_aicte_id || '',
        type: b.institution_type || '',
        state: b.institution_state || '',
        district: b.institution_district || '',
      },
    }, (req.files || []).map((f) => ({ originalname: f.originalname, stored_name: f.filename, size: f.size, mimetype: f.mimetype })));

    return res.status(201).json({
      reference: ref,
      message: 'Complaint recorded on the AICTE Institution 360 server. Keep the reference number to track it.',
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * Public tracking. Requires BOTH the reference and the email used to file it,
 * so references cannot be enumerated. Never returns officer names or chat.
 */
router.get('/track', trackingLimiter, (req, res) => {
  const reference = String(req.query.reference || '').trim();
  const email = String(req.query.email || '').trim();
  if (!reference || !email) return res.status(400).json({ error: 'Reference number and email are both required.' });

  const row = db.prepare(`
    SELECT * FROM complaints WHERE id = ? AND lower(complainant_email) = lower(?)
  `).get(reference, email);
  if (!row) return res.status(404).json({ error: 'No complaint matches that reference and email.' });

  const routes = db.prepare(`
    SELECT r.created_at, r.is_primary, d.name AS department_name, b.name AS bureau_name
    FROM complaint_routes r
    JOIN departments d ON d.id = r.department_id
    JOIN bureaus b ON b.id = r.bureau_id
    WHERE r.complaint_id = ?
    ORDER BY r.is_primary DESC, r.confidence DESC
  `).all(reference);

  const timeline = [{ at: row.created_at, label: 'Complaint received' }];
  for (const r of routes) {
    timeline.push({ at: r.created_at, label: `Routed to ${r.department_name}, ${r.bureau_name}${r.is_primary ? ' (primary)' : ''}` });
  }
  if (row.updated_at !== row.created_at) timeline.push({ at: row.updated_at, label: `Status updated: ${row.status}` });
  timeline.sort((a, b) => String(a.at).localeCompare(String(b.at)));

  res.json({
    complaint: {
      reference: row.id,
      institution: row.institution_name,
      category: row.category,
      urgency: row.urgency,
      subject: row.subject,
      status: row.status,
      submitted_at: row.created_at,
      last_update: row.updated_at,
    },
    timeline,
  });
});

module.exports = router;
