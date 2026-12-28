'use strict';

const path = require('path');
const http = require('http');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const multer = require('multer');

const config = require('./config');
const db = require('./db');
const { attachUser } = require('./middleware/auth');
const ws = require('./ws');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'", 'https://cdn.tailwindcss.com', 'https://cdn.jsdelivr.net', 'https://unpkg.com'],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
      imgSrc: ["'self'", 'data:', 'blob:'],
      connectSrc: ["'self'", 'ws:', 'wss:'],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
    },
  },
  crossOriginEmbedderPolicy: false,
}));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));
app.use(cookieParser());
app.use(attachUser);

// --- API ---
app.use('/api', require('./routes/auth'));
app.use('/api', require('./routes/public'));
app.use('/api', require('./routes/complaints'));
app.use('/api', require('./routes/alerts'));
app.use('/api', require('./routes/cases'));
app.use('/api', require('./routes/officers'));
app.use('/api', require('./routes/stats'));
app.use('/api', require('./routes/admin'));
app.use('/api', require('./routes/sync'));

app.use('/api', (_req, res) => res.status(404).json({ error: 'Unknown API endpoint.' }));

// --- Static site (landing, complaint form, track, login, dashboard) ---
app.use(express.static(path.join(config.root, 'public'), { extensions: ['html'] }));

// --- Errors ---
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, _next) => {
  if (err instanceof multer.MulterError) {
    const map = {
      LIMIT_FILE_SIZE: `Each file must be at most ${Math.round(config.maxUploadBytes / (1024 * 1024))} MB.`,
      LIMIT_FILE_COUNT: `At most ${config.maxUploadFiles} files are allowed.`,
      LIMIT_UNEXPECTED_FILE: err.field || 'Unsupported file type. Only PDF, JPG and PNG are allowed.',
    };
    return res.status(400).json({ error: map[err.code] || 'Upload rejected.' });
  }
  // eslint-disable-next-line no-console
  console.error('[error]', err);
  return res.status(500).json({ error: 'An unexpected server error occurred.' });
});

const server = http.createServer(app);
ws.attach(server);

if (config.env !== 'test') {
  server.listen(config.port, () => {
    const users = db.prepare('SELECT COUNT(*) n FROM users').get().n;
    // eslint-disable-next-line no-console
    console.log(`AICTE Institution 360 running on http://localhost:${config.port}`);
    if (users === 0) {
      // eslint-disable-next-line no-console
      console.warn('*** No accounts found. Run "npm run seed" before logging in.');
    }
  });
}

module.exports = { app, server };
