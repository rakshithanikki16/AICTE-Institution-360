'use strict';

const db = require('../db');
const { newId } = require('../lib/ids');
const { audit } = require('./audit');

/** The hard rule: executives and admins never touch case chat. */
function canAccessCases(user) {
  return Boolean(user && user.role === 'BUREAU_OFFICER' && user.department_id);
}

function isParticipant(caseId, userId) {
  return Boolean(db.prepare('SELECT 1 FROM case_participants WHERE case_id = ? AND user_id = ?').get(caseId, userId));
}

function systemMessage(caseId, body) {
  db.prepare(`
    INSERT INTO messages (id, case_id, user_id, kind, body) VALUES (?, ?, NULL, 'SYSTEM', ?)
  `).run(newId('msg'), caseId, body);
}

/**
 * Create a case from an alert. Participants are limited to officers of the
 * bureaus/departments that the linked complaints are routed to.
 */
const createCaseFromAlert = db.transaction((user, alert, titleOverride) => {
  const complaintIds = alert.complaint_ids;
  const first = db.prepare('SELECT * FROM complaints WHERE id = ?').get(complaintIds[0]);
  const title = titleOverride || `Cross-bureau case · ${first ? first.institution_name : 'Institution'}`;
  const caseId = newId('case');

  db.prepare(`
    INSERT INTO cases (id, title, institution_id, institution_name, status, created_by)
    VALUES (?, ?, ?, ?, 'OPEN', ?)
  `).run(caseId, title, first ? first.institution_id : null, first ? first.institution_name : null, user.id);

  const linkC = db.prepare('INSERT OR IGNORE INTO case_complaints (case_id, complaint_id) VALUES (?, ?)');
  for (const cid of complaintIds) linkC.run(caseId, cid);

  // Participants: every active bureau officer whose department is routed to a linked complaint.
  const officers = db.prepare(`
    SELECT DISTINCT u.id, u.bureau_id, u.department_id
    FROM users u
    JOIN complaint_routes r ON r.department_id = u.department_id
    WHERE u.role = 'BUREAU_OFFICER' AND u.status = 'ACTIVE'
      AND r.complaint_id IN (${complaintIds.map(() => '?').join(',')})
  `).all(...complaintIds);

  const addP = db.prepare(`
    INSERT OR IGNORE INTO case_participants (case_id, user_id, bureau_id, department_id, added_by)
    VALUES (?, ?, ?, ?, ?)
  `);
  addP.run(caseId, user.id, user.bureau_id, user.department_id, user.id);
  for (const o of officers) addP.run(caseId, o.id, o.bureau_id, o.department_id, user.id);

  systemMessage(caseId, `Case opened from alert ${alert.rule}. Linked complaints: ${complaintIds.join(', ')}.`);
  audit({ actor: user, event: 'CASE_OPENED', target: caseId, details: { complaints: complaintIds, alert: alert.id } });

  return caseId;
});

function participants(caseId) {
  return db.prepare(`
    SELECT p.user_id, p.bureau_id, p.department_id, p.added_at,
           u.name, u.role, b.name AS bureau_name, d.name AS department_name
    FROM case_participants p
    JOIN users u ON u.id = p.user_id
    LEFT JOIN bureaus b ON b.id = p.bureau_id
    LEFT JOIN departments d ON d.id = p.department_id
    WHERE p.case_id = ?
    ORDER BY p.added_at
  `).all(caseId);
}

function actionsFor(caseId) {
  const rows = db.prepare(`
    SELECT a.*, u.name AS assignee_name, b.name AS bureau_name
    FROM actions a
    LEFT JOIN users u ON u.id = a.assignee_id
    LEFT JOIN bureaus b ON b.id = a.bureau_id
    WHERE a.case_id = ?
    ORDER BY a.due_date IS NULL, a.due_date
  `).all(caseId);
  const today = new Date().toISOString().slice(0, 10);
  return rows.map((a) => ({
    ...a,
    overdue: Boolean(a.due_date && a.due_date < today && a.status !== 'DONE' && a.status !== 'CANCELLED'),
  }));
}

function messagesFor(caseId) {
  return db.prepare(`
    SELECT m.id, m.kind, m.body, m.created_at, m.user_id,
           u.name AS sender_name, b.name AS bureau_name, d.name AS department_name
    FROM messages m
    LEFT JOIN users u ON u.id = m.user_id
    LEFT JOIN bureaus b ON b.id = u.bureau_id
    LEFT JOIN departments d ON d.id = u.department_id
    WHERE m.case_id = ?
    ORDER BY m.created_at, m.rowid
  `).all(caseId);
}

function summary(caseId) {
  const c = db.prepare('SELECT * FROM cases WHERE id = ?').get(caseId);
  if (!c) return null;
  const complaints = db.prepare(`
    SELECT c.id, c.subject, c.category, c.urgency, c.status, c.institution_name
    FROM case_complaints cc JOIN complaints c ON c.id = cc.complaint_id
    WHERE cc.case_id = ?
  `).all(caseId);
  const acts = actionsFor(caseId);
  return {
    case: c,
    complaints,
    participants: participants(caseId),
    actions: acts,
    overdue: acts.some((a) => a.overdue),
    openActions: acts.filter((a) => a.status !== 'DONE' && a.status !== 'CANCELLED').length,
  };
}

function getForUser(user, caseId) {
  if (!canAccessCases(user)) return { forbidden: true };
  const data = summary(caseId);
  if (!data) return { notFound: true };
  if (!isParticipant(caseId, user.id)) return { forbidden: true };
  return { data, messages: messagesFor(caseId) };
}

function addMessage(user, caseId, body) {
  if (!canAccessCases(user)) return { forbidden: true };
  if (!isParticipant(caseId, user.id)) return { forbidden: true };
  const id = newId('msg');
  db.prepare(`INSERT INTO messages (id, case_id, user_id, kind, body) VALUES (?, ?, ?, 'USER', ?)`)
    .run(id, caseId, user.id, body);
  db.prepare(`UPDATE cases SET updated_at = datetime('now') WHERE id = ?`).run(caseId);
  audit({ actor: user, event: 'CASE_MESSAGE', target: caseId, details: { messageId: id } });
  return { id };
}

function addParticipant(user, caseId, colleagueId) {
  if (!canAccessCases(user)) return { forbidden: true };
  if (!isParticipant(caseId, user.id)) return { forbidden: true };
  const colleague = db.prepare("SELECT * FROM users WHERE id = ? AND role = 'BUREAU_OFFICER' AND status = 'ACTIVE'").get(colleagueId);
  if (!colleague) return { notFound: true, error: 'Officer not found.' };
  // Own bureau only.
  if (colleague.bureau_id !== user.bureau_id) {
    return { forbidden: true, error: 'You can only add a colleague from your own bureau.' };
  }
  db.prepare(`INSERT OR IGNORE INTO case_participants (case_id, user_id, bureau_id, department_id, added_by) VALUES (?, ?, ?, ?, ?)`)
    .run(caseId, colleague.id, colleague.bureau_id, colleague.department_id, user.id);
  systemMessage(caseId, `${colleague.name} was added to the case.`);
  audit({ actor: user, event: 'CASE_PARTICIPANT_ADDED', target: caseId, details: { colleague: colleague.id } });
  return { ok: true };
}

function createAction(user, caseId, payload) {
  if (!canAccessCases(user)) return { forbidden: true };
  if (!isParticipant(caseId, user.id)) return { forbidden: true };
  const id = newId('act');
  db.prepare(`
    INSERT INTO actions (id, case_id, title, bureau_id, assignee_id, due_date, priority, status, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', ?)
  `).run(id, caseId, payload.title, payload.bureau_id || user.bureau_id, payload.assignee_id || null,
    payload.due_date || null, payload.priority || 'Normal', user.id);
  systemMessage(caseId, `Action created: "${payload.title}".`);
  audit({ actor: user, event: 'ACTION_CREATED', target: caseId, details: { actionId: id } });
  return { id };
}

function updateAction(user, caseId, actionId, patch) {
  if (!canAccessCases(user)) return { forbidden: true };
  if (!isParticipant(caseId, user.id)) return { forbidden: true };
  const existing = db.prepare('SELECT * FROM actions WHERE id = ? AND case_id = ?').get(actionId, caseId);
  if (!existing) return { notFound: true };
  const next = {
    title: patch.title ?? existing.title,
    due_date: patch.due_date ?? existing.due_date,
    priority: patch.priority ?? existing.priority,
    status: patch.status ?? existing.status,
    assignee_id: patch.assignee_id ?? existing.assignee_id,
  };
  db.prepare(`
    UPDATE actions SET title=@title, due_date=@due_date, priority=@priority, status=@status,
      assignee_id=@assignee_id, updated_at=datetime('now') WHERE id=@id
  `).run({ ...next, id: actionId });
  if (patch.status && patch.status !== existing.status) {
    systemMessage(caseId, `Action "${existing.title}" status changed ${existing.status} → ${patch.status}.`);
  }
  audit({ actor: user, event: 'ACTION_UPDATED', target: caseId, details: { actionId, patch } });
  return { ok: true };
}

function closeCase(user, caseId) {
  if (!canAccessCases(user)) return { forbidden: true };
  if (!isParticipant(caseId, user.id)) return { forbidden: true };
  db.prepare(`UPDATE cases SET status='CLOSED', closed_at=datetime('now'), updated_at=datetime('now') WHERE id = ?`).run(caseId);
  systemMessage(caseId, 'Case closed.');
  audit({ actor: user, event: 'CASE_CLOSED', target: caseId });
  return { ok: true };
}

function casesFor(user) {
  if (!canAccessCases(user)) return [];
  return db.prepare(`
    SELECT cs.* FROM cases cs
    JOIN case_participants p ON p.case_id = cs.id
    WHERE p.user_id = ?
    ORDER BY cs.updated_at DESC
  `).all(user.id);
}

/** Aggregate-only stats for executives and admins (no complaint-level detail). */
function aggregateStats() {
  const today = new Date().toISOString().slice(0, 10);
  const total = db.prepare('SELECT COUNT(*) n FROM cases').get().n;
  const open = db.prepare("SELECT COUNT(*) n FROM cases WHERE status = 'OPEN'").get().n;
  const closed = db.prepare("SELECT COUNT(*) n FROM cases WHERE status = 'CLOSED'").get().n;
  const overdue = db.prepare(`
    SELECT COUNT(DISTINCT a.case_id) n FROM actions a
    WHERE a.due_date IS NOT NULL AND a.due_date < ? AND a.status NOT IN ('DONE','CANCELLED')
  `).get(today).n;
  return { total, open, closed, overdue };
}

module.exports = {
  canAccessCases,
  isParticipant,
  createCaseFromAlert,
  getForUser,
  casesFor,
  addMessage,
  messagesFor,
  addParticipant,
  createAction,
  updateAction,
  closeCase,
  aggregateStats,
  participants,
  summary,
};
