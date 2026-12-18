const express = require('express');
const router = express.Router();

const { requireAuth } = require('../middleware/auth');
const { checkTimeEntryAccess } = require('../middleware/timeEntryAccess');
const { uploadAttachments } = require('../storage/timeEntryAttachments.storage');
const timeEntriesService = require('../services/timeEntries.service');

router.get('/', requireAuth, async (req, res) => {
  try {
    const rows = await timeEntriesService.listTimeEntries(req);
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

router.post('/', requireAuth, async (req, res) => {
  try {
    const id = await timeEntriesService.createTimeEntry(req.user.id, req.body);
    res.status(201).json({ id });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

router.put('/:id', requireAuth, async (req, res) => {
  try {
    const result = await timeEntriesService.updateTimeEntry(req, req.params.id, req.body);
    if (result.notFound) {
      return res.status(404).json({ error: 'Evento no encontrado o no autorizado' });
    }
    res.json({ message: 'OK' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

router.post(
  '/:id/attachments',
  requireAuth,
  checkTimeEntryAccess,
  uploadAttachments,
  async (req, res) => {
    const files = req.files || [];
    if (files.length === 0) {
      return res.status(400).json({ error: 'No se ha enviado ningún archivo' });
    }

    try {
      const attachments = await timeEntriesService.saveUploadedAttachments(
        req.params.id,
        req.user.id,
        files
      );
      res.status(201).json({ attachments });
    } catch (err) {
      console.error(err);
      res.status(500).json({ error: err.message });
    }
  }
);

router.get('/:entryId/attachments/:attachmentId', requireAuth, async (req, res) => {
  try {
    const result = await timeEntriesService.resolveAttachmentDownload(
      req,
      req.params.entryId,
      req.params.attachmentId
    );
    if (result.status !== 200) {
      return res.status(result.status).json({ error: result.error });
    }

    res.setHeader('Content-Type', result.attachment.mime_type);
    res.download(result.filePath, result.attachment.original_name);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:entryId/attachments/:attachmentId', requireAuth, async (req, res) => {
  try {
    const deleted = await timeEntriesService.deleteAttachment(
      req,
      req.params.entryId,
      req.params.attachmentId
    );
    if (!deleted) {
      return res.status(404).json({ error: 'Archivo no encontrado o no autorizado' });
    }
    res.json({ message: 'OK' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

router.delete('/:id', requireAuth, async (req, res) => {
  try {
    const deleted = await timeEntriesService.deleteTimeEntry(req, req.params.id);
    if (!deleted) {
      return res.status(404).json({ error: 'Evento no encontrado o no autorizado' });
    }
    res.json({ message: 'OK' });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
