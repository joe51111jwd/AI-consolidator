'use strict';
// API keys and tokens, encrypted at rest.
// - Inside Electron: uses safeStorage (macOS Keychain, Windows DPAPI, Linux keyring / basic key).
// - In standalone Node / Web mode: uses AES-256-GCM with SB_SECRET_KEY or an owner-only key file
//   under APP_DIR/secrets.key (0o600), prefixed with SBGCM1\0 so blobs never collide with safeStorage.
// Values never leave the server/main process; the UI only learns whether a key is set.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const db = require('./db.cjs');
const { APP_DIR, IS_ELECTRON } = require('./util.cjs');

const GCM_MAGIC = Buffer.from('SBGCM1\0', 'ascii');
const KEY_FILE = () => path.join(APP_DIR, 'secrets.key');

function getSafeStorage() {
  if (!IS_ELECTRON) return null;
  try { return require('electron').safeStorage || null; } catch { return null; }
}

let cachedNodeKey = null;
function nodeMasterKey({ create = false } = {}) {
  if (process.env.SB_SECRET_KEY) {
    return crypto.createHash('sha256').update(String(process.env.SB_SECRET_KEY), 'utf8').digest();
  }
  if (cachedNodeKey) return cachedNodeKey;
  const f = KEY_FILE();
  if (fs.existsSync(f)) {
    const raw = fs.readFileSync(f);
    if (raw.length === 32) { cachedNodeKey = raw; return raw; }
    cachedNodeKey = crypto.createHash('sha256').update(raw).digest();
    return cachedNodeKey;
  }
  if (!create) return null;
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const key = crypto.randomBytes(32);
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, key, { mode: 0o600 });
  fs.renameSync(tmp, f);
  try { fs.chmodSync(f, 0o600); } catch {}
  cachedNodeKey = key;
  return key;
}

function isGcmBlob(buf) {
  return Buffer.isBuffer(buf) && buf.length > GCM_MAGIC.length + 28 && buf.subarray(0, GCM_MAGIC.length).equals(GCM_MAGIC);
}

function encryptGcm(plaintext) {
  const key = nodeMasterKey({ create: true });
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([GCM_MAGIC, iv, tag, enc]);
}

function decryptGcm(buf) {
  const key = nodeMasterKey({ create: false });
  if (!key) throw new Error('Server encryption key file not found');
  const off = GCM_MAGIC.length;
  const iv = buf.subarray(off, off + 12);
  const tag = buf.subarray(off + 12, off + 28);
  const data = buf.subarray(off + 28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

const cache = new Map();
const unread = new Set();   // keys saved in the db that couldn't be decrypted yet
const writes = new Set();   // saves still being encrypted, so quitting can wait for them
const readyListeners = new Set();
const RETRY_MS = 60000;
let warming = null;
let lastWarm = 0;
let onLocked = () => {};
const UNAVAILABLE = {
  darwin: 'Keychain encryption is not available',
  win32: 'Windows encryption is not available',
}[process.platform] || 'No keyring is available to encrypt it. Start GNOME Keyring or KWallet, or open Switchboard with --password-store=basic.';

async function decryptAll() {
  const ss = getSafeStorage();
  for (const r of db.all('SELECT key, value FROM secrets')) {
    if (cache.has(r.key)) { unread.delete(r.key); continue; }
    const buf = Buffer.from(r.value);
    try {
      if (isGcmBlob(buf)) {
        cache.set(r.key, decryptGcm(buf));
        unread.delete(r.key);
      } else if (ss) {
        cache.set(r.key, (await ss.decryptStringAsync(buf)).result);
        unread.delete(r.key);
      } else {
        unread.add(r.key);
      }
    } catch {
      unread.add(r.key);
    }
  }
  lastWarm = Date.now();
  if (unread.size) onLocked([...unread]);
  for (const fn of readyListeners) { try { fn({ unlocked: cache.size, locked: [...unread] }); } catch {} }
}

function warm() {
  if (!warming) warming = decryptAll().finally(() => { warming = null; });
  return warming;
}

// Wait for an in-flight warm() (bounded, so a blocked macOS Keychain prompt never hangs the app).
function ready(ms = 4000) {
  if (!warming) return Promise.resolve();
  return Promise.race([warming.catch(() => {}), new Promise((r) => setTimeout(r, ms))]);
}

function onReady(fn) {
  readyListeners.add(fn);
  return () => readyListeners.delete(fn);
}

// Called when saved sign-ins can't be read (the Keychain prompt was denied or dismissed).
function onUnreadable(fn) { onLocked = fn; }

function set(key, value) {
  if (!value) { cache.delete(key); unread.delete(key); db.exec('DELETE FROM secrets WHERE key = ?', key); return Promise.resolve(); }
  const v = String(value);
  const ss = getSafeStorage();
  if (!ss) {
    const enc = encryptGcm(v);
    cache.set(key, v);
    unread.delete(key);
    db.exec('INSERT INTO secrets(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, enc);
    return Promise.resolve();
  }
  if (!ss.isEncryptionAvailable()) throw new Error(UNAVAILABLE);
  cache.set(key, v);
  unread.delete(key);
  const p = ss.encryptStringAsync(v)
    .then((enc) => { if (cache.get(key) === v) db.exec('INSERT INTO secrets(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, enc); })
    .catch((e) => console.error('secrets: could not save', key, e.message))
    .finally(() => writes.delete(p));
  writes.add(p);
  return p;
}

// Null while a secret hasn't been read yet. A secret the Keychain refused is tried again (at most
// once a minute) the next time something asks for it.
function get(key) {
  if (cache.has(key)) return cache.get(key);
  if (unread.has(key) && Date.now() - lastWarm > RETRY_MS) warm().catch(() => {});
  return null;
}
function has(key) { return cache.has(key) || !!db.get('SELECT 1 AS x FROM secrets WHERE key = ?', key); }
function isLocked(key) { return unread.has(key) || (has(key) && !cache.has(key)); }
function lockedKeys() { return [...unread]; }

// Where saved keys are kept, in words for Settings.
function where() {
  const ss = getSafeStorage();
  if (!ss) {
    return process.env.SB_SECRET_KEY
      ? 'Keys stay encrypted on this server using SB_SECRET_KEY (AES-256-GCM).'
      : 'Keys stay encrypted on this server (AES-256-GCM key file, owner-only permissions).';
  }
  if (process.platform === 'darwin') return 'Keys stay encrypted in your Keychain.';
  if (process.platform === 'win32') return 'Keys stay encrypted with your Windows sign-in.';
  let backend = 'unknown';
  try { backend = ss.getSelectedStorageBackend(); } catch {}
  return backend === 'basic_text'
    ? 'Keys are saved on this computer. No system keyring was found, so they are only lightly encrypted.'
    : 'Keys stay encrypted in your system keyring.';
}

// Resolves once every save in flight is written (bounded, so quitting never hangs).
function flush(ms = 3000) {
  if (!writes.size) return Promise.resolve();
  return Promise.race([Promise.allSettled([...writes]), new Promise((r) => setTimeout(r, ms))]);
}

module.exports = { set, get, has, isLocked, lockedKeys, warm, ready, onReady, flush, onUnreadable, where, _test: { encryptGcm, decryptGcm, isGcmBlob } };
