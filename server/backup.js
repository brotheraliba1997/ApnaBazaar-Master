// Makes a safe copy of the whole data folder (database + uploaded photos + seller documents), even while the server is running.
// Usage:  node server/backup.js [target-folder]      (default: backups/<date-time> next to the project)
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const dataDir = process.env.MP_DATA_DIR || path.join(__dirname, '..', 'data');
const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
const target = path.resolve(process.argv[2] || path.join(__dirname, '..', 'backups', stamp));
fs.mkdirSync(target, { recursive: true });

const out = path.join(target, 'marketplace.db');
if (fs.existsSync(out)) fs.rmSync(out);
const db = new DatabaseSync(path.join(dataDir, 'marketplace.db'));
db.exec(`VACUUM INTO '${out.replace(/'/g, "''")}'`); // consistent snapshot, no need to stop the server
db.close();
// secret.key unlocks the saved courier credentials, so it must travel with the backup
if (fs.existsSync(path.join(dataDir, 'secret.key'))) fs.copyFileSync(path.join(dataDir, 'secret.key'), path.join(target, 'secret.key'));
for (const dir of ['uploads', 'private']) if (fs.existsSync(path.join(dataDir, dir))) fs.cpSync(path.join(dataDir, dir), path.join(target, dir), { recursive: true });
console.log('Backup written to', target);
