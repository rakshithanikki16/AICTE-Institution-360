'use strict';

/**
 * Small zod -> express adapter. Keeps validation close to the routes and
 * guarantees every handler receives parsed, typed input.
 */
function validateBody(schema) {
  return (req, res, next) => {
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
      return res.status(400).json({ error: 'Validation failed.', issues });
    }
    req.body = parsed.data;
    return next();
  };
}

module.exports = { validateBody };
