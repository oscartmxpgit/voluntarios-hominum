function extractCommentTexts(bodyData) {
  const rawComments = bodyData.comments ?? bodyData.comment;

  if (Array.isArray(rawComments)) {
    return rawComments
      .map(c => (typeof c === 'string' ? c : c && typeof c.comment === 'string' ? c.comment : ''))
      .map(c => c.trim())
      .filter(Boolean);
  }

  if (typeof rawComments === 'string' && rawComments.trim() !== '') {
    return [rawComments.trim()];
  }

  if (rawComments && typeof rawComments === 'object' && typeof rawComments.comment === 'string') {
    const trimmed = rawComments.comment.trim();
    return trimmed ? [trimmed] : [];
  }

  return [];
}

async function insertComments(connection, timeEntryId, volunteerId, bodyData) {
  const texts = extractCommentTexts(bodyData);

  for (const text of texts) {
    await connection.execute(
      `
      INSERT INTO time_entry_comments (
        time_entry_id,
        volunteer_id,
        comment
      )
      VALUES (?, ?, ?)
      `,
      [timeEntryId, volunteerId, text]
    );
  }
}

module.exports = { insertComments };
