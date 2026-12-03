// Encrypts courier API credentials before they are stored (AES-256-GCM).
// The key comes from the MP_SECRET_KEY environment variable, or from data/secret.key which is created on first use.
// Keep that key with your backups: without it, saved credentials cannot be read and must be typed in again.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { dataDir } = require('./db');

let key = null;
function getKey() {
  if (key) return key;
  if (process.env.MP_SECRET_KEY) key = crypto.createHash('sha256').update(process.env.MP_SECRET_KEY).digest();
  else {
    const file = path.join(dataDir, 'secret.key');
    if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
    key = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'hex');
  }
  return key;
}
const encrypt = (obj) => {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', getKey(), iv);
  const enc = Buffer.concat([c.update(JSON.stringify(obj || {}), 'utf8'), c.final()]);
  return 'v1:' + Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
};
const decrypt = (text) => {
  if (!text) return {};
  try {
    const b = Buffer.from(String(text).slice(3), 'base64'), d = crypto.createDecipheriv('aes-256-gcm', getKey(), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
  } catch { return {}; }          // wrong or missing key: treated as "no credentials saved"
};
module.exports = { encrypt, decrypt };
