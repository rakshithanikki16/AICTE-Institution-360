'use strict';

const db = require('../db');
const { newId } = require('../lib/ids');

const insert = db.prepare(`
  INSERT INTO audit_logs (id, actor_id, actor_label, event, target, details, ip)
  VALUES (@id, @actor_id, @actor_label, @event, @target, @details, @ip)
`);

/**
 * Append-only audit trail. Called for every login, failure, logout, routing
 * change, alert transition, case and message event.
 */
function audit({ actor = null, actorLabel = 'System', event, target = null, details = null, ip = null }) {
  insert.run({
    id: newId('aud'),
    actor_id: actor && actor.id ? actor.id : null,
    actor_label: actorLabel || (actor && actor.name) || 'System',
    event,
    target: target || null,
    details: details ? (typeof details === 'string' ? details : JSON.stringify(details)) : null,
    ip: ip || null,
  });
}

function listAudit({ limit = 200, offset = 0 } = {}) {
  return db
    .prepare('SELECT * FROM audit_logs ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?')
    .all(limit, offset);
}

module.exports = { audit, listAudit };
