'use strict';

const config = require('./config');
const db = require('./db');
const { execFileSync } = require('child_process');
const path = require('path');

if (config.env !== 'production' ||
    process.env.HOSTED_DEMO !== 'true') {
  throw new Error('Hosted demo mode required.');
}

for (const key of ['SEED_ADMIN_PASSWORD', 'SEED_DEMO_PASSWORD']) {
  if ((process.env[key] || '').length < 12) {
    throw new Error(key + ' must contain at least 12 characters.');
  }
}

function run(file) {
  execFileSync(process.execPath, [path.join(__dirname, file)], {
    stdio: 'inherit'
  });
}

if (db.prepare('SELECT COUNT(*) n FROM users').get().n === 0) {
  run('seed.js');
}

if (db.prepare('SELECT COUNT(*) n FROM complaints').get().n === 0) {
  run('seed-demo.js');
}

require('./index');
