'use strict';

const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const config = require('../config');

const ALLOWED = new Set(['application/pdf', 'image/jpeg', 'image/png']);
const ALLOWED_EXT = new Set(['.pdf', '.jpg', '.jpeg', '.png']);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, config.uploadDir),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const safeExt = ALLOWED_EXT.has(ext) ? ext : '.bin';
    cb(null, `${Date.now()}-${crypto.randomBytes(8).toString('hex')}${safeExt}`);
  },
});

function fileFilter(_req, file, cb) {
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (!ALLOWED.has(file.mimetype) || !ALLOWED_EXT.has(ext)) {
    return cb(new multer.MulterError('LIMIT_UNEXPECTED_FILE', 'Only PDF, JPG and PNG files are allowed.'));
  }
  return cb(null, true);
}

const base = {
  storage,
  fileFilter,
  limits: { fileSize: config.maxUploadBytes, files: config.maxUploadFiles },
};

const complaintUpload = multer(base).array('files', config.maxUploadFiles);
const caseUpload = multer({ ...base, limits: { fileSize: config.maxUploadBytes, files: 1 } }).single('file');

module.exports = { complaintUpload, caseUpload, ALLOWED, ALLOWED_EXT };
