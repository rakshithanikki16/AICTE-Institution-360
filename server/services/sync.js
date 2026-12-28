'use strict';

const config = require('../config');
const db = require('../db');
const { newReference } = require('../lib/ids');
const { routeComplaint } = require('./routing');
const { audit } = require('./audit');
const { reevaluateAlerts } = require('./alerts');
const { newId } = require('../lib/ids');

/**
 * Real ingestion from external PGRC / RB systems.
 *
 * Contract (documented in README): the configured endpoint must return JSON of
 * the shape
 *   { "complaints": [ { "subject": "...", "description": "...", "category": "...",
 *                        "institution": {"name": "...", "aicte_id": "...", "state": "..."},
 *                        "urgency": "Normal", "incident_date": "YYYY-MM-DD" }, ... ] }
 * or a bare array of the same objects. Anything else is reported as an error -
 * the platform never fabricates a success message.
 */

function sourceStatus() {
  const s = config.sync;
  return {
    configured: Boolean(s.pgrc.url && s.pgrc.key) || Boolean(s.rb.url && s.rb.key),
    sources: [
      { id: 'PGRC', configured: Boolean(s.pgrc.url && s.pgrc.key) },
      { id: 'RB', configured: Boolean(s.rb.url && s.rb.key) },
    ],
  };
}

async function fetchSource(name, { url, key }) {
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`${name} responded with HTTP ${res.status}`);
  const body = await res.json();
  const list = Array.isArray(body) ? body : Array.isArray(body.complaints) ? body.complaints : null;
  if (!list) throw new Error(`${name} response did not contain a complaints array.`);
  return { name, records: list };
}

const insertExternal = db.transaction((record) => {
  const institutionName = (record.institution && record.institution.name) || record.institution_name || 'Unknown institution';
  const instId = record.institution && record.institution.aicte_id ? record.institution.aicte_id : null;
  let institution = instId ? db.prepare('SELECT * FROM institutions WHERE lower(aicte_id)=lower(?)').get(instId) : null;
  if (!institution) {
    institution = db.prepare('SELECT * FROM institutions WHERE lower(name)=lower(?)').get(institutionName);
  }
  if (!institution) {
    const id = `INST-EXT-${newId('').slice(1, 9)}`;
    db.prepare('INSERT INTO institutions (id, name, aicte_id, state, is_placeholder) VALUES (?,?,?,?,0)')
      .run(id, institutionName, instId, (record.institution && record.institution.state) || null);
    institution = db.prepare('SELECT * FROM institutions WHERE id=?').get(id);
  }

  const ref = newReference();
  const category = record.category || 'Other';
  const description = record.description || record.subject || 'Imported record';
  db.prepare(`
    INSERT INTO complaints (id, institution_id, institution_name, category, urgency, subject, description,
      incident_date, complainant_type, status)
    VALUES (?,?,?,?,?,?,?,?,'Imported','Received')
  `).run(ref, institution.id, institutionName, category, record.urgency || 'Normal',
    record.subject || category, description, record.incident_date || null);

  for (const r of routeComplaint({ category, description }).routes) {
    db.prepare(`INSERT INTO complaint_routes (id, complaint_id, bureau_id, department_id, reason, confidence, is_primary, origin)
      VALUES (?,?,?,?,?,?,?,?)`).run(newId('rte'), ref, r.bureauId, r.departmentId, r.reason, r.confidence, r.isPrimary ? 1 : 0, r.origin);
  }
  return ref;
});

/** Executes the real sync. Never returns a success payload when nothing ran. */
async function runSync(actor, ip) {
  const status = sourceStatus();
  if (!status.configured) {
    return {
      ok: false,
      code: 'NOT_CONFIGURED',
      message: 'Not configured. Add PGRC_API_URL/PGRC_API_KEY or RB_API_URL/RB_API_KEY to .env to enable ingestion.',
    };
  }

  const targets = [];
  if (config.sync.pgrc.url && config.sync.pgrc.key) targets.push(['PGRC', config.sync.pgrc]);
  if (config.sync.rb.url && config.sync.rb.key) targets.push(['RB', config.sync.rb]);

  const results = [];
  let ingested = 0;
  try {
    for (const [name, creds] of targets) {
      const { records } = await fetchSource(name, creds);
      let count = 0;
      for (const record of records) {
        insertExternal(record);
        count += 1;
      }
      ingested += count;
      results.push({ source: name, received: records.length, ingested: count });
    }
    reevaluateAlerts();
    audit({ actor, actorLabel: actor ? undefined : 'Sync job', event: 'EXTERNAL_SYNC', target: targets.map((t) => t[0]).join('+'),
      details: { ingested, results }, ip });
    return { ok: true, ingested, results };
  } catch (err) {
    audit({ actor, actorLabel: actor ? undefined : 'Sync job', event: 'EXTERNAL_SYNC_FAILED',
      details: { error: String(err.message || err) }, ip });
    return { ok: false, code: 'SYNC_FAILED', message: String(err.message || err) };
  }
}

module.exports = { sourceStatus, runSync };
