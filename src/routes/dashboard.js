'use strict';

const express = require('express');
const { db, stockStatus, getSetting } = require('../db');
const { requireLogin, requirePerm } = require('../auth');
const { materialForecast, WINDOW_DAYS } = require('../forecast');

const router = express.Router();

router.get('/', requireLogin, requirePerm('view_materials'), (req, res) => {
  const margin = getSetting('low_stock_margin_pct');
  const materials = db
    .prepare(
      `SELECT m.*, u.abbreviation AS unit FROM materials m JOIN units u ON u.id = m.unit_id
       ORDER BY m.item_name COLLATE NOCASE`
    )
    .all()
    .map((m) => ({ ...m, status: stockStatus(m.qty, m.min_qty, margin) }));

  const rolls = db.prepare('SELECT * FROM rolls ORDER BY item_name COLLATE NOCASE').all();
  const lowRolls = rolls.filter((r) => r.full_length_m > 0 && r.length_m <= r.full_length_m * 0.1);

  const attention = materials
    .filter((m) => m.status !== 'ok')
    .sort((a, b) => ['out', 'below', 'low'].indexOf(a.status) - ['out', 'below', 'low'].indexOf(b.status));

  const forecast = materialForecast()
    .filter((f) => f.daysToMin !== null)
    .sort((a, b) => a.daysToMin - b.daysToMin)
    .slice(0, 8);

  const recent = req.user.permissions.has('view_activity')
    ? db.prepare('SELECT * FROM transactions ORDER BY id DESC LIMIT 8').all()
    : [];

  res.render('dashboard', {
    title: 'Dashboard',
    kpi: {
      materials: materials.length,
      rolls: rolls.length,
      below: materials.filter((m) => m.status === 'below' || m.status === 'out').length,
      low: materials.filter((m) => m.status === 'low').length,
      metres: rolls.reduce((s, r) => s + r.length_m, 0),
    },
    attention,
    lowRolls,
    forecast,
    recent,
    windowDays: WINDOW_DAYS,
    margin,
  });
});

module.exports = router;
