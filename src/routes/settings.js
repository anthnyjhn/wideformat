'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const { db, tx, getSettings, setSetting } = require('../db');
const { requireLogin, requirePerm } = require('../auth');
const { PERMISSIONS } = require('../permissions');
const { str, num } = require('../util');
const { setUserPin } = require('./auth');

const router = express.Router();
router.use('/settings', requireLogin);

router.get('/settings', (req, res) => {
  const can = (p) => req.user.permissions.has(p);
  if (can('manage_units')) return res.redirect('/settings/units');
  if (can('manage_settings')) return res.redirect('/settings/general');
  if (can('manage_users')) return res.redirect('/settings/users');
  if (can('manage_roles')) return res.redirect('/settings/roles');
  res.status(403).render('error', { title: 'Access denied', message: 'You do not have access to any settings.' });
});

/* ======================= Measurement units ======================= */

router.get('/settings/units', requirePerm('manage_units'), (req, res) => {
  const unitsList = db
    .prepare(
      `SELECT u.*, (SELECT COUNT(*) FROM materials m WHERE m.unit_id = u.id) AS used,
              (SELECT full_name FROM users WHERE id = u.created_by) AS created_by_name
       FROM units u ORDER BY u.name COLLATE NOCASE`
    )
    .all();
  res.render('settings/units', { title: 'Measurement units', tab: 'units', units: unitsList, edit: Number(req.query.edit) || null });
});

function readUnit(body) {
  return { name: str(body.name, 40), abbreviation: str(body.abbreviation, 12) };
}

router.post('/settings/units', requirePerm('manage_units'), (req, res) => {
  const u = readUnit(req.body);
  if (!u.name || !u.abbreviation) req.flash('error', 'Unit name and abbreviation are required.');
  else if (db.prepare('SELECT 1 FROM units WHERE name = ?').get(u.name)) req.flash('error', `Unit "${u.name}" already exists.`);
  else {
    db.prepare('INSERT INTO units (name, abbreviation, created_by) VALUES (?, ?, ?)').run(u.name, u.abbreviation, req.user.id);
    req.flash('success', `Unit "${u.name}" created.`);
  }
  res.redirect('/settings/units');
});

router.post('/settings/units/:id', requirePerm('manage_units'), (req, res) => {
  const u = readUnit(req.body);
  const id = Number(req.params.id);
  if (!u.name || !u.abbreviation) req.flash('error', 'Unit name and abbreviation are required.');
  else if (db.prepare('SELECT 1 FROM units WHERE name = ? AND id <> ?').get(u.name, id)) req.flash('error', `Unit "${u.name}" already exists.`);
  else {
    db.prepare('UPDATE units SET name = ?, abbreviation = ? WHERE id = ?').run(u.name, u.abbreviation, id);
    req.flash('success', 'Unit updated.');
  }
  res.redirect('/settings/units');
});

router.post('/settings/units/:id/delete', requirePerm('manage_units'), (req, res) => {
  const id = Number(req.params.id);
  const used = db.prepare('SELECT COUNT(*) c FROM materials WHERE unit_id = ?').get(id).c;
  if (used) req.flash('error', `This unit is used by ${used} stock item(s). Change those items first.`);
  else {
    db.prepare('DELETE FROM units WHERE id = ?').run(id);
    req.flash('success', 'Unit deleted.');
  }
  res.redirect('/settings/units');
});

/* ======================= General ======================= */

const GENERAL_KEYS = [
  'company_name', 'base_url', 'low_stock_margin_pct', 'roll_low_length_m', 'scan_session_minutes', 'roll_stock_id_prefix',
  'support_company', 'support_phone', 'support_email', 'support_website',
];

router.get('/settings/general', requirePerm('manage_settings'), (req, res) => {
  res.render('settings/general', { title: 'System settings', tab: 'general' });
});

router.post('/settings/general', requirePerm('manage_settings'), (req, res) => {
  const v = Object.fromEntries(GENERAL_KEYS.map((k) => [k, str(req.body[k], 200)]));
  const errors = [];
  if (!/^https?:\/\/[^\s/]+/i.test(v.base_url)) errors.push('Site address must start with http:// or https://');
  const margin = num(v.low_stock_margin_pct);
  if (!Number.isFinite(margin) || margin < 0 || margin > 500) errors.push('Low stock margin must be between 0 and 500%.');
  const rollLow = num(v.roll_low_length_m);
  if (!Number.isFinite(rollLow) || rollLow < 0 || rollLow > 1000) errors.push('Roll warning length must be between 0 and 1000 m.');
  const mins = num(v.scan_session_minutes);
  if (!Number.isInteger(mins) || mins < 1 || mins > 720) errors.push('Scan session must be between 1 and 720 minutes.');
  if (!/^[A-Za-z0-9-]{0,8}$/.test(v.roll_stock_id_prefix)) errors.push('Stock ID prefix: up to 8 letters, numbers or dashes.');
  if (errors.length) {
    errors.forEach((e) => req.flash('error', e));
    return res.redirect('/settings/general');
  }
  tx(() => GENERAL_KEYS.forEach((k) => setSetting(k, v[k])));
  req.flash('success', 'Settings saved.');
  res.redirect('/settings/general');
});

/* ======================= Users ======================= */

const roles = () => db.prepare('SELECT * FROM roles ORDER BY name COLLATE NOCASE').all();

router.get('/settings/users', requirePerm('manage_users'), (req, res) => {
  const users = db
    .prepare(
      `SELECT u.id, u.username, u.full_name, u.email, u.active, u.last_login_at, u.pin_hash IS NOT NULL AS has_pin, r.name AS role_name
       FROM users u JOIN roles r ON r.id = u.role_id ORDER BY u.active DESC, u.full_name COLLATE NOCASE`
    )
    .all();
  res.render('settings/users', { title: 'Users', tab: 'users', users });
});

router.get('/settings/users/new', requirePerm('manage_users'), (req, res) => {
  res.render('settings/user-form', { title: 'Add user', tab: 'users', u: { active: 1 }, roles: roles(), errors: [] });
});

router.get('/settings/users/:id', requirePerm('manage_users'), (req, res) => {
  const u = db.prepare('SELECT *, pin_hash IS NOT NULL AS has_pin FROM users WHERE id = ?').get(Number(req.params.id));
  if (!u) return res.redirect('/settings/users');
  res.render('settings/user-form', { title: `Edit ${u.full_name}`, tab: 'users', u, roles: roles(), errors: [] });
});

function adminCount(excludeId) {
  return db
    .prepare(
      `SELECT COUNT(*) c FROM users u JOIN role_permissions p ON p.role_id = u.role_id
       WHERE u.active = 1 AND p.permission = 'manage_users' AND u.id <> ?`
    )
    .get(excludeId ?? 0).c;
}

router.post(['/settings/users', '/settings/users/:id'], requirePerm('manage_users'), (req, res) => {
  const id = req.params.id ? Number(req.params.id) : null;
  const existing = id ? db.prepare('SELECT * FROM users WHERE id = ?').get(id) : null;
  if (id && !existing) return res.redirect('/settings/users');
  const u = {
    id,
    username: str(req.body.username, 40).toLowerCase(),
    full_name: str(req.body.full_name, 80),
    email: str(req.body.email, 120),
    role_id: Number(req.body.role_id),
    active: req.body.active ? 1 : 0,
    has_pin: existing?.pin_hash ? 1 : 0,
  };
  const password = String(req.body.password || '');
  const pin = str(req.body.pin, 12);
  const errors = [];
  if (!/^[a-z0-9._-]{3,40}$/.test(u.username)) errors.push('Username: 3–40 lowercase letters, numbers, dots, dashes or underscores.');
  if (!u.full_name) errors.push('Full name is required.');
  if (!db.prepare('SELECT 1 FROM roles WHERE id = ?').get(u.role_id)) errors.push('Choose a role.');
  if (db.prepare('SELECT 1 FROM users WHERE username = ? AND id <> ?').get(u.username, id ?? 0)) errors.push('That username is taken.');
  if (!id && password.length < 8) errors.push('Temporary password must be at least 8 characters.');
  if (id && password && password.length < 8) errors.push('New password must be at least 8 characters.');
  if (id === req.user.id && !u.active) errors.push('You cannot deactivate your own account.');
  if (id && existing.active && !adminCount(id)) {
    const keepsAdmin = u.active && db.prepare("SELECT 1 FROM role_permissions WHERE role_id = ? AND permission = 'manage_users'").get(u.role_id);
    if (!keepsAdmin) errors.push('This is the last active user who can manage users. Keep them active with an administrator role.');
  }
  if (errors.length) return res.status(400).render('settings/user-form', { title: id ? 'Edit user' : 'Add user', tab: 'users', u, roles: roles(), errors });

  let pinError;
  tx(() => {
    let userId = id;
    if (id) {
      db.prepare('UPDATE users SET username = ?, full_name = ?, email = ?, role_id = ?, active = ? WHERE id = ?').run(
        u.username, u.full_name, u.email || null, u.role_id, u.active, id
      );
      if (password) {
        db.prepare('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?').run(bcrypt.hashSync(password, 10), id);
      }
    } else {
      userId = db
        .prepare('INSERT INTO users (username, full_name, email, role_id, active, password_hash, must_change_password) VALUES (?, ?, ?, ?, ?, ?, 1)')
        .run(u.username, u.full_name, u.email || null, u.role_id, u.active, bcrypt.hashSync(password, 10)).lastInsertRowid;
    }
    if (req.body.clear_pin) db.prepare('UPDATE users SET pin_hash = NULL WHERE id = ?').run(userId);
    else if (pin) pinError = setUserPin(userId, pin).error;
  });
  req.flash('success', id ? `${u.full_name} updated.` : `${u.full_name} added. They will be asked to change their password at first sign-in.`);
  if (pinError) req.flash('error', `PIN not set: ${pinError}`);
  res.redirect('/settings/users');
});

/* ======================= Roles & permissions ======================= */

router.get('/settings/roles', requirePerm('manage_roles'), (req, res) => {
  const list = db
    .prepare('SELECT r.*, (SELECT COUNT(*) FROM users u WHERE u.role_id = r.id) AS user_count FROM roles r ORDER BY r.is_system DESC, r.name COLLATE NOCASE')
    .all();
  const perms = db.prepare('SELECT role_id, permission FROM role_permissions').all();
  const byRole = {};
  for (const p of perms) (byRole[p.role_id] ||= new Set()).add(p.permission);
  res.render('settings/roles', { title: 'Roles & permissions', tab: 'roles', roles: list, byRole });
});

router.post('/settings/roles', requirePerm('manage_roles'), (req, res) => {
  const name = str(req.body.name, 40);
  const description = str(req.body.description, 200);
  if (!name) req.flash('error', 'Role name is required.');
  else if (db.prepare('SELECT 1 FROM roles WHERE name = ?').get(name)) req.flash('error', 'A role with that name exists.');
  else {
    tx(() => {
      const { lastInsertRowid } = db.prepare('INSERT INTO roles (name, description) VALUES (?, ?)').run(name, description);
      db.prepare("INSERT INTO role_permissions (role_id, permission) VALUES (?, 'view_materials')").run(lastInsertRowid);
    });
    req.flash('success', `Role "${name}" created. Tick the permissions it should have below.`);
  }
  res.redirect('/settings/roles');
});

router.post('/settings/roles/permissions', requirePerm('manage_roles'), (req, res) => {
  const list = db.prepare('SELECT * FROM roles').all();
  tx(() => {
    for (const role of list) {
      if (role.is_system) continue; // Administrator always keeps every permission
      const granted = [].concat(req.body[`perm_${role.id}`] || []).filter((p) => p in PERMISSIONS);
      db.prepare('DELETE FROM role_permissions WHERE role_id = ?').run(role.id);
      const ins = db.prepare('INSERT INTO role_permissions (role_id, permission) VALUES (?, ?)');
      for (const p of new Set(granted)) ins.run(role.id, p);
    }
  });
  req.flash('success', 'Permissions saved.');
  res.redirect('/settings/roles');
});

router.post('/settings/roles/:id/delete', requirePerm('manage_roles'), (req, res) => {
  const role = db.prepare('SELECT * FROM roles WHERE id = ?').get(Number(req.params.id));
  if (!role || role.is_system) req.flash('error', 'This role cannot be deleted.');
  else if (db.prepare('SELECT COUNT(*) c FROM users WHERE role_id = ?').get(role.id).c) req.flash('error', 'Move users out of this role before deleting it.');
  else {
    db.prepare('DELETE FROM roles WHERE id = ?').run(role.id);
    req.flash('success', `Role "${role.name}" deleted.`);
  }
  res.redirect('/settings/roles');
});

module.exports = router;
