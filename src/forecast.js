'use strict';

const { db, round } = require('./db');

const WINDOW_DAYS = 90;

/**
 * Usage-based reorder forecast for stock materials.
 * Average consumption = everything taken out over the last 90 days (or since the
 * item's first recorded movement, whichever is shorter, minimum 7 days).
 */
function materialForecast() {
  const rows = db
    .prepare(
      `SELECT m.id, m.item_code, m.item_name, m.qty, m.min_qty, u.abbreviation AS unit,
              (SELECT -SUM(t.delta) FROM transactions t
                 WHERE t.entity_type = 'material' AND t.entity_id = m.id AND t.action = 'out'
                   AND t.created_at >= datetime('now', ?)) AS used,
              (SELECT MIN(t.created_at) FROM transactions t
                 WHERE t.entity_type = 'material' AND t.entity_id = m.id) AS first_seen
         FROM materials m JOIN units u ON u.id = m.unit_id
        ORDER BY m.item_name COLLATE NOCASE`
    )
    .all(`-${WINDOW_DAYS} days`);

  const now = Date.now();
  return rows.map((r) => {
    const firstSeen = r.first_seen ? Date.parse(r.first_seen.replace(' ', 'T') + 'Z') : now;
    const spanDays = Math.min(WINDOW_DAYS, Math.max(7, (now - firstSeen) / 86400000));
    const perDay = r.used > 0 ? r.used / spanDays : 0;
    const out = {
      ...r,
      used: r.used || 0,
      perWeek: round(perDay * 7, 2),
      daysToMin: null,
      daysToEmpty: null,
      reorderBy: null,
    };
    if (perDay > 0) {
      out.daysToEmpty = Math.floor(r.qty / perDay);
      out.daysToMin = Math.max(0, Math.floor((r.qty - r.min_qty) / perDay));
      out.reorderBy = new Date(now + out.daysToMin * 86400000).toISOString().slice(0, 10);
      // Suggest enough to cover 30 days of use above the minimum.
      out.suggestedOrder = Math.max(0, Math.ceil(r.min_qty + perDay * 30 - r.qty));
    }
    return out;
  });
}

/** Metres printed per roll material (grouped by item code) over the window. */
function rollUsage() {
  return db
    .prepare(
      `SELECT r.item_code, r.item_name,
              ROUND(COALESCE(-SUM(CASE WHEN t.delta < 0 THEN t.delta END), 0), 2) AS metres_used,
              COUNT(CASE WHEN t.action = 'new_roll' THEN 1 END) AS rolls_replaced
         FROM rolls r
         LEFT JOIN transactions t
           ON t.entity_type = 'roll' AND t.entity_id = r.id AND t.created_at >= datetime('now', ?)
        GROUP BY r.item_code, r.item_name
        ORDER BY metres_used DESC`
    )
    .all(`-${WINDOW_DAYS} days`);
}

module.exports = { materialForecast, rollUsage, WINDOW_DAYS };
