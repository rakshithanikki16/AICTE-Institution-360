'use strict';

/**
 * Seed script.
 *
 * Creates:
 *   - placeholder bureaus & departments (from server/config/bureaus.js)
 *   - placeholder institutions (fictional, clearly labelled)
 *   - ONE clearly-labelled DEMO account per role and per department
 *
 * Creates NO complaints, alerts or cases.
 *
 * Usage:
 *   npm run seed           # idempotent: adds anything missing
 *   npm run seed:reset     # wipes users/complaints/alerts/cases first
 */

const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const config = require('./config');

if (config.env === 'production' && process.env.HOSTED_DEMO !== 'true') {
  throw new Error('Demo seed is not available in production.');
}
const db = require('./db');
const { BUREAUS, DEPARTMENTS } = require('./config/bureaus');
const { newId } = require('./lib/ids');

const RESET = process.argv.includes('--reset');
if (config.env === 'production' && RESET) throw new Error('Reset disabled in production.');

const generatedPassword = () => crypto.randomBytes(18).toString('base64url');
const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || generatedPassword();
const ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD || generatedPassword();
const ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL || 'admin@example.com';
if (DEMO_PASSWORD.length < 12 || ADMIN_PASSWORD.length < 12) {
  throw new Error('Demo passwords must contain at least 12 characters.');
}

function slug(name) {
  return name.replace(/\(.*?\)/g, '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '');
}

const PLACEHOLDER_INSTITUTIONS = [
  { id: 'PID-0001', name: 'ABC Engineering College (Placeholder)', aicte_id: 'PID-0001', type: 'Engineering & Technology', state: 'Telangana', district: 'Hyderabad' },
  { id: 'PID-0002', name: 'Apex Institute of Technology (Placeholder)', aicte_id: 'PID-0002', type: 'Engineering & Technology', state: 'Maharashtra', district: 'Pune' },
  { id: 'PID-0003', name: 'Sunrise College of Pharmacy (Placeholder)', aicte_id: 'PID-0003', type: 'Pharmacy', state: 'Karnataka', district: 'Bengaluru' },
  { id: 'PID-0004', name: 'National Institute of Management (Placeholder)', aicte_id: 'PID-0004', type: 'Management (MBA / PGDM)', state: 'Delhi', district: 'New Delhi' },
];

function main() {
  if (RESET) {
    db.exec(`
      DELETE FROM case_attachments; DELETE FROM messages; DELETE FROM case_participants;
      DELETE FROM case_complaints; DELETE FROM actions; DELETE FROM cases;
      DELETE FROM alerts; DELETE FROM department_requests; DELETE FROM complaint_attachments;
      DELETE FROM complaint_routes; DELETE FROM complaints; DELETE FROM institutions;
      DELETE FROM audit_logs; DELETE FROM users;
    `);
    console.log('Reset: all users, complaints, alerts, cases and institutions removed.');
  }

  // --- Bureaus & departments -------------------------------------------------
  // NOTE: "INSERT OR REPLACE" is deliberately avoided here. REPLACE deletes the
  // existing row first, which cascades to departments and then trips the
  // foreign key on users. These upserts keep the script safe to re-run.
  const upB = db.prepare(`
    INSERT INTO bureaus (id, name, is_placeholder) VALUES (?, ?, 1)
    ON CONFLICT(id) DO UPDATE SET name = excluded.name, is_placeholder = 1
  `);
  const upD = db.prepare(`
    INSERT INTO departments (id, bureau_id, name, is_placeholder) VALUES (?, ?, ?, 1)
    ON CONFLICT(id) DO UPDATE SET bureau_id = excluded.bureau_id, name = excluded.name, is_placeholder = 1
  `);
  for (const b of BUREAUS) upB.run(b.id, b.name);
  for (const d of DEPARTMENTS) upD.run(d.id, d.bureauId, d.name);
  console.log(`Bureaus: ${BUREAUS.length}, departments: ${DEPARTMENTS.length} (all marked as PLACEHOLDERS).`);

  // --- Placeholder institutions ---------------------------------------------
  const upI = db.prepare(`
    INSERT INTO institutions (id, name, aicte_id, type, state, district, is_placeholder)
    VALUES (@id, @name, @aicte_id, @type, @state, @district, 1)
    ON CONFLICT(id) DO UPDATE SET name = excluded.name, aicte_id = excluded.aicte_id, type = excluded.type,
      state = excluded.state, district = excluded.district, is_placeholder = 1
  `);
  for (const i of PLACEHOLDER_INSTITUTIONS) upI.run(i);
  console.log(`Placeholder institutions: ${PLACEHOLDER_INSTITUTIONS.length}.`);

  // --- Demo accounts ---------------------------------------------------------
  const insertUser = db.prepare(`
    INSERT INTO users (id, name, email, role, bureau_id, department_id, password_hash, status, is_demo)
    VALUES (@id, @name, @email, @role, @bureau_id, @department_id, @password_hash, 'ACTIVE', 1)
    ON CONFLICT(email) DO UPDATE SET name = excluded.name, role = excluded.role,
      bureau_id = excluded.bureau_id, department_id = excluded.department_id,
      password_hash = excluded.password_hash, status = 'ACTIVE',
      failed_attempts = 0, locked_until = NULL, updated_at = datetime('now'), is_demo = 1
  `);

  const demoAccounts = [];

  // Admin
  demoAccounts.push({
    id: newId('usr'), name: 'DEMO Admin', email: ADMIN_EMAIL, role: 'ADMIN',
    bureau_id: null, department_id: null, password_hash: bcrypt.hashSync(ADMIN_PASSWORD, 10),
    password: ADMIN_PASSWORD, label: 'ADMIN (all bureaus, accounts + audit)',
  });

  // Executive officer (bureau-level oversight, aggregate only, NO chat)
  demoAccounts.push({
    id: newId('usr'), name: 'DEMO Executive Officer', email: 'executive@example.com', role: 'EXECUTIVE_OFFICER',
    bureau_id: null, department_id: null, password_hash: bcrypt.hashSync(DEMO_PASSWORD, 10),
    password: DEMO_PASSWORD, label: 'EXECUTIVE_OFFICER (aggregate stats, no chat)',
  });

  // One bureau officer per department. Uses the department's `officerEmail`
  // when one is configured, otherwise a generated placeholder address.
  for (const d of DEPARTMENTS) {
    const email = d.officerEmail || `officer.${slug(d.name)}@example.com`;
    const name = d.officerEmail ? d.officerEmail.split('@')[0] : `DEMO Officer - ${d.name}`;
    demoAccounts.push({
      id: newId('usr'), name, email, role: 'BUREAU_OFFICER',
      bureau_id: d.bureauId, department_id: d.id,
      password_hash: bcrypt.hashSync(DEMO_PASSWORD, 10),
      password: DEMO_PASSWORD, label: `BUREAU_OFFICER (${d.bureauId} / ${d.id})`,
    });
  }

  for (const a of demoAccounts) insertUser.run(a);

  // --- Report ----------------------------------------------------------------
  console.log('\nDEMO ACCOUNTS (development only - change these before any real use)');
  console.log('='.repeat(72));
  for (const a of demoAccounts) {
    console.log(`${a.role.padEnd(18)} ${a.email.padEnd(48)} ${config.env === "production" ? "[hidden]" : a.password}`);
  }
  console.log('='.repeat(72));
  console.log('Login: /login.html  (bureau+department for officers, "Executive login" for executive/admin)');
  console.log(`Database: ${config.databaseFile}`);
  console.log('No complaints, alerts or cases were seeded.\n');
  console.log('Save these passwords privately. Re-running the seed replaces demo passwords.');
}

main();

