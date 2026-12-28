'use strict';

const Database = require('better-sqlite3');
const config = require('./config');

const db = new Database(config.databaseFile);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

/**
 * Schema. All statements are idempotent so the server can be started before
 * the seed script has ever been run.
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS bureaus (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  is_placeholder INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS departments (
  id            TEXT PRIMARY KEY,
  bureau_id     TEXT NOT NULL REFERENCES bureaus(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  is_placeholder INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  role          TEXT NOT NULL CHECK (role IN ('BUREAU_OFFICER','EXECUTIVE_OFFICER','ADMIN')),
  bureau_id     TEXT REFERENCES bureaus(id),
  department_id TEXT REFERENCES departments(id),
  password_hash TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','DISABLED')),
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until  TEXT,
  is_demo       INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_users_department ON users(department_id);
CREATE INDEX IF NOT EXISTS idx_users_bureau ON users(bureau_id);

CREATE TABLE IF NOT EXISTS institutions (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  aicte_id      TEXT,
  type          TEXT,
  state         TEXT,
  district      TEXT,
  is_placeholder INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_institutions_name ON institutions(name);
CREATE INDEX IF NOT EXISTS idx_institutions_aicte_id ON institutions(aicte_id);

CREATE TABLE IF NOT EXISTS complaints (
  id                  TEXT PRIMARY KEY,
  institution_id      TEXT REFERENCES institutions(id),
  institution_name    TEXT NOT NULL,
  category            TEXT NOT NULL,
  urgency             TEXT NOT NULL DEFAULT 'Normal',
  subject             TEXT NOT NULL,
  description         TEXT NOT NULL,
  incident_date       TEXT,
  raised_with_institution TEXT,
  earlier_reference   TEXT,
  resolution_sought   TEXT,
  complainant_type    TEXT,
  complainant_name    TEXT,
  complainant_email   TEXT,
  complainant_mobile  TEXT,
  confidential        INTEGER NOT NULL DEFAULT 0,
  id_number           TEXT,
  course              TEXT,
  year_of_study       TEXT,
  department          TEXT,
  student_name        TEXT,
  relationship        TEXT,
  passing_year        TEXT,
  status              TEXT NOT NULL DEFAULT 'Received',
  created_at          TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_complaints_institution ON complaints(institution_id);
CREATE INDEX IF NOT EXISTS idx_complaints_created ON complaints(created_at);

CREATE TABLE IF NOT EXISTS complaint_attachments (
  id            TEXT PRIMARY KEY,
  complaint_id  TEXT NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
  filename      TEXT NOT NULL,
  stored_name   TEXT NOT NULL,
  size          INTEGER NOT NULL,
  mimetype      TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_attachments_complaint ON complaint_attachments(complaint_id);

CREATE TABLE IF NOT EXISTS complaint_routes (
  id            TEXT PRIMARY KEY,
  complaint_id  TEXT NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
  bureau_id     TEXT NOT NULL REFERENCES bureaus(id),
  department_id TEXT NOT NULL REFERENCES departments(id),
  reason        TEXT NOT NULL,
  confidence    REAL NOT NULL DEFAULT 1.0,
  is_primary    INTEGER NOT NULL DEFAULT 0,
  origin        TEXT NOT NULL DEFAULT 'AUTO',
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_routes_complaint ON complaint_routes(complaint_id);
CREATE INDEX IF NOT EXISTS idx_routes_department ON complaint_routes(department_id);

CREATE TABLE IF NOT EXISTS department_requests (
  id                TEXT PRIMARY KEY,
  complaint_id      TEXT NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
  from_department_id TEXT NOT NULL REFERENCES departments(id),
  to_department_id  TEXT NOT NULL REFERENCES departments(id),
  reason            TEXT NOT NULL,
  status            TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACCEPTED','REJECTED')),
  requested_by      TEXT REFERENCES users(id),
  decided_by        TEXT REFERENCES users(id),
  decision_note     TEXT,
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  decided_at        TEXT
);
CREATE INDEX IF NOT EXISTS idx_dept_requests_complaint ON department_requests(complaint_id);

CREATE TABLE IF NOT EXISTS alerts (
  id            TEXT PRIMARY KEY,
  type          TEXT NOT NULL,
  rule          TEXT NOT NULL,
  institution_id TEXT,
  bureau_id     TEXT,
  department_id TEXT,
  complaint_ids TEXT NOT NULL DEFAULT '[]',
  counts_json   TEXT NOT NULL DEFAULT '{}',
  message       TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW','ACKNOWLEDGED','CASE_OPENED','DISMISSED')),
  dismiss_reason TEXT,
  case_id       TEXT,
  dedupe_key    TEXT NOT NULL UNIQUE,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_alerts_department ON alerts(department_id);
CREATE INDEX IF NOT EXISTS idx_alerts_institution ON alerts(institution_id);
CREATE INDEX IF NOT EXISTS idx_alerts_created ON alerts(created_at);

CREATE TABLE IF NOT EXISTS cases (
  id            TEXT PRIMARY KEY,
  title         TEXT NOT NULL,
  institution_id TEXT REFERENCES institutions(id),
  institution_name TEXT,
  status        TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CLOSED')),
  created_by    TEXT REFERENCES users(id),
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at     TEXT
);
CREATE INDEX IF NOT EXISTS idx_cases_institution ON cases(institution_id);

CREATE TABLE IF NOT EXISTS case_complaints (
  case_id       TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  complaint_id  TEXT NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
  PRIMARY KEY (case_id, complaint_id)
);

CREATE TABLE IF NOT EXISTS case_participants (
  case_id       TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bureau_id     TEXT,
  department_id TEXT,
  added_by      TEXT,
  added_at      TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (case_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_participants_case ON case_participants(case_id);

CREATE TABLE IF NOT EXISTS messages (
  id            TEXT PRIMARY KEY,
  case_id       TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  user_id       TEXT,
  kind          TEXT NOT NULL DEFAULT 'USER' CHECK (kind IN ('USER','SYSTEM')),
  body          TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_messages_case ON messages(case_id);
CREATE INDEX IF NOT EXISTS idx_messages_created ON messages(created_at);

CREATE TABLE IF NOT EXISTS case_attachments (
  id            TEXT PRIMARY KEY,
  case_id       TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  message_id    TEXT REFERENCES messages(id) ON DELETE SET NULL,
  filename      TEXT NOT NULL,
  stored_name   TEXT NOT NULL,
  size          INTEGER NOT NULL,
  mimetype      TEXT NOT NULL,
  uploaded_by   TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_case_attachments_case ON case_attachments(case_id);

CREATE TABLE IF NOT EXISTS actions (
  id            TEXT PRIMARY KEY,
  case_id       TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  title         TEXT NOT NULL,
  bureau_id     TEXT,
  assignee_id   TEXT REFERENCES users(id),
  due_date      TEXT,
  priority      TEXT NOT NULL DEFAULT 'Normal',
  status        TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','IN_PROGRESS','DONE','CANCELLED')),
  created_by    TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_actions_case ON actions(case_id);
CREATE INDEX IF NOT EXISTS idx_actions_due ON actions(due_date);

CREATE TABLE IF NOT EXISTS audit_logs (
  id            TEXT PRIMARY KEY,
  actor_id      TEXT,
  actor_label   TEXT,
  event         TEXT NOT NULL,
  target        TEXT,
  details       TEXT,
  ip            TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);
`;

db.exec(SCHEMA);

module.exports = db;
