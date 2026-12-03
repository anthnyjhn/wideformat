'use strict';

/*
 * CSV exports for the DYMO LabelWriter 550 (DYMO Connect → Import data).
 * The "QR code" column holds the URL the QR code must point to; in the DYMO
 * label layout bind a QR Code object to that column.
 */

const express = require('express');
const { db, getSettings } = require('../db');
const { requireLogin, requirePerm } = require('../auth');
const { toCsv, baseUrl } = require('../util');

const router = express.Router();

function selectedIds(req) {
  const raw = [].concat(req.query.ids || []).join(',');
  const ids = raw.split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);
  return ids.length ? ids : null;
}

function sendCsv(res, filename, csv) {
  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Cache-Control': 'no-store',
  });
  res.send(csv);
}

const stamp = () => new Date().toISOString().slice(0, 10);

router.get('/export', requireLogin, requirePerm('export_csv'), (req, res) => {
  res.render('exports', {
    title: 'Sticker exports',
    materials: db.prepare('SELECT id, item_code, item_name, min_qty FROM materials ORDER BY item_name COLLATE NOCASE').all(),
    rolls: db.prepare('SELECT id, stock_id, item_code, item_name FROM rolls ORDER BY item_name COLLATE NOCASE').all(),
  });
});

router.get('/export/shelf-stickers.csv', requireLogin, requirePerm('export_csv'), (req, res) => {
  const base = baseUrl(getSettings());
  const ids = selectedIds(req);
  let rows = db
    .prepare(
      `SELECT m.id, m.item_code, m.item_name, m.min_qty, u.abbreviation AS unit
       FROM materials m JOIN units u ON u.id = m.unit_id ORDER BY m.item_name COLLATE NOCASE`
    )
    .all();
  if (ids) rows = rows.filter((r) => ids.includes(r.id));
  const csv = toCsv(
    ['item code', 'item name', 'min qty', 'QR code'],
    rows.map((r) => [r.item_code, r.item_name, `${r.min_qty} ${r.unit}`, `${base}/s/${r.id}`])
  );
  sendCsv(res, `shelf-stickers-${stamp()}.csv`, csv);
});

router.get('/export/roll-tags.csv', requireLogin, requirePerm('export_csv'), (req, res) => {
  const base = baseUrl(getSettings());
  const ids = selectedIds(req);
  let rows = db.prepare('SELECT id, stock_id, item_code, item_name FROM rolls ORDER BY item_name COLLATE NOCASE').all();
  if (ids) rows = rows.filter((r) => ids.includes(r.id));
  const csv = toCsv(
    ['item code', 'item name', 'QR code'],
    rows.map((r) => [r.item_code, r.item_name, `${base}/r/${encodeURIComponent(r.stock_id)}`])
  );
  sendCsv(res, `roll-tags-${stamp()}.csv`, csv);
});

module.exports = router;
