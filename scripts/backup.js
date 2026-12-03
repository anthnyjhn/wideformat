'use strict';
// Consistent online backup of the database, safe while the app is running.
// Usage (Docker): docker compose exec wideformat node scripts/backup.js
// Keeps the newest 14 backups in <db folder>/backups.
const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

const dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'wideformat.db');
const dir = path.join(path.dirname(dbPath), 'backups');
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, `wideformat-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.db`);

const db = new DatabaseSync(dbPath);
db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
db.close();
console.log(`Backup written: ${file}`);

const old = fs.readdirSync(dir).filter((f) => f.endsWith('.db')).sort().reverse().slice(14);
old.forEach((f) => fs.unlinkSync(path.join(dir, f)));
