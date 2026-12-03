'use strict';

const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const bcrypt = require('bcryptjs');
const { PERMISSIONS, DEFAULT_ROLES } = require('./permissions');

const DB_PATH = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'wideformat.db');
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA busy_timeout = 5000;');

db.exec(`
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS roles (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL UNIQUE COLLATE NOCASE,
  description TEXT,
  is_system   INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id    INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission TEXT NOT NULL,
  PRIMARY KEY (role_id, permission)
);

CREATE TABLE IF NOT EXISTS users (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  username             TEXT NOT NULL UNIQUE COLLATE NOCASE,
  full_name            TEXT NOT NULL,
  email                TEXT,
  password_hash        TEXT NOT NULL,
  pin_hash             TEXT UNIQUE,
  role_id              INTEGER NOT NULL REFERENCES roles(id),
  active               INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  created_at           TEXT NOT NULL DEFAULT (datetime('now')),
  last_login_at        TEXT
);

CREATE TABLE IF NOT EXISTS units (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  name         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  abbreviation TEXT NOT NULL,
  created_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS materials (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  item_code  TEXT NOT NULL UNIQUE COLLATE NOCASE,
  item_name  TEXT NOT NULL,
  unit_id    INTEGER NOT NULL REFERENCES units(id),
  qty        REAL NOT NULL DEFAULT 0,
  min_qty    REAL NOT NULL DEFAULT 0,
  location   TEXT,
  notes      TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS rolls (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  stock_id       TEXT UNIQUE,
  item_code      TEXT NOT NULL,
  item_name      TEXT NOT NULL,
  length_m       REAL NOT NULL DEFAULT 0,
  full_length_m  REAL NOT NULL DEFAULT 0,
  notes          TEXT,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS transactions (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  user_id      INTEGER REFERENCES users(id) ON DELETE SET NULL,
  user_name    TEXT,
  entity_type  TEXT NOT NULL CHECK (entity_type IN ('material','roll')),
  entity_id    INTEGER,
  entity_label TEXT,
  action       TEXT NOT NULL,
  qty_before   REAL,
  qty_after    REAL,
  delta        REAL,
  source       TEXT NOT NULL DEFAULT 'web',
  note         TEXT
);
CREATE INDEX IF NOT EXISTS idx_tx_entity ON transactions(entity_type, entity_id, created_at);
CREATE INDEX IF NOT EXISTS idx_tx_created ON transactions(created_at);

CREATE TABLE IF NOT EXISTS sessions (
  sid     TEXT PRIMARY KEY,
  sess    TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires);
`);

/* ---------- helpers ---------- */

function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

const getSettingStmt = db.prepare('SELECT value FROM settings WHERE key = ?');
const setSettingStmt = db.prepare(
  'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
);

const SETTING_DEFAULTS = {
  company_name: 'Wideformat',
  base_url: process.env.BASE_URL || 'https://wideformat.anthnyjhn.com',
  low_stock_margin_pct: '25',
  scan_session_minutes: '15',
  roll_low_length_m: '5',
  roll_stock_id_prefix: 'RL-',
  support_company: 'Condobolin IT Solutions',
  support_phone: '',
  support_email: '',
  support_website: '',
};

function getSetting(key) {
  const row = getSettingStmt.get(key);
  if (row && row.value !== null) return row.value;
  return SETTING_DEFAULTS[key] ?? null;
}

function setSetting(key, value) {
  setSettingStmt.run(key, value == null ? null : String(value));
}

function getSettings() {
  const out = { ...SETTING_DEFAULTS };
  for (const row of db.prepare('SELECT key, value FROM settings').all()) {
    if (row.value !== null) out[row.key] = row.value;
  }
  return out;
}

/** Secret used to hash PINs (HMAC) so a PIN can be looked up without being stored in plain text. */
function getAppSecret() {
  let secret = getSettingStmt.get('app_secret')?.value;
  if (!secret) {
    secret = crypto.randomBytes(32).toString('hex');
    setSetting('app_secret', secret);
  }
  return secret;
}

function hashPin(pin) {
  return crypto.createHmac('sha256', getAppSecret()).update(String(pin)).digest('hex');
}

/* ---------- seed ---------- */

function seed() {
  tx(() => {
    // Roles
    const roleCount = db.prepare('SELECT COUNT(*) c FROM roles').get().c;
    if (roleCount === 0) {
      const insRole = db.prepare('INSERT INTO roles (name, description, is_system) VALUES (?, ?, ?)');
      const insPerm = db.prepare('INSERT OR IGNORE INTO role_permissions (role_id, permission) VALUES (?, ?)');
      for (const role of DEFAULT_ROLES) {
        const { lastInsertRowid } = insRole.run(role.name, role.description, role.system ? 1 : 0);
        const perms = role.permissions === '*' ? Object.keys(PERMISSIONS) : role.permissions;
        for (const p of perms) insPerm.run(lastInsertRowid, p);
      }
    }
    // Administrator always holds every permission (new permissions added in updates included).
    const admin = db.prepare("SELECT id FROM roles WHERE name = 'Administrator'").get();
    if (admin) {
      const insPerm = db.prepare('INSERT OR IGNORE INTO role_permissions (role_id, permission) VALUES (?, ?)');
      for (const p of Object.keys(PERMISSIONS)) insPerm.run(admin.id, p);
    }

    // Units
    const unitCount = db.prepare('SELECT COUNT(*) c FROM units').get().c;
    if (unitCount === 0) {
      const ins = db.prepare('INSERT INTO units (name, abbreviation) VALUES (?, ?)');
      for (const [n, a] of [
        ['Box', 'box'],
        ['Roll', 'roll'],
        ['Sheet', 'sht'],
        ['Piece', 'pc'],
        ['Pack', 'pk'],
        ['Metre', 'm'],
        ['Square metre', 'm²'],
      ]) ins.run(n, a);
    }

    // First administrator account
    const userCount = db.prepare('SELECT COUNT(*) c FROM users').get().c;
    if (userCount === 0) {
      const username = process.env.ADMIN_USERNAME || 'admin';
      const password = process.env.ADMIN_PASSWORD || 'ChangeMe123!';
      db.prepare(
        `INSERT INTO users (username, full_name, password_hash, role_id, must_change_password)
         VALUES (?, ?, ?, ?, 1)`
      ).run(username, 'System Administrator', bcrypt.hashSync(password, 10), admin.id);
      console.log(`[setup] Created administrator "${username}". You will be asked to change the password at first login.`);
    }
  });
  getAppSecret();
}

seed();

/* ---------- domain helpers ---------- */

function formatStockId(id) {
  return `${getSetting('roll_stock_id_prefix') || 'RL-'}${String(id).padStart(5, '0')}`;
}

function logTransaction(t) {
  db.prepare(
    `INSERT INTO transactions
      (user_id, user_name, entity_type, entity_id, entity_label, action, qty_before, qty_after, delta, source, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    t.user?.id ?? null,
    t.user?.full_name ?? null,
    t.entityType,
    t.entityId ?? null,
    t.entityLabel ?? null,
    t.action,
    t.before ?? null,
    t.after ?? null,
    t.before != null && t.after != null ? round(t.after - t.before) : null,
    t.source || 'web',
    t.note || null
  );
}

function round(n, dp = 3) {
  const f = 10 ** dp;
  return Math.round(Number(n) * f) / f;
}

/**
 * Stock status relative to its minimum.
 *  - "out":   nothing left
 *  - "below": quantity is under the minimum needed
 *  - "low":   at the minimum, or within the warning margin above it
 *  - "ok"
 */
function stockStatus(qty, minQty, marginPct) {
  qty = Number(qty);
  minQty = Number(minQty);
  if (qty <= 0) return 'out';
  if (!(minQty > 0)) return 'ok';
  if (qty < minQty) return 'below';
  const margin = Number(marginPct ?? getSetting('low_stock_margin_pct')) / 100;
  if (qty <= minQty * (1 + margin)) return 'low';
  return 'ok';
}

/** Roll warning level: "out" when empty, "low" when under the warning length set in Settings. */
function rollStatus(lengthM, lowLengthM) {
  const length = Number(lengthM);
  const limit = Number(lowLengthM ?? getSetting('roll_low_length_m'));
  if (length <= 0) return 'out';
  if (limit > 0 && length < limit) return 'low';
  return 'ok';
}

module.exports = {
  rollStatus,
  db,
  tx,
  getSetting,
  setSetting,
  getSettings,
  hashPin,
  formatStockId,
  logTransaction,
  stockStatus,
  round,
  DB_PATH,
};
