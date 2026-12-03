# Wideformat Inventory

Inventory system for the wideformat print shop, so sales, the production manager and the wideformat
floor all see the same stock numbers. Live at **https://wideformat.anthnyjhn.com**.

Built and supported by **Condobolin IT Solutions**.

## What it does

| Area | What's there |
|---|---|
| **Dashboard** | Counts of items below minimum and running low, items that need attention, rolls running out (under the roll warning length, 5 m by default), reorder outlook, recent activity. |
| **Materials** | **Active rolls**: stock ID (generated, e.g. `RL-00001`), item code, item name, length (m), edit, delete. **Stock materials**: item code, item name, qty, min qty, unit, status, location, edit, delete. Search, *Low & below* / *Below min* filters, tick items to export just those stickers. |
| **Shelf sticker scan** `/s/<id>` | Mobile page opened from the shelf sticker QR. Asks for a PIN, then **Take out**, **Add stock** or **Count**. |
| **Roll tag scan** `/r/<stock id>` | Mobile page opened from the roll tag QR. Asks for a PIN, then shows the length for the printer's length tracking. **After printing** saves the new remaining length; **Load new roll** resets it to a full roll. |
| **Reorder planning** | Average use per week, days until the minimum is reached, a reorder-by date and a suggested order quantity, all from the last 90 days of scans. Also shows metres printed per roll material. |
| **Activity** | Every change: who, when, before → after, web or scan, with an optional job note. Filters and CSV export. |
| **Sticker exports** | CSV files for the DYMO LabelWriter 550 (see below). |
| **Settings** | Measurement units (anyone can create them), users and PINs, roles and permissions, system settings (site address, low-stock margin, roll warning length, how long a PIN stays unlocked, Condobolin IT Solutions contact details). |

### Stock status

* **Out of stock**: quantity is 0.
* **Below min**: quantity is under the minimum.
* **Low**: at the minimum, or within the warning margin above it (25 % by default, set in Settings → System).
* **In stock**: anything above that.

### Roles and permissions

Four roles are created to start with. Administrators can change them or add new ones in **Settings → Roles & permissions**.

| Role | Can do |
|---|---|
| Administrator | Everything |
| Production Manager | View, add, edit and delete rolls and stock, scan updates, exports, activity and reorder planning, units |
| Sales | View materials and dashboard, exports, activity and reorder planning, units |
| Wideformat Operator | View, add and edit rolls and stock, scan updates, exports, units |

### PINs

Each user sets a 4–8 digit **scan PIN** under *My account*, or an administrator sets it for them.
PINs are unique, so entering one identifies who made the change. After a PIN is entered, that phone
stays unlocked for 15 minutes (you can change this), so a print job's before and after scans don't
need the PIN twice. Tap **Done · Lock** to lock it straight away. Too many wrong PINs locks scanning
for 10 minutes.

## Printing stickers (DYMO LabelWriter 550)

* **Shelf stickers**: `item code, item name, min qty, QR code`
* **Roll tags**: `item code, item name, QR code`

The `QR code` column holds the URL the code must open, e.g. `https://wideformat.anthnyjhn.com/s/12`.
In DYMO Connect, build a label with text objects and a **QR Code** object, choose **Import data**,
pick the CSV and link each object to its column. One label prints per row. The **Sticker exports**
page has step-by-step instructions.

URLs are kept short (`/s/12`, `/r/RL-00003`) so the QR codes stay readable on small thermal labels.
Stickers keep working when an item's name or code is edited. Deleting an item makes its sticker
show "not in the system".

## Running it

Requires **Node.js 22.13 or newer**. It uses the SQLite built into Node, so there's no database server to install.

```bash
npm install
```

```bash
npm start
```

Open http://localhost:3000 and sign in as `admin` / `ChangeMe123!` (or whatever `ADMIN_USERNAME` /
`ADMIN_PASSWORD` were set to the first time it started). You'll be asked to change the password straight away.

Run the tests:

```bash
npm test
```

### Configuration

See `.env.example`. The important ones:

| Variable | Default | Notes |
|---|---|---|
| `PORT` | `3000` | |
| `BASE_URL` | `https://wideformat.anthnyjhn.com` | Address used in QR codes. Also editable in Settings → System. |
| `DB_PATH` | `./data/wideformat.db` | **Back this file up** (plus its `-wal` file, or use `sqlite3 .backup`). |
| `SESSION_SECRET` | generated and stored in the DB | Set it explicitly in production. |
| `NODE_ENV` | | Set `production` so cookies are only sent over HTTPS. |
| `TZ_DISPLAY` | `Australia/Sydney` | Time zone dates are shown in. |

## Deploying to wideformat.anthnyjhn.com

### Option A: Docker

```bash
docker build -t wideformat .
```

```bash
docker run -d --name wideformat --restart unless-stopped -p 127.0.0.1:3000:3000 -v wideformat-data:/data -e SESSION_SECRET="$(openssl rand -hex 32)" -e ADMIN_PASSWORD='choose-one' wideformat
```

### Option B: systemd

```ini
# /etc/systemd/system/wideformat.service
[Unit]
Description=Wideformat Inventory
After=network.target

[Service]
WorkingDirectory=/opt/wideformat
EnvironmentFile=/opt/wideformat/.env
ExecStart=/usr/bin/node --disable-warning=ExperimentalWarning server.js
Restart=always
User=wideformat

[Install]
WantedBy=multi-user.target
```

### Reverse proxy and HTTPS

Point a DNS `A` record for `wideformat` at the server, then put nginx (or Caddy) in front:

```nginx
server {
    server_name wideformat.anthnyjhn.com;
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

```bash
sudo certbot --nginx -d wideformat.anthnyjhn.com
```

With Caddy it's just `wideformat.anthnyjhn.com { reverse_proxy 127.0.0.1:3000 }`, and HTTPS is automatic.

## Project layout

```
server.js              Express app setup, security headers, sessions
src/db.js              SQLite schema, seed data, settings, audit log helper
src/permissions.js     Permission list and default roles
src/auth.js            Login/permission middleware, CSRF, rate limiting, scan PIN sessions
src/forecast.js        Usage-based reorder forecast
src/routes/            dashboard, materials, scan, exports, activity, settings, auth
views/                 EJS templates (views/scan = mobile QR pages)
public/                CSS, JS, logos
test/app.test.js       End-to-end tests
```

---

Built & supported by **Condobolin IT Solutions**. Add your phone, email and website under
**Settings → System → Support contact** and they'll appear in the footer, on the sign-in page and on every scan page.
