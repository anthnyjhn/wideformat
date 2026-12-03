'use strict';

const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const session = require('express-session');

const { db, getSetting, getSettings } = require('./src/db');
const SqliteStore = require('./src/session-store');
const { attachUser, flash, csrf } = require('./src/auth');
const { fmt, fmtDate } = require('./src/util');
const { PERMISSIONS } = require('./src/permissions');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.set('trust proxy', 1); // behind nginx / Cloudflare etc.
app.disable('x-powered-by');

app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy':
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; form-action 'self'; frame-ancestors 'none'",
  });
  next();
});

app.use('/static', express.static(path.join(__dirname, 'public'), { maxAge: isProd ? '7d' : 0 }));
app.use(express.urlencoded({ extended: false, limit: '100kb' }));

function sessionSecret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  let s = getSetting('session_secret');
  if (!s || s === 'null') {
    s = crypto.randomBytes(32).toString('hex');
    require('./src/db').setSetting('session_secret', s);
  }
  return s;
}

app.use(
  session({
    name: 'wf.sid',
    store: new SqliteStore(db),
    secret: sessionSecret(),
    resave: false,
    saveUninitialized: false,
    rolling: true,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      // 'auto': cookies are marked Secure when the visit is over HTTPS (also behind a proxy),
      // and still work when the site is served over plain HTTP (e.g. on port 8080).
      secure: process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === 'true' : 'auto',
      maxAge: 12 * 60 * 60 * 1000,
    },
  })
);

app.use(flash);
app.use(attachUser);
app.use((req, res, next) => {
  res.locals.settings = getSettings();
  res.locals.fmt = fmt;
  res.locals.fmtDate = fmtDate;
  res.locals.path = req.path;
  res.locals.PERMISSIONS = PERMISSIONS;
  res.locals.title = '';
  next();
});

app.use(csrf);


app.use(require('./src/routes/auth'));
app.use(require('./src/routes/scan'));
app.use(require('./src/routes/dashboard'));
app.use(require('./src/routes/materials'));
app.use(require('./src/routes/exports'));
app.use(require('./src/routes/activity'));
app.use(require('./src/routes/settings'));

app.get('/healthz', (req, res) => res.type('text').send('ok'));

app.use((req, res) => {
  res.status(404).render('error', { title: 'Page not found', message: 'The page you requested does not exist.' });
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).render('error', {
    title: 'Something went wrong',
    message: 'An unexpected error occurred. Please try again or contact support.',
  });
});

if (require.main === module) {
  app.listen(PORT, () => console.log(`Wideformat inventory listening on http://localhost:${PORT}`));
}

module.exports = app;
