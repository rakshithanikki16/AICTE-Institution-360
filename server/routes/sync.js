'use strict';

const express = require('express');
const { requireAuth, requireRole } = require('../middleware/auth');
const { sourceStatus, runSync } = require('../services/sync');

const router = express.Router();
router.use('/sync', requireAuth);

router.get('/sync/status', (_req, res) => {
  res.json(sourceStatus());
});

/**
 * Real ingestion. Returns 409 with code NOT_CONFIGURED when no credentials are
 * present - the UI must show "Not configured" and never a fake success.
 */
router.post('/sync/run', requireRole('ADMIN'), async (req, res, next) => {
  try {
    const result = await runSync(req.user, req.ip);
    if (!result.ok && result.code === 'NOT_CONFIGURED') return res.status(409).json(result);
    if (!result.ok) return res.status(502).json(result);
    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

module.exports = router;
