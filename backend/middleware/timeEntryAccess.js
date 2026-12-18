const db = require('../config/db');
const { isCoordinator } = require('./auth');

async function checkTimeEntryAccess(req, res, next) {
  try {
    const entryId = req.params.id || req.params.entryId;

    let sql = `
      SELECT id, volunteer_id
      FROM time_entries
      WHERE id = ?
    `;
    const params = [entryId];

    if (!isCoordinator(req)) {
      sql += ` AND volunteer_id = ?`;
      params.push(req.user.id);
    }

    const [rows] = await db.execute(sql, params);

    if (rows.length === 0) {
      return res.status(404).json({
        error: 'Evento no encontrado o no autorizado'
      });
    }

    req.timeEntry = rows[0];
    next();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message });
  }
}

module.exports = { checkTimeEntryAccess };
