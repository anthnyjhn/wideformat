'use strict';

const crypto = require('node:crypto');
const { db, getSetting } = require('./db');

const userByIdStmt = db.prepare(
  `SELECT u.*, r.name AS role_name FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ?`
);
const permsStmt = db.prepare('SELECT permission FROM role_permissions WHERE role_id = ?');

function loadUser(id) {
  if (!id) return null;
  const user = userByIdStmt.get(id);
  if (!user || !user.active) return null;
  user.permissions = new Set(permsStmt.all(user.role_id).map((r) => r.permission));
  return user;
}

/** Attaches req.user / res.locals helpers for every request. */
function attachUser(req, res, next) {
  const user = loadUser(req.session?.userId);
  if (!user && req.session?.userId) delete req.session.userId;
  req.user = user;
  res.locals.user = user;
  res.locals.can = (perm) => !!user && user.permissions.has(perm);
  next();
}

function requireLogin(req, res, next) {
  if (!req.user) {
    if (req.method === 'GET') req.session.returnTo = req.originalUrl;
    return res.redirect('/login');
  }
  if (req.user.must_change_password && !req.path.startsWith('/account')) {
    req.flash('info', 'Please set a new password before continuing.');
    return res.redirect('/account');
  }
  next();
}

function requirePerm(...perms) {
  return (req, res, next) => {
    if (!req.user) return res.redirect('/login');
    if (perms.every((p) => req.user.permissions.has(p))) return next();
    res.status(403).render('error', {
      title: 'Access denied',
      message: 'Your role does not have permission to do this. Contact your administrator if you need access.',
    });
  };
}

/* ---------- flash messages ---------- */
function flash(req, res, next) {
  req.flash = (type, msg) => {
    req.session.flash = req.session.flash || [];
    req.session.flash.push({ type, msg });
  };
  res.locals.flashes = req.session?.flash || [];
  if (req.session) delete req.session.flash;
  next();
}

/* ---------- CSRF (synchroniser token) ---------- */
function csrf(req, res, next) {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('hex');
  res.locals.csrfToken = req.session.csrf;
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const token = req.body?._csrf || req.get('x-csrf-token');
  const a = Buffer.from(String(token || ''));
  const b = Buffer.from(req.session.csrf);
  if (a.length === b.length && crypto.timingSafeEqual(a, b)) return next();
  res.status(403).render('error', {
    title: 'Session expired',
    message: 'Your form has expired. Please go back, refresh the page and try again.',
  });
}

/* ---------- simple in-memory rate limiter for login / PIN ---------- */
const attempts = new Map();
function rateLimit(key, { max = 8, windowMs = 10 * 60 * 1000 } = {}) {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || entry.reset < now) {
    attempts.set(key, { count: 1, reset: now + windowMs });
    return { blocked: false };
  }
  entry.count += 1;
  if (entry.count > max) {
    return { blocked: true, retryMinutes: Math.ceil((entry.reset - now) / 60000) };
  }
  return { blocked: false };
}
function clearRateLimit(key) {
  attempts.delete(key);
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of attempts) if (v.reset < now) attempts.delete(k);
}, 5 * 60 * 1000).unref();

/** The user verified by PIN on a scan page, if their scan session has not expired. */
function scanUser(req) {
  const s = req.session.scan;
  if (!s || s.expires < Date.now()) return null;
  const user = loadUser(s.userId);
  if (!user || !user.permissions.has('scan_update')) return null;
  return user;
}

function startScanSession(req, user) {
  const minutes = Math.max(1, Number(getSetting('scan_session_minutes')) || 15);
  req.session.scan = { userId: user.id, expires: Date.now() + minutes * 60 * 1000 };
}

module.exports = {
  loadUser,
  attachUser,
  requireLogin,
  requirePerm,
  flash,
  csrf,
  rateLimit,
  clearRateLimit,
  scanUser,
  startScanSession,
};
