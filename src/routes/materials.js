'use strict';

const express = require('express');
const QRCode = require('qrcode');
const { db, tx, logTransaction, stockStatus, rollStatus, formatStockId, getSetting, getSettings, round } = require('../db');
const { requireLogin, requirePerm } = require('../auth');
const { num, str, baseUrl } = require('../util');

const router = express.Router();
router.use(['/materials', '/rolls', '/stock'], requireLogin);

const units = () => db.prepare('SELECT * FROM units ORDER BY name COLLATE NOCASE').all();
const STATUS_ORDER = ['out', 'below', 'low', 'ok'];

/* ======================= Materials overview ======================= */

router.get('/materials', requirePerm('view_materials'), (req, res) => {
  const q = str(req.query.q, 100);
  const filter = ['low', 'below'].includes(req.query.filter) ? req.query.filter : '';
  const like = `%${q}%`;
  const margin = getSetting('low_stock_margin_pct');
  const rollLimit = Number(getSetting('roll_low_length_m'));

  const rolls = db
    .prepare(
      `SELECT * FROM rolls WHERE (? = '' OR stock_id LIKE ? OR item_code LIKE ? OR item_name LIKE ?)
       ORDER BY item_name COLLATE NOCASE, stock_id`
    )
    .all(q, like, like, like)
    .map((r) => ({ ...r, status: rollStatus(r.length_m, rollLimit) }));

  let materials = db
    .prepare(
      `SELECT m.*, u.abbreviation AS unit, u.name AS unit_name FROM materials m JOIN units u ON u.id = m.unit_id
       WHERE (? = '' OR m.item_code LIKE ? OR m.item_name LIKE ? OR m.location LIKE ?)
       ORDER BY m.item_name COLLATE NOCASE`
    )
    .all(q, like, like, like)
    .map((m) => ({ ...m, status: stockStatus(m.qty, m.min_qty, margin) }));

  if (filter === 'below') materials = materials.filter((m) => m.status === 'below' || m.status === 'out');
  if (filter === 'low') materials = materials.filter((m) => m.status !== 'ok');
  if (req.query.sort === 'status') {
    materials.sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status));
  }

  res.render('materials', { title: 'Materials', rollLimit, rolls, materials, q, filter, sort: req.query.sort || '' });
});

/* ======================= Active rolls ======================= */

function readRoll(body) {
  const data = {
    item_code: str(body.item_code, 60),
    item_name: str(body.item_name, 120),
    length_m: round(num(body.length_m), 2),
    full_length_m: round(num(body.full_length_m), 2),
    notes: str(body.notes, 500),
  };
  if (!Number.isFinite(data.full_length_m)) data.full_length_m = data.length_m;
  const errors = [];
  if (!data.item_code) errors.push('Item code is required.');
  if (!data.item_name) errors.push('Item name is required.');
  if (!Number.isFinite(data.length_m) || data.length_m < 0) errors.push('Length must be a number of metres (0 or more).');
  if (!Number.isFinite(data.full_length_m) || data.full_length_m < 0) errors.push('New roll length must be a number of metres.');
  return { data, errors };
}

router.get('/rolls/new', requirePerm('manage_rolls'), (req, res) => {
  res.render('roll-form', { title: 'Add active roll', roll: { item_code: '', item_name: '', length_m: '', full_length_m: '', notes: '' }, errors: [] });
});

router.post('/rolls', requirePerm('manage_rolls'), (req, res) => {
  const { data, errors } = readRoll(req.body);
  if (errors.length) return res.status(400).render('roll-form', { title: 'Add active roll', roll: data, errors });
  const stockId = tx(() => {
    const { lastInsertRowid } = db
      .prepare('INSERT INTO rolls (item_code, item_name, length_m, full_length_m, notes) VALUES (?, ?, ?, ?, ?)')
      .run(data.item_code, data.item_name, data.length_m, data.full_length_m, data.notes);
    const sid = formatStockId(lastInsertRowid);
    db.prepare('UPDATE rolls SET stock_id = ? WHERE id = ?').run(sid, lastInsertRowid);
    logTransaction({ user: req.user, entityType: 'roll', entityId: lastInsertRowid, entityLabel: `${sid} · ${data.item_name}`, action: 'create', before: 0, after: data.length_m });
    return sid;
  });
  req.flash('success', `Roll ${stockId} added. Export the roll tag to print its sticker.`);
  res.redirect('/materials#rolls');
});

router.get('/rolls/:id', requirePerm('view_materials'), async (req, res) => {
  const roll = db.prepare('SELECT * FROM rolls WHERE id = ?').get(Number(req.params.id));
  if (!roll) return res.status(404).render('error', { title: 'Roll not found', message: 'This roll no longer exists.' });
  const history = db
    .prepare(`SELECT * FROM transactions WHERE entity_type = 'roll' AND entity_id = ? ORDER BY id DESC LIMIT 100`)
    .all(roll.id);
  const url = `${baseUrl(getSettings())}/r/${encodeURIComponent(roll.stock_id)}`;
  const qr = await QRCode.toDataURL(url, { margin: 1, width: 240 });
  res.render('roll-detail', { title: `${roll.stock_id} · ${roll.item_name}`, roll, status: rollStatus(roll.length_m), history, url, qr });
});

router.get('/rolls/:id/edit', requirePerm('manage_rolls'), (req, res) => {
  const roll = db.prepare('SELECT * FROM rolls WHERE id = ?').get(Number(req.params.id));
  if (!roll) return res.status(404).render('error', { title: 'Roll not found', message: 'This roll no longer exists.' });
  res.render('roll-form', { title: `Edit roll ${roll.stock_id}`, roll, errors: [] });
});

router.post('/rolls/:id', requirePerm('manage_rolls'), (req, res) => {
  const roll = db.prepare('SELECT * FROM rolls WHERE id = ?').get(Number(req.params.id));
  if (!roll) return res.status(404).render('error', { title: 'Roll not found', message: 'This roll no longer exists.' });
  const { data, errors } = readRoll(req.body);
  if (errors.length) return res.status(400).render('roll-form', { title: `Edit roll ${roll.stock_id}`, roll: { ...roll, ...data }, errors });
  tx(() => {
    db.prepare(
      `UPDATE rolls SET item_code = ?, item_name = ?, length_m = ?, full_length_m = ?, notes = ?, updated_at = datetime('now') WHERE id = ?`
    ).run(data.item_code, data.item_name, data.length_m, data.full_length_m, data.notes, roll.id);
    logTransaction({
      user: req.user, entityType: 'roll', entityId: roll.id, entityLabel: `${roll.stock_id} · ${data.item_name}`,
      action: 'update', before: roll.length_m, after: data.length_m,
    });
  });
  req.flash('success', `Roll ${roll.stock_id} updated.`);
  res.redirect('/materials#rolls');
});

router.post('/rolls/:id/delete', requirePerm('delete_rolls'), (req, res) => {
  const roll = db.prepare('SELECT * FROM rolls WHERE id = ?').get(Number(req.params.id));
  if (roll) {
    tx(() => {
      db.prepare('DELETE FROM rolls WHERE id = ?').run(roll.id);
      logTransaction({ user: req.user, entityType: 'roll', entityId: roll.id, entityLabel: `${roll.stock_id} · ${roll.item_name}`, action: 'delete', before: roll.length_m, after: 0 });
    });
    req.flash('success', `Roll ${roll.stock_id} deleted. Remove its roll tag sticker.`);
  }
  res.redirect('/materials#rolls');
});

/* ======================= Stock materials ======================= */

function readMaterial(body) {
  const data = {
    item_code: str(body.item_code, 60),
    item_name: str(body.item_name, 120),
    unit_id: Number(body.unit_id),
    qty: round(num(body.qty), 3),
    min_qty: round(num(body.min_qty), 3),
    location: str(body.location, 80),
    notes: str(body.notes, 500),
  };
  const errors = [];
  if (!data.item_code) errors.push('Item code is required.');
  if (!data.item_name) errors.push('Item name is required.');
  if (!db.prepare('SELECT 1 FROM units WHERE id = ?').get(data.unit_id)) errors.push('Choose a measurement unit.');
  if (!Number.isFinite(data.qty) || data.qty < 0) errors.push('Quantity must be 0 or more.');
  if (!Number.isFinite(data.min_qty) || data.min_qty < 0) errors.push('Min quantity must be 0 or more.');
  return { data, errors };
}

const blankMaterial = { item_code: '', item_name: '', unit_id: '', qty: '', min_qty: '', location: '', notes: '' };

router.get('/stock/new', requirePerm('manage_stock'), (req, res) => {
  res.render('stock-form', { title: 'Add stock material', material: blankMaterial, units: units(), errors: [] });
});

router.post('/stock', requirePerm('manage_stock'), (req, res) => {
  const { data, errors } = readMaterial(req.body);
  if (!errors.length && db.prepare('SELECT 1 FROM materials WHERE item_code = ?').get(data.item_code)) {
    errors.push(`Item code "${data.item_code}" already exists.`);
  }
  if (errors.length) return res.status(400).render('stock-form', { title: 'Add stock material', material: data, units: units(), errors });
  tx(() => {
    const { lastInsertRowid } = db
      .prepare('INSERT INTO materials (item_code, item_name, unit_id, qty, min_qty, location, notes) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(data.item_code, data.item_name, data.unit_id, data.qty, data.min_qty, data.location, data.notes);
    logTransaction({ user: req.user, entityType: 'material', entityId: lastInsertRowid, entityLabel: `${data.item_code} · ${data.item_name}`, action: 'create', before: 0, after: data.qty });
  });
  req.flash('success', `${data.item_name} added. Export the shelf sticker to print its label.`);
  res.redirect('/materials#stock');
});

const getMaterial = (id) =>
  db.prepare('SELECT m.*, u.abbreviation AS unit, u.name AS unit_name FROM materials m JOIN units u ON u.id = m.unit_id WHERE m.id = ?').get(id);

router.get('/stock/:id', requirePerm('view_materials'), async (req, res) => {
  const material = getMaterial(Number(req.params.id));
  if (!material) return res.status(404).render('error', { title: 'Item not found', message: 'This stock item no longer exists.' });
  const history = db
    .prepare(`SELECT * FROM transactions WHERE entity_type = 'material' AND entity_id = ? ORDER BY id DESC LIMIT 100`)
    .all(material.id);
  const url = `${baseUrl(getSettings())}/s/${material.id}`;
  const qr = await QRCode.toDataURL(url, { margin: 1, width: 240 });
  res.render('stock-detail', {
    title: `${material.item_code} · ${material.item_name}`,
    material,
    status: stockStatus(material.qty, material.min_qty),
    history,
    url,
    qr,
  });
});

router.get('/stock/:id/edit', requirePerm('manage_stock'), (req, res) => {
  const material = getMaterial(Number(req.params.id));
  if (!material) return res.status(404).render('error', { title: 'Item not found', message: 'This stock item no longer exists.' });
  res.render('stock-form', { title: `Edit ${material.item_name}`, material, units: units(), errors: [] });
});

router.post('/stock/:id', requirePerm('manage_stock'), (req, res) => {
  const material = getMaterial(Number(req.params.id));
  if (!material) return res.status(404).render('error', { title: 'Item not found', message: 'This stock item no longer exists.' });
  const { data, errors } = readMaterial(req.body);
  if (!errors.length && db.prepare('SELECT 1 FROM materials WHERE item_code = ? AND id <> ?').get(data.item_code, material.id)) {
    errors.push(`Item code "${data.item_code}" is already used by another item.`);
  }
  if (errors.length) {
    return res.status(400).render('stock-form', { title: `Edit ${material.item_name}`, material: { ...material, ...data }, units: units(), errors });
  }
  tx(() => {
    db.prepare(
      `UPDATE materials SET item_code = ?, item_name = ?, unit_id = ?, qty = ?, min_qty = ?, location = ?, notes = ?, updated_at = datetime('now') WHERE id = ?`
    ).run(data.item_code, data.item_name, data.unit_id, data.qty, data.min_qty, data.location, data.notes, material.id);
    logTransaction({
      user: req.user, entityType: 'material', entityId: material.id, entityLabel: `${data.item_code} · ${data.item_name}`,
      action: 'update', before: material.qty, after: data.qty,
      note: material.min_qty !== data.min_qty ? `Min qty ${material.min_qty} → ${data.min_qty}` : null,
    });
  });
  req.flash('success', `${data.item_name} updated.`);
  res.redirect('/materials#stock');
});

router.post('/stock/:id/delete', requirePerm('delete_stock'), (req, res) => {
  const material = getMaterial(Number(req.params.id));
  if (material) {
    tx(() => {
      db.prepare('DELETE FROM materials WHERE id = ?').run(material.id);
      logTransaction({ user: req.user, entityType: 'material', entityId: material.id, entityLabel: `${material.item_code} · ${material.item_name}`, action: 'delete', before: material.qty, after: 0 });
    });
    req.flash('success', `${material.item_name} deleted. Remove its shelf sticker.`);
  }
  res.redirect('/materials#stock');
});

module.exports = router;
