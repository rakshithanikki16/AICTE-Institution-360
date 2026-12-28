'use strict';

const rateLimit = require('express-rate-limit');
const config = require('../config');

function jsonLimiter(message) {
  return rateLimit({
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => res.status(429).json({ error: message }),
  });
}

/** Public complaint form: per-IP window. */
const publicFormLimiter = rateLimit({
  windowMs: config.publicFormWindowMinutes * 60 * 1000,
  max: config.publicFormMax,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, res) => res.status(429).json({
    error: `Too many submissions from this address. Try again in ${config.publicFormWindowMinutes} minutes.`,
  }),
});

/** Login: slowed down to reduce credential stuffing. */
const loginLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, res) => res.status(429).json({ error: 'Too many login attempts. Try again shortly.' }),
});

const trackingLimiter = jsonLimiter('Too many tracking lookups. Try again later.');

module.exports = { publicFormLimiter, loginLimiter, trackingLimiter };
