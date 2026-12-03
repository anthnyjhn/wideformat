'use strict';

const express = require('express');
const { db } = require('../db');
const { requireLogin, requirePerm } = require('../auth');
const { materialForecast, rollUsage, WINDOW_DAYS } = require('../forecast');
const { str, toCsv, fmtDate } = require('../util');

const router = express.Router();
const PAGE_SIZE = 50;

function query(req) {
  const type = ['material', 'roll'].includes(req.query.type) ? req.query.type : '';
  const source = ['web', 'scan'].includes(req.query.source) ? req.query.source : '';
  const q = str(req.query.q, 100);
  const from = /^\d{4}-\d{2}-\d{2}$/.test(req.query.from || '') ? req.query.from : '';
  const to = /^\d{4}-\d{2}-\d{2}$/.test(req.query.to || '') ? req.query.to : '';
  const where = [];
  const params = [];
  if (type) { where.push('entity_type = ?'); params.push(type); }
  if (source) { where.push('source = ?'); params.push(source); }
  if (q) { where.push('(entity_label LIKE ? OR user_name LIKE ? OR note LIKE ?)'); params.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  if (from) { where.push('created_at >= ?'); params.push(`${from} 00:00:00`); }
  if (to) { where.push('created_at <= ?'); params.push(`${to} 23:59:59`); }
  return { filters: { type, source, q, from, to }, sql: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}

router.get('/activity', requireLogin, requirePerm('view_activity'), (req, res) => {
  const { filters, sql, params } = query(req);
  const page = Math.max(1, Number(req.query.page) || 1);
  const total = db.prepare(`SELECT COUNT(*) c FROM transactions ${sql}`).get(...params).c;
  const rows = db
    .prepare(`SELECT * FROM transactions ${sql} ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(...params, PAGE_SIZE, (page - 1) * PAGE_SIZE);
  const qs = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
  res.render('activity', { title: 'Activity log', rows, filters, page, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)), total, qs });
});

router.get('/activity.csv', requireLogin, requirePerm('view_activity'), (req, res) => {
  const { sql, params } = query(req);
  const rows = db.prepare(`SELECT * FROM transactions ${sql} ORDER BY id DESC LIMIT 50000`).all(...params);
  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="activity-${new Date().toISOString().slice(0, 10)}.csv"`,
  });
  res.send(
    toCsv(
      ['date', 'user', 'type', 'item', 'action', 'before', 'after', 'change', 'source', 'note'],
      rows.map((r) => [fmtDate(r.created_at), r.user_name, r.entity_type, r.entity_label, r.action, r.qty_before, r.qty_after, r.delta, r.source, r.note])
    )
  );
});

router.get('/reorder', requireLogin, requirePerm('view_activity'), (req, res) => {
  res.render('reorder', { title: 'Reorder planning', forecast: materialForecast(), rollUsage: rollUsage(), windowDays: WINDOW_DAYS });
});

module.exports = router;
