'use strict';

// End-to-end tests against a throwaway database: node --test test/
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-test-'));
process.env.DB_PATH = path.join(dir, 'test.db');
process.env.ADMIN_PASSWORD = 'InitialPass1!';
process.env.BASE_URL = 'https://wideformat.example.test';

const app = require('../server');
let server;
let base;

before(async () => {
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Tiny browser: keeps cookies and reads the CSRF token from the last page. */
function client() {
  let cookie = '';
  let csrf = '';
  async function req(method, url, form) {
    const headers = { cookie };
    let body;
    if (form) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      const p = new URLSearchParams();
      for (const [k, v] of Object.entries({ _csrf: csrf, ...form })) [].concat(v).forEach((x) => p.append(k, x));
      body = p.toString();
    }
    const res = await fetch(base + url, { method, headers, body, redirect: 'manual' });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const text = await res.text();
    const m = text.match(/name="_csrf" value="([^"]+)"/);
    if (m) csrf = m[1];
    return { status: res.status, location: res.headers.get('location'), text, headers: res.headers };
  }
  return {
    get: (u) => req('GET', u),
    post: (u, f = {}) => req('POST', u, f),
    async follow(u) {
      let r = await req('GET', u);
      while (r.status === 302) r = await req('GET', r.location);
      return r;
    },
  };
}

async function login(c, username, password) {
  await c.get('/login');
  return c.post('/login', { username, password });
}

let admin;

test('requires login and forces password change on first sign-in', async () => {
  admin = client();
  const r = await admin.get('/materials');
  assert.equal(r.status, 302);
  assert.equal(r.location, '/login');

  const bad = await login(admin, 'admin', 'wrong');
  assert.equal(bad.status, 401);

  const ok = await login(admin, 'admin', 'InitialPass1!');
  assert.equal(ok.status, 302);
  const forced = await admin.get('/');
  assert.equal(forced.location, '/account');

  await admin.get('/account');
  const pw = await admin.post('/account/password', {
    current_password: 'InitialPass1!', new_password: 'BetterPass22!', confirm_password: 'BetterPass22!',
  });
  assert.equal(pw.location, '/');
  const dash = await admin.get('/');
  assert.equal(dash.status, 200);
  assert.match(dash.text, /Dashboard/);
  assert.match(dash.text, /Condobolin IT Solutions/);
});

test('rejects POSTs without a valid CSRF token', async () => {
  const res = await fetch(`${base}/stock`, { method: 'POST', redirect: 'manual' });
  assert.equal(res.status, 403);
});

test('units, stock materials and rolls can be created', async () => {
  await admin.get('/settings/units');
  const u = await admin.post('/settings/units', { name: 'ACM panel', abbreviation: 'panel' });
  assert.equal(u.location, '/settings/units');
  const units = await admin.get('/settings/units');
  assert.match(units.text, /ACM panel/);

  const form = await admin.get('/stock/new');
  const boxId = form.text.match(/<option value="(\d+)"[^>]*>Box \(box\)/)[1];
  const s = await admin.post('/stock', { item_code: 'MAT-A', item_name: 'Material A', unit_id: boxId, qty: '3', min_qty: '2', location: 'B3' });
  assert.equal(s.location, '/materials#stock');
  const dup = await admin.post('/stock', { item_code: 'mat-a', item_name: 'Dup', unit_id: boxId, qty: '1', min_qty: '1' });
  assert.equal(dup.status, 400);
  assert.match(dup.text, /already exists/);

  await admin.get('/rolls/new');
  const r = await admin.post('/rolls', { item_code: 'IJ180', item_name: 'Gloss cast vinyl 1370', length_m: '50', full_length_m: '50' });
  assert.equal(r.location, '/materials#rolls');

  const page = await admin.get('/materials');
  assert.match(page.text, /RL-00001/);
  assert.match(page.text, /Material A/);
  assert.match(page.text, /badge ok/); // 3 box vs min 2: above the 25% warning margin (2.5)
});

test('shelf scan asks for PIN, then records stock in/out under the user', async () => {
  await admin.get('/account');
  const pin = await admin.post('/account/pin', { pin: '4826', confirm_pin: '4826' });
  assert.equal(pin.location, '/account');

  const op = client();
  const locked = await op.get('/s/1');
  assert.equal(locked.status, 200);
  assert.match(locked.text, /Enter your PIN/);
  assert.doesNotMatch(locked.text, /Take out/);

  const nope = await op.post('/s/1', { action: 'out', qty: '1' });
  assert.equal(nope.location, '/s/1');

  const wrong = await op.post('/s/1/pin', { pin: '1111' });
  assert.equal(wrong.location, '/s/1');
  assert.match((await op.get('/s/1')).text, /PIN not recognised/);

  await op.post('/s/1/pin', { pin: '4826' });
  const unlocked = await op.get('/s/1');
  assert.match(unlocked.text, /Take out/);

  await op.post('/s/1', { action: 'out', qty: '2', note: 'Job 1042' });
  const after = await op.get('/s/1?done=out');
  assert.match(after.text, /Stock taken out — now 1 box/);

  const tooMany = await op.post('/s/1', { action: 'out', qty: '5' });
  assert.equal(tooMany.location, '/s/1');
  assert.match((await op.get('/s/1')).text, /only 1 on record/);

  await op.post('/s/1', { action: 'in', qty: '4' });
  await op.post('/s/1', { action: 'set', qty: '1.5' });

  const dash = await admin.get('/');
  assert.match(dash.text, /Below minimum/);
  assert.match(dash.text, /badge below/);

  const log = await admin.get('/activity?source=scan');
  assert.match(log.text, /System Administrator/);
  assert.match(log.text, /Job 1042/);
});

test('roll tag scan updates length and loads a new roll', async () => {
  const op = client();
  await op.get('/r/RL-00001');
  await op.post('/r/RL-00001/pin', { pin: '4826' });
  const page = await op.get('/r/RL-00001');
  assert.match(page.text, /After printing/);
  assert.match(page.text, />50<\/span>/);

  await op.post('/r/RL-00001', { action: 'print', length: '42.5' });
  assert.match((await op.get('/r/RL-00001?done=print')).text, /now 42.5 m/);

  await op.post('/r/RL-00001', { action: 'print', length: '3.2' });
  assert.match((await op.get('/r/RL-00001')).text, /Under 5 m/);
  const mats = await admin.get('/materials');
  assert.match(mats.text, /class="row-roll-low"/);
  assert.match((await admin.get('/')).text, /Rolls running out[\s\S]*Gloss cast vinyl 1370/);

  await op.post('/r/RL-00001', { action: 'new_roll', new_length: '45.7' });
  assert.doesNotMatch((await admin.get('/materials')).text, /class="row-roll-low"/);
  assert.match((await op.get('/r/RL-00001?done=new_roll')).text, /New roll loaded — now 45.7 m/);

  const missing = await op.get('/r/RL-99999');
  assert.equal(missing.status, 404);

  const reorder = await admin.get('/reorder');
  assert.equal(reorder.status, 200);
  assert.match(reorder.text, /Gloss cast vinyl 1370/);
});

test('CSV exports have the DYMO headers and QR URLs', async () => {
  const shelf = await admin.get('/export/shelf-stickers.csv');
  assert.equal(shelf.status, 200);
  assert.match(shelf.headers.get('content-type'), /text\/csv/);
  const lines = shelf.text.trim().split('\r\n');
  assert.equal(lines[0], 'item code,item name,min qty,QR code');
  assert.equal(lines[1], 'MAT-A,Material A,2 box,https://wideformat.example.test/s/1');

  const rolls = await admin.get('/export/roll-tags.csv?ids=1');
  const rl = rolls.text.trim().split('\r\n');
  assert.equal(rl[0], 'item code,item name,QR code');
  assert.equal(rl[1], 'IJ180,Gloss cast vinyl 1370,https://wideformat.example.test/r/RL-00001');
});

test('roles restrict what users can do', async () => {
  const form = await admin.get('/settings/users/new');
  const salesId = form.text.match(/<option value="(\d+)"[^>]*>Sales</)[1];
  const created = await admin.post('/settings/users', {
    full_name: 'Sam Sales', username: 'sam', role_id: salesId, password: 'TempPass99!', active: '1', pin: '7391',
  });
  assert.equal(created.location, '/settings/users');

  const sam = client();
  await login(sam, 'sam', 'TempPass99!');
  await sam.get('/account');
  await sam.post('/account/password', { current_password: 'TempPass99!', new_password: 'SamsPass123', confirm_password: 'SamsPass123' });

  const mats = await sam.get('/materials');
  assert.equal(mats.status, 200);
  assert.doesNotMatch(mats.text, /Add stock material/);
  assert.equal((await sam.get('/stock/new')).status, 403);
  assert.equal((await sam.post('/stock/1/delete')).status, 403);
  assert.equal((await sam.get('/settings/users')).status, 403);
  assert.equal((await sam.get('/settings/units')).status, 200); // everyone can create units
  assert.equal((await sam.get('/export/shelf-stickers.csv')).status, 200);

  // Sales role has no scan_update permission, so the PIN is refused on scan pages.
  const scan = client();
  await scan.get('/s/1');
  await scan.post('/s/1/pin', { pin: '7391' });
  assert.match((await scan.get('/s/1')).text, /not allowed to update stock/);
});

test('admin can edit and delete materials', async () => {
  await admin.get('/stock/1/edit');
  const e = await admin.post('/stock/1', { item_code: 'MAT-A', item_name: 'Material A2', unit_id: '1', qty: '10', min_qty: '2' });
  assert.equal(e.location, '/materials#stock');
  await admin.get('/materials');
  const d = await admin.post('/rolls/1/delete');
  assert.equal(d.location, '/materials#rolls');
  const after = await admin.get('/materials');
  assert.match(after.text, /Roll RL-00001 deleted/);
  assert.doesNotMatch(after.text, />RL-00001<\/a>/);
  assert.equal((await admin.get('/r/RL-00001')).status, 404);
});
