'use strict';

const express = require('express');
const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use('/colleagues', requireAuth, requireRole('BUREAU_OFFICER'));

/** Active officers in the caller's own bureau (for adding a colleague to a case). */
router.get('/colleagues', (req, res) => {
  const rows = db.prepare(`
    SELECT u.id, u.name, u.department_id, d.name AS department_name
    FROM users u
    LEFT JOIN departments d ON d.id = u.department_id
    WHERE u.bureau_id = ? AND u.role = 'BUREAU_OFFICER' AND u.status = 'ACTIVE'
    ORDER BY d.name, u.name
  `).all(req.user.bureau_id);
  res.json({ colleagues: rows });
});

module.exports = router;
