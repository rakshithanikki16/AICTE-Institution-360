'use strict';

const db = require('../db');
const { newId, newReference } = require('../lib/ids');
const { audit } = require('./audit');
const { routeComplaint } = require('./routing');
const { reevaluateAlerts } = require('./alerts');
const { redactComplaint } = require('./privacy');

/** Resolve (or create) an institution row from free-text / picker input. */
const findByAicteId = db.prepare('SELECT * FROM institutions WHERE lower(aicte_id) = lower(?)');
const findByName = db.prepare('SELECT * FROM institutions WHERE lower(name) = lower(?)');
const findById = db.prepare('SELECT * FROM institutions WHERE id = ?');
const insertInstitution = db.prepare(`
  INSERT INTO institutions (id, name, aicte_id, type, state, district, is_placeholder)
  VALUES (@id, @name, @aicte_id, @type, @state, @district, 1)
`);

function resolveInstitution(input) {
  const inst = input || {};
  const pickedId = (inst.id || '').trim();
  if (pickedId) {
    const byId = findById.get(pickedId);
    if (byId) return byId;
  }
  const aicteId = (inst.aicte_id || '').trim();
  if (aicteId) {
    const byAicte = findByAicteId.get(aicteId);
    if (byAicte) return byAicte;
  }
  const name = (inst.name || '').trim();
  if (name) {
    const byName = findByName.get(name);
    if (byName) return byName;
  }

  const slug = (name || 'institution').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 32);
  const id = `INST-${slug || 'unknown'}-${newId('').slice(1, 7)}`;
  insertInstitution.run({
    id,
    name: name || 'Unnamed institution',
    aicte_id: aicteId || null,
    type: inst.type || null,
    state: inst.state || null,
    district: inst.district || null,
  });
  return findById.get(id);
}

const insertComplaint = db.prepare(`
  INSERT INTO complaints (
    id, institution_id, institution_name, category, urgency, subject, description,
    incident_date, raised_with_institution, earlier_reference, resolution_sought,
    complainant_type, complainant_name, complainant_email, complainant_mobile, confidential,
    id_number, course, year_of_study, department, student_name, relationship, passing_year,
    status
  ) VALUES (
    @id, @institution_id, @institution_name, @category, @urgency, @subject, @description,
    @incident_date, @raised_with_institution, @earlier_reference, @resolution_sought,
    @complainant_type, @complainant_name, @complainant_email, @complainant_mobile, @confidential,
    @id_number, @course, @year_of_study, @department, @student_name, @relationship, @passing_year,
    'Received'
  )
`);

const insertRoute = db.prepare(`
  INSERT INTO complaint_routes (id, complaint_id, bureau_id, department_id, reason, confidence, is_primary, origin)
  VALUES (@id, @complaint_id, @bureau_id, @department_id, @reason, @confidence, @is_primary, @origin)
`);

const insertAttachment = db.prepare(`
  INSERT INTO complaint_attachments (id, complaint_id, filename, stored_name, size, mimetype)
  VALUES (@id, @complaint_id, @filename, @stored_name, @size, @mimetype)
`);

/**
 * Persist a public complaint, route it, store evidence references and
 * re-evaluate alerts. Runs inside a single transaction.
 */
const createComplaint = db.transaction((payload, files) => {
  const institution = resolveInstitution(payload.institution);
  const id = newReference();

  insertComplaint.run({
    id,
    institution_id: institution ? institution.id : null,
    institution_name: institution ? institution.name : (payload.institution && payload.institution.name) || 'Unknown',
    category: payload.category,
    urgency: payload.urgency || 'Normal',
    subject: payload.subject,
    description: payload.description,
    incident_date: payload.incident_date || null,
    raised_with_institution: payload.raised_with_institution || null,
    earlier_reference: payload.earlier_reference || null,
    resolution_sought: payload.resolution_sought || null,
    complainant_type: payload.complainant_type || null,
    complainant_name: payload.complainant_name || null,
    complainant_email: payload.complainant_email || null,
    complainant_mobile: payload.complainant_mobile || null,
    confidential: payload.confidential ? 1 : 0,
    id_number: payload.id_number || null,
    course: payload.course || null,
    year_of_study: payload.year_of_study || null,
    department: payload.department || null,
    student_name: payload.student_name || null,
    relationship: payload.relationship || null,
    passing_year: payload.passing_year || null,
  });

  const { routes } = routeComplaint({ category: payload.category, description: payload.description });
  for (const r of routes) {
    insertRoute.run({
      id: newId('rte'),
      complaint_id: id,
      bureau_id: r.bureauId,
      department_id: r.departmentId,
      reason: r.reason,
      confidence: r.confidence,
      is_primary: r.isPrimary ? 1 : 0,
      origin: r.origin,
    });
  }

  for (const f of files || []) {
    insertAttachment.run({
      id: newId('att'),
      complaint_id: id,
      filename: f.originalname,
      stored_name: f.stored_name,
      size: f.size,
      mimetype: f.mimetype,
    });
  }

  audit({
    actorLabel: 'Public form',
    event: 'COMPLAINT_RECEIVED',
    target: id,
    details: { institution: institution ? institution.name : null, routes: routes.map((r) => r.departmentId) },
  });

  reevaluateAlerts();
  return id;
});

const COMPLAINT_SELECT = `
  SELECT c.*, i.aicte_id AS institution_aicte_id, i.state AS institution_state, i.district AS institution_district
  FROM complaints c
  LEFT JOIN institutions i ON i.id = c.institution_id
`;

function routesFor(complaintId) {
  return db.prepare(`
    SELECT r.*, b.name AS bureau_name, d.name AS department_name
    FROM complaint_routes r
    JOIN bureaus b ON b.id = r.bureau_id
    JOIN departments d ON d.id = r.department_id
    WHERE r.complaint_id = ?
    ORDER BY r.is_primary DESC, r.confidence DESC
  `).all(complaintId);
}

function attachmentsFor(complaintId) {
  return db.prepare('SELECT id, filename, size, mimetype, created_at FROM complaint_attachments WHERE complaint_id = ?').all(complaintId);
}

/** Complaints visible to a bureau officer (their department only). */
function listForOfficer(user, { status, institutionId, search } = {}) {
  const params = [user.department_id];
  let sql = `
    SELECT DISTINCT c.*, i.aicte_id AS institution_aicte_id
    FROM complaints c
    JOIN complaint_routes r ON r.complaint_id = c.id
    LEFT JOIN institutions i ON i.id = c.institution_id
    WHERE r.department_id = ?
  `;
  if (status) { sql += ' AND c.status = ?'; params.push(status); }
  if (institutionId) { sql += ' AND c.institution_id = ?'; params.push(institutionId); }
  if (search) { sql += ' AND (c.subject LIKE ? OR c.description LIKE ? OR c.id LIKE ?)'; params.push(`%${search}%`, `%${search}%`, `%${search}%`); }
  sql += ' ORDER BY c.created_at DESC LIMIT 300';
  return db.prepare(sql).all(...params).map((row) => ({ ...redactComplaint(row), routes: routesFor(row.id) }));
}

/** Single complaint, enforcing that the officer's department is routed to it. */
function getForOfficer(user, id) {
  const row = db.prepare(`${COMPLAINT_SELECT} WHERE c.id = ?`).get(id);
  if (!row) return { notFound: true };
  const allowed = db.prepare('SELECT 1 FROM complaint_routes WHERE complaint_id = ? AND department_id = ?').get(id, user.department_id);
  if (!allowed) return { forbidden: true };
  return {
    complaint: { ...redactComplaint(row), routes: routesFor(id), attachments: attachmentsFor(id) },
  };
}

module.exports = {
  createComplaint,
  resolveInstitution,
  listForOfficer,
  getForOfficer,
  routesFor,
  attachmentsFor,
  COMPLAINT_SELECT,
};
