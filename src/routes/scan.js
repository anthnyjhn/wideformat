'use strict';

/*
 * Shop-floor pages opened by scanning the QR code on a shelf sticker (/s/:id)
 * or a roll tag (/r/:stockId). They are mobile-first and are unlocked with the
 * operator's personal PIN rather than a full login, so every change is still
 * attributed to a person.
 */

const express = require('express');
const { db, tx, hashPin, logTransaction, stockStatus, rollStatus, round } = require('../db');
const { rateLimit, clearRateLimit, scanUser, startScanSession, loadUser } = require('../auth');
const { num, str } = require('../util');

const router = express.Router();

const getRoll = (stockId) => db.prepare('SELECT * FROM rolls WHERE stock_id = ? COLLATE NOCASE').get(stockId);
const getMaterial = (id) =>
  db
    .prepare(
      `SELECT m.*, u.name AS unit_name, u.abbreviation AS unit FROM materials m
       JOIN units u ON u.id = m.unit_id WHERE m.id = ?`
    )
    .get(id);

function notFound(res, what) {
  res.status(404).render('scan/notfound', { title: 'Not found', what });
}

function verifyPin(req, res, redirectTo) {
  const pin = str(req.body.pin, 12);
  const key = `pin:${req.ip}`;
  const limit = rateLimit(key, { max: 6, windowMs: 10 * 60 * 1000 });
  if (limit.blocked) {
    req.flash('error', `Too many incorrect PINs. Try again in ${limit.retryMinutes} minute(s).`);
    return res.redirect(redirectTo);
  }
  const row = /^\d{4,8}$/.test(pin) ? db.prepare('SELECT id FROM users WHERE pin_hash = ?').get(hashPin(pin)) : null;
  const user = row && loadUser(row.id);
  if (!user) {
    req.flash('error', 'PIN not recognised.');
    return res.redirect(redirectTo);
  }
  if (!user.permissions.has('scan_update')) {
    req.flash('error', 'Your role is not allowed to update stock by scanning.');
    return res.redirect(redirectTo);
  }
  clearRateLimit(key);
  startScanSession(req, user);
  res.redirect(redirectTo);
}

router.post('/scan/end', (req, res) => {
  delete req.session.scan;
  req.flash('success', 'Signed out of scanning.');
  const back = String(req.body.back || '/');
  res.redirect(back.startsWith('/') && !back.startsWith('//') ? back : '/');
});

/* ---------------- Roll tags ---------------- */

router.get('/r/:stockId', (req, res) => {
  const roll = getRoll(req.params.stockId);
  if (!roll) return notFound(res, 'roll');
  const operator = scanUser(req);
  const recent = operator
    ? db
        .prepare(
          `SELECT * FROM transactions WHERE entity_type = 'roll' AND entity_id = ? ORDER BY id DESC LIMIT 5`
        )
        .all(roll.id)
    : [];
  res.render('scan/roll', {
    title: roll.item_name,
    roll,
    rollState: rollStatus(roll.length_m),
    operator,
    recent,
    done: req.query.done,
    scanExpires: req.session.scan?.expires,
  });
});

router.post('/r/:stockId/pin', (req, res) => {
  const roll = getRoll(req.params.stockId);
  if (!roll) return notFound(res, 'roll');
  verifyPin(req, res, `/r/${encodeURIComponent(roll.stock_id)}`);
});

router.post('/r/:stockId', (req, res) => {
  const roll = getRoll(req.params.stockId);
  if (!roll) return notFound(res, 'roll');
  const back = `/r/${encodeURIComponent(roll.stock_id)}`;
  const operator = scanUser(req);
  if (!operator) {
    req.flash('error', 'Your scan session has expired. Please enter your PIN again.');
    return res.redirect(back);
  }
  const action = req.body.action === 'new_roll' ? 'new_roll' : 'print';
  const length = round(num(action === 'new_roll' ? req.body.new_length : req.body.length), 2);
  if (!Number.isFinite(length) || length < 0 || length > 100000) {
    req.flash('error', 'Enter a valid length in metres.');
    return res.redirect(back);
  }
  const note = str(req.body.note, 300);
  tx(() => {
    const fields = action === 'new_roll' ? ', full_length_m = ?' : '';
    const params = action === 'new_roll' ? [length, length, roll.id] : [length, roll.id];
    db.prepare(`UPDATE rolls SET length_m = ?${fields}, updated_at = datetime('now') WHERE id = ?`).run(...params);
    logTransaction({
      user: operator,
      entityType: 'roll',
      entityId: roll.id,
      entityLabel: `${roll.stock_id} · ${roll.item_name}`,
      action: action === 'new_roll' ? 'new_roll' : length > roll.length_m ? 'adjust' : 'print',
      before: roll.length_m,
      after: length,
      source: 'scan',
      note,
    });
  });
  res.redirect(`${back}?done=${action}`);
});

/* ---------------- Shelf stickers ---------------- */

router.get('/s/:id', (req, res) => {
  const material = getMaterial(Number(req.params.id));
  if (!material) return notFound(res, 'shelf item');
  const operator = scanUser(req);
  const recent = operator
    ? db
        .prepare(
          `SELECT * FROM transactions WHERE entity_type = 'material' AND entity_id = ? ORDER BY id DESC LIMIT 5`
        )
        .all(material.id)
    : [];
  res.render('scan/shelf', {
    title: material.item_name,
    material,
    status: stockStatus(material.qty, material.min_qty),
    operator,
    recent,
    done: req.query.done,
    scanExpires: req.session.scan?.expires,
  });
});

router.post('/s/:id/pin', (req, res) => {
  const material = getMaterial(Number(req.params.id));
  if (!material) return notFound(res, 'shelf item');
  verifyPin(req, res, `/s/${material.id}`);
});

router.post('/s/:id', (req, res) => {
  const material = getMaterial(Number(req.params.id));
  if (!material) return notFound(res, 'shelf item');
  const back = `/s/${material.id}`;
  const operator = scanUser(req);
  if (!operator) {
    req.flash('error', 'Your scan session has expired. Please enter your PIN again.');
    return res.redirect(back);
  }
  const action = ['in', 'out', 'set'].includes(req.body.action) ? req.body.action : null;
  const qty = round(num(req.body.qty), 3);
  if (!action || !Number.isFinite(qty) || qty < 0 || qty > 1e7 || (action !== 'set' && qty === 0)) {
    req.flash('error', 'Enter a valid quantity.');
    return res.redirect(back);
  }
  let after = material.qty;
  if (action === 'in') after = round(material.qty + qty, 3);
  if (action === 'out') after = round(material.qty - qty, 3);
  if (action === 'set') after = qty;
  if (after < 0) {
    req.flash('error', `You can't take out ${qty} ${material.unit} — only ${material.qty} on record. Use "Count" to correct the quantity.`);
    return res.redirect(back);
  }
  tx(() => {
    db.prepare(`UPDATE materials SET qty = ?, updated_at = datetime('now') WHERE id = ?`).run(after, material.id);
    logTransaction({
      user: operator,
      entityType: 'material',
      entityId: material.id,
      entityLabel: `${material.item_code} · ${material.item_name}`,
      action,
      before: material.qty,
      after,
      source: 'scan',
      note: str(req.body.note, 300),
    });
  });
  res.redirect(`${back}?done=${action}`);
});

module.exports = router;
