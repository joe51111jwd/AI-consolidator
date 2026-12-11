'use strict';
// Preview mode: open a second copy of the app on sample data (scripts/preview-data) so the owner's
// real data stays untouched, and keep the preview's "running" chats looking live.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const util = require('../util.cjs');

const isPreview = process.env.SB_PREVIEW === '1';
const TITLE = 'Switchboard — Preview (sample data)';
let webPreviewChild = null;
let webPreviewUrl = null;
let webPreviewStarting = null;

function openElectronPreview() {
  const { app } = require('electron');
  const args = [...(app.isPackaged ? [] : [app.getAppPath()]), '--preview'];
  const env = { ...process.env, SB_PREVIEW: '1' };
  delete env.SB_USER_DATA; delete env.SB_DB; delete env.SB_PORT;
  const child = spawn(process.execPath, args, { env, detached: true, stdio: 'ignore' });
  child.unref();
  return true;
}

function openWebPreview() {
  if (webPreviewChild && !webPreviewChild.killed && webPreviewUrl) return Promise.resolve({ ok: true, url: webPreviewUrl });
  if (webPreviewStarting) return webPreviewStarting;
  webPreviewStarting = new Promise((resolve, reject) => {
    const serverScript = path.join(__dirname, '..', '..', 'server', 'index.cjs');
    const host = process.env.SB_WEB_HOST || '127.0.0.1';
    const env = { ...process.env, SB_PREVIEW: '1', SB_WEB_HOST: host, SB_WEB_PORT: '0' };
    delete env.SB_USER_DATA; delete env.SB_DB; delete env.SB_PORT; delete env.SB_DATA_DIR; delete env.PORT;
    const child = spawn(process.execPath, [serverScript, '--preview', '--port', '0', '--host', host], {
      env, stdio: ['ignore', 'pipe', 'pipe'],
    });
    webPreviewChild = child;
    let buf = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch {}
      reject(new Error('Preview server took too long to start'));
    }, 15000);
    const onOut = (chunk) => {
      buf += String(chunk);
      const m = buf.match(/SB_WEB_READY=(\S+)/);
      if (m && !settled) {
        settled = true;
        clearTimeout(timer);
        webPreviewUrl = m[1];
        resolve({ ok: true, url: webPreviewUrl });
      }
    };
    child.stdout.on('data', onOut);
    child.stderr.on('data', onOut);
    child.on('exit', () => {
      if (webPreviewChild === child) { webPreviewChild = null; webPreviewUrl = null; }
      if (!settled) { settled = true; clearTimeout(timer); reject(new Error('Preview server exited before starting')); }
    });
  }).finally(() => { webPreviewStarting = null; });
  return webPreviewStarting;
}

function openPreview() {
  return util.IS_ELECTRON ? openElectronPreview() : openWebPreview();
}

function stopWebPreview() {
  if (webPreviewChild && !webPreviewChild.killed) {
    try { webPreviewChild.kill('SIGTERM'); } catch {}
  }
  webPreviewChild = null;
  webPreviewUrl = null;
}

function keepAlive() {
  let files = [];
  try { files = JSON.parse(fs.readFileSync(path.join(util.APP_DIR, 'preview-running.json'), 'utf8')); } catch { return; }
  const touch = () => { const t = Date.now() / 1000; for (const f of files) try { fs.utimesSync(f, t, t); } catch {} };
  touch();
  const t = setInterval(touch, 30000);
  if (t.unref) t.unref();
}

function start() {
  if (!isPreview) return;
  if (util.IS_ELECTRON) {
    const { BrowserWindow } = require('electron');
    for (const w of BrowserWindow.getAllWindows()) {
      w.setTitle(TITLE);
      w.on('page-title-updated', (e) => { e.preventDefault(); w.setTitle(TITLE); });
    }
  }
  keepAlive();
}

module.exports = {
  handlers: {
    'preview:open': () => openPreview(),
    'app:isPreview': () => isPreview,
  },
  start,
  stopWebPreview,
};
