'use strict';

const express = require('express');
const bcrypt = require('bcryptjs');
const { db, hashPin } = require('../db');
const { requireLogin, rateLimit, clearRateLimit } = require('../auth');
const { str } = require('../util');

const router = express.Router();

router.get('/login', (req, res) => {
  if (req.user) return res.redirect('/');
  res.render('login', { title: 'Sign in', username: '' });
});

router.post('/login', (req, res) => {
  const username = str(req.body.username, 60);
  const password = String(req.body.password || '');
  const limit = rateLimit(`login:${req.ip}`, { max: 10 });
  if (limit.blocked) {
    return res.status(429).render('login', {
      title: 'Sign in',
      username,
      error: `Too many sign-in attempts. Try again in ${limit.retryMinutes} minute(s).`,
    });
  }
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!user || !user.active || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).render('login', { title: 'Sign in', username, error: 'Incorrect username or password.' });
  }
  clearRateLimit(`login:${req.ip}`);
  const returnTo = req.session.returnTo;
  req.session.regenerate((err) => {
    if (err) throw err;
    req.session.userId = user.id;
    db.prepare("UPDATE users SET last_login_at = datetime('now') WHERE id = ?").run(user.id);
    res.redirect(returnTo && returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : '/');
  });
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('wf.sid');
    res.redirect('/login');
  });
});

router.get('/account', requireLogin, (req, res) => {
  res.render('account', { title: 'My account' });
});

router.post('/account/password', requireLogin, (req, res) => {
  const { current_password, new_password, confirm_password } = req.body;
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
  if (!bcrypt.compareSync(String(current_password || ''), row.password_hash)) {
    req.flash('error', 'Your current password is incorrect.');
  } else if (String(new_password || '').length < 8) {
    req.flash('error', 'New password must be at least 8 characters.');
  } else if (new_password !== confirm_password) {
    req.flash('error', 'New passwords do not match.');
  } else if (new_password === current_password) {
    req.flash('error', 'New password must be different from the current one.');
  } else {
    db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(
      bcrypt.hashSync(new_password, 10),
      req.user.id
    );
    req.flash('success', 'Password updated.');
    return res.redirect('/');
  }
  res.redirect('/account');
});

router.post('/account/pin', requireLogin, (req, res) => {
  const pin = str(req.body.pin, 12);
  const { error } = setUserPin(req.user.id, pin, req.body.confirm_pin);
  req.flash(error ? 'error' : 'success', error || 'Scan PIN updated.');
  res.redirect('/account');
});

/** Validate and store a user's scan PIN. PINs are unique so a PIN alone identifies who made a change. */
function setUserPin(userId, pin, confirm) {
  if (!/^\d{4,8}$/.test(pin)) return { error: 'PIN must be 4 to 8 digits.' };
  if (confirm !== undefined && String(confirm).trim() !== pin) return { error: 'PINs do not match.' };
  if (/^(\d)\1+$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin)) {
    return { error: 'PIN is too easy to guess. Avoid repeated or sequential digits.' };
  }
  const hash = hashPin(pin);
  const taken = db.prepare('SELECT id FROM users WHERE pin_hash = ? AND id <> ?').get(hash, userId);
  if (taken) return { error: 'That PIN is not available. Please choose a different one.' };
  db.prepare('UPDATE users SET pin_hash = ? WHERE id = ?').run(hash, userId);
  return {};
}

router.setUserPin = setUserPin;
module.exports = router;
