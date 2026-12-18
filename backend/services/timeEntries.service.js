const fs = require('fs');
const fsp = fs.promises;
const db = require('../config/db');
const { isCoordinator } = require('../middleware/auth');
const { insertComments } = require('./timeEntryComments.service');
const {
  getAttachmentPath,
  normalizeOriginalName,
  safeDeleteFile,
  removeDirectoryIfEmpty
} = require('../storage/timeEntryAttachments.storage');

async function listTimeEntries(req) {
  let sql = `
    SELECT
      t.*,
      p.name AS patient_name,
      p.id AS patient_id,
      g.title AS title,
      v.full_name AS volunteer_name,
      v.email AS volunteer_email
    FROM time_entries t
    LEFT JOIN volunteers v ON t.volunteer_id = v.id
    LEFT JOIN patient_time_entries pte ON t.id = pte.time_entry_id
    LEFT JOIN patients p ON p.id = pte.patient_id
    LEFT JOIN general_time_entries g ON t.id = g.time_entry_id
  `;
  const params = [];

  if (!isCoordinator(req)) {
    sql += ` WHERE t.volunteer_id = ?`;
    params.push(req.user.id);
  }

  sql += ` ORDER BY t.start_datetime DESC`;

  const [rows] = await db.execute(sql, params);
  if (rows.length === 0) return [];

  const eventIds = rows.map(row => row.id);

  const [commentsRows] = await db.query(
    `
    SELECT
      c.id,
      c.time_entry_id,
      c.comment,
      cv.full_name AS comment_author_name,
      c.created_at,
      c.updated_at
    FROM time_entry_comments c
    LEFT JOIN volunteers cv ON c.volunteer_id = cv.id
    WHERE c.time_entry_id IN (?)
    ORDER BY c.created_at DESC
    `,
    [eventIds]
  );

  const commentsMap = {};
  for (const comment of commentsRows) {
    (commentsMap[comment.time_entry_id] ??= []).push(comment);
  }

  const [attachmentsRows] = await db.query(
    `
    SELECT
      a.id,
      a.time_entry_id,
      a.original_name,
      a.mime_type,
      a.file_size,
      a.created_at,
      av.full_name AS uploaded_by_name
    FROM time_entry_attachments a
    LEFT JOIN volunteers av ON a.uploaded_by = av.id
    WHERE a.time_entry_id IN (?)
    ORDER BY a.created_at DESC
    `,
    [eventIds]
  );

  const attachmentsMap = {};
  for (const attachment of attachmentsRows) {
    (attachmentsMap[attachment.time_entry_id] ??= []).push({
      id: attachment.id,
      original_name: attachment.original_name,
      mime_type: attachment.mime_type,
      file_size: attachment.file_size,
      created_at: attachment.created_at,
      uploaded_by_name: attachment.uploaded_by_name,
      download_url: `/api/time-entries/${attachment.time_entry_id}/attachments/${attachment.id}`
    });
  }

  for (const row of rows) {
    row.comments = commentsMap[row.id] || [];
    row.attachments = attachmentsMap[row.id] || [];
  }

  return rows;
}

async function createTimeEntry(userId, body) {
  const { start_datetime, end_datetime, patient_id, title } = body;
  const connection = await db.getConnection();

  try {
    await connection.beginTransaction();

    const [result] = await connection.execute(
      `
      INSERT INTO time_entries (volunteer_id, start_datetime, end_datetime)
      VALUES (?, ?, ?)
      `,
      [userId, start_datetime, end_datetime]
    );

    const timeEntryId = result.insertId;
    await insertComments(connection, timeEntryId, userId, body);

    if (patient_id) {
      await connection.execute(
        `INSERT INTO patient_time_entries (time_entry_id, patient_id) VALUES (?, ?)`,
        [timeEntryId, patient_id]
      );
    } else if (title) {
      await connection.execute(
        `INSERT INTO general_time_entries (time_entry_id, title) VALUES (?, ?)`,
        [timeEntryId, title]
      );
    }

    await connection.commit();
    return timeEntryId;
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }
}

async function updateTimeEntry(req, entryId, body) {
  const { start_datetime, end_datetime, patient_id, title } = body;
  const connection = await db.getConnection();

  try {
    await connection.beginTransaction();

    let checkSql = `SELECT * FROM time_entries WHERE id = ?`;
    const checkParams = [entryId];

    if (!isCoordinator(req)) {
      checkSql += ` AND volunteer_id = ?`;
      checkParams.push(req.user.id);
    }

    const [existingRows] = await connection.execute(checkSql, checkParams);
    if (existingRows.length === 0) {
      await connection.rollback();
      return { notFound: true };
    }

    await connection.execute(
      `UPDATE time_entries SET start_datetime = ?, end_datetime = ? WHERE id = ?`,
      [start_datetime, end_datetime, entryId]
    );

    await insertComments(connection, entryId, req.user.id, body);

    const [oldPatientRows] = await connection.execute(
      `SELECT patient_id FROM patient_time_entries WHERE time_entry_id = ?`,
      [entryId]
    );

    const resolvedPatientId =
      patient_id || (oldPatientRows.length > 0 ? oldPatientRows[0].patient_id : null);

    await connection.execute(`DELETE FROM patient_time_entries WHERE time_entry_id = ?`, [entryId]);
    await connection.execute(`DELETE FROM general_time_entries WHERE time_entry_id = ?`, [entryId]);

    if (resolvedPatientId) {
      await connection.execute(
        `INSERT INTO patient_time_entries (time_entry_id, patient_id) VALUES (?, ?)`,
        [entryId, resolvedPatientId]
      );
    } else if (title) {
      await connection.execute(
        `INSERT INTO general_time_entries (time_entry_id, title) VALUES (?, ?)`,
        [entryId, title]
      );
    }

    await connection.commit();
    return { notFound: false };
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }
}

async function saveUploadedAttachments(entryId, userId, files) {
  const connection = await db.getConnection();

  try {
    await connection.beginTransaction();
    const attachments = [];

    for (const file of files) {
      const originalName = normalizeOriginalName(file.originalname);
      const [result] = await connection.execute(
        `
        INSERT INTO time_entry_attachments (
          time_entry_id, uploaded_by, original_name, stored_name, mime_type, file_size
        )
        VALUES (?, ?, ?, ?, ?, ?)
        `,
        [entryId, userId, originalName, file.filename, file.mimetype, file.size]
      );

      attachments.push({
        id: result.insertId,
        original_name: originalName,
        mime_type: file.mimetype,
        file_size: file.size,
        download_url: `/api/time-entries/${entryId}/attachments/${result.insertId}`
      });
    }

    await connection.commit();
    return attachments;
  } catch (err) {
    await connection.rollback();
    for (const file of files) {
      await safeDeleteFile(file.path);
    }
    await removeDirectoryIfEmpty(entryId);
    throw err;
  } finally {
    connection.release();
  }
}

async function resolveAttachmentDownload(req, entryId, attachmentId) {
  let sql = `
    SELECT a.id, a.time_entry_id, a.original_name, a.stored_name, a.mime_type, a.file_size, t.volunteer_id
    FROM time_entry_attachments a
    INNER JOIN time_entries t ON t.id = a.time_entry_id
    WHERE a.id = ? AND a.time_entry_id = ?
  `;
  const params = [attachmentId, entryId];

  if (!isCoordinator(req)) {
    sql += ` AND t.volunteer_id = ?`;
    params.push(req.user.id);
  }

  const [rows] = await db.execute(sql, params);
  if (rows.length === 0) {
    return { status: 404, error: 'Archivo no encontrado o no autorizado' };
  }

  const attachment = rows[0];
  const filePath = getAttachmentPath(attachment.time_entry_id, attachment.stored_name);

  try {
    await fsp.access(filePath, fs.constants.R_OK);
  } catch {
    console.error('Attachment exists in DB but not filesystem:', filePath);
    return { status: 404, error: 'El archivo físico no existe' };
  }

  return { status: 200, attachment, filePath };
}

async function deleteAttachment(req, entryId, attachmentId) {
  const connection = await db.getConnection();

  try {
    let sql = `
      SELECT a.id, a.time_entry_id, a.stored_name, t.volunteer_id
      FROM time_entry_attachments a
      INNER JOIN time_entries t ON t.id = a.time_entry_id
      WHERE a.id = ? AND a.time_entry_id = ?
    `;
    const params = [attachmentId, entryId];

    if (!isCoordinator(req)) {
      sql += ` AND t.volunteer_id = ?`;
      params.push(req.user.id);
    }

    const [rows] = await connection.execute(sql, params);
    if (rows.length === 0) {
      return false;
    }

    const attachment = rows[0];
    await connection.execute(`DELETE FROM time_entry_attachments WHERE id = ?`, [attachmentId]);
    await safeDeleteFile(getAttachmentPath(attachment.time_entry_id, attachment.stored_name));
    await removeDirectoryIfEmpty(attachment.time_entry_id);
    return true;
  } finally {
    connection.release();
  }
}

async function deleteTimeEntry(req, entryId) {
  const connection = await db.getConnection();

  try {
    await connection.beginTransaction();

    let checkSql = `SELECT id FROM time_entries WHERE id = ?`;
    const checkParams = [entryId];

    if (!isCoordinator(req)) {
      checkSql += ` AND volunteer_id = ?`;
      checkParams.push(req.user.id);
    }

    const [entryRows] = await connection.execute(checkSql, checkParams);
    if (entryRows.length === 0) {
      await connection.rollback();
      return false;
    }

    const [attachments] = await connection.execute(
      `SELECT stored_name FROM time_entry_attachments WHERE time_entry_id = ?`,
      [entryId]
    );

    await connection.execute(`DELETE FROM time_entries WHERE id = ?`, [entryId]);
    await connection.commit();

    for (const attachment of attachments) {
      await safeDeleteFile(getAttachmentPath(entryId, attachment.stored_name));
    }
    await removeDirectoryIfEmpty(entryId);
    return true;
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }
}

module.exports = {
  listTimeEntries,
  createTimeEntry,
  updateTimeEntry,
  saveUploadedAttachments,
  resolveAttachmentDownload,
  deleteAttachment,
  deleteTimeEntry
};
