const path = require('path');
const fs = require('fs');
const fsp = fs.promises;
const crypto = require('crypto');
const multer = require('multer');

const ATTACHMENTS_ROOT = path.resolve(
  process.env.TIME_ENTRY_UPLOAD_DIR ||
  path.join(__dirname, '../storage/time-entry-attachments')
);

fs.mkdirSync(ATTACHMENTS_ROOT, { recursive: true });

const ALLOWED_MIME_TYPES = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'application/pdf': '.pdf'
};

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB
const MAX_FILES_PER_UPLOAD = 10;

function getTimeEntryDirectory(timeEntryId) {
  return path.join(ATTACHMENTS_ROOT, String(timeEntryId));
}

function getAttachmentPath(timeEntryId, storedName) {
  return path.join(getTimeEntryDirectory(timeEntryId), storedName);
}

function normalizeOriginalName(originalName) {
  if (!originalName) {
    return 'archivo';
  }

  let name = originalName.replace(/\\/g, '/');
  name = path.posix.basename(name);
  name = name.replace(/[\x00-\x1F\x7F]/g, '').trim();

  if (!name) {
    name = 'archivo';
  }

  return name.length > 240 ? name.substring(0, 240) : name;
}

async function safeDeleteFile(filePath) {
  try {
    await fsp.unlink(filePath);
  } catch (err) {
    if (err.code !== 'ENOENT') {
      console.error('Could not delete attachment:', filePath, err);
    }
  }
}

async function removeDirectoryIfEmpty(timeEntryId) {
  const directory = getTimeEntryDirectory(timeEntryId);

  try {
    const files = await fsp.readdir(directory);
    if (files.length === 0) {
      await fsp.rmdir(directory);
    }
  } catch (err) {
    if (err.code !== 'ENOENT') {
      console.error('Could not remove attachment directory:', directory, err);
    }
  }
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const directory = getTimeEntryDirectory(req.params.id);
    fs.mkdir(directory, { recursive: true }, err => {
      if (err) return cb(err);
      cb(null, directory);
    });
  },
  filename: (req, file, cb) => {
    const extension = ALLOWED_MIME_TYPES[file.mimetype];
    if (!extension) {
      return cb(new Error('Tipo de archivo no permitido'));
    }
    cb(null, `${crypto.randomUUID()}${extension}`);
  }
});

const multerUpload = multer({
  storage,
  limits: {
    fileSize: MAX_FILE_SIZE,
    files: MAX_FILES_PER_UPLOAD
  },
  fileFilter: (req, file, cb) => {
    if (!ALLOWED_MIME_TYPES[file.mimetype]) {
      return cb(new Error(`Tipo de archivo no permitido: ${file.mimetype}`));
    }
    cb(null, true);
  }
});

function uploadAttachments(req, res, next) {
  multerUpload.array('attachments', MAX_FILES_PER_UPLOAD)(req, res, async err => {
    if (!err) {
      return next();
    }

    for (const file of req.files || []) {
      await safeDeleteFile(file.path);
    }
    await removeDirectoryIfEmpty(req.params.id);

    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({
          error: `Cada archivo puede tener como máximo ${MAX_FILE_SIZE / 1024 / 1024} MB`
        });
      }
      if (err.code === 'LIMIT_FILE_COUNT') {
        return res.status(400).json({
          error: `Solo se permiten ${MAX_FILES_PER_UPLOAD} archivos por subida`
        });
      }
      return res.status(400).json({ error: err.message });
    }

    return res.status(400).json({ error: err.message });
  });
}

module.exports = {
  getAttachmentPath,
  normalizeOriginalName,
  safeDeleteFile,
  removeDirectoryIfEmpty,
  uploadAttachments
};
