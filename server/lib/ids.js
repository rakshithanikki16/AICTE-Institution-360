'use strict';

const crypto = require('crypto');
const db = require('../db');

/** Cryptographically-random URL-safe id with a human prefix. */
function newId(prefix) {
  return `${prefix}_${crypto.randomBytes(9).toString('hex')}`;
}

/** Public complaint reference, e.g. C360-20261027-8F3A2B (unique, checked). */
function newReference() {
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  for (let i = 0; i < 25; i += 1) {
    const rand = crypto.randomBytes(4).toString('hex').slice(0, 6).toUpperCase();
    const ref = `C360-${stamp}-${rand}`;
    const hit = db.prepare('SELECT 1 FROM complaints WHERE id = ?').get(ref);
    if (!hit) return ref;
  }
  throw new Error('Could not allocate a unique complaint reference.');
}

module.exports = { newId, newReference };
