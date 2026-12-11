'use strict';
// Folders for the New chat sheet and settings: recent project folders, native Electron picker,
// and a clean server-side directory browser for web mode.
const fs = require('fs');
const path = require('path');
const os = require('os');
const hub = require('../hub.cjs');
const { expand, exists, IS_ELECTRON } = require('../util.cjs');

const WEEK = 7 * 86400000;

async function recent() {
  const since = Date.now() - WEEK;
  const home = os.homedir();
  const by = new Map();
  for (const e of await hub.entities()) {
    const cwd = e.kind === 'session' && e.meta && e.meta.cwd;
    if (!cwd || cwd === home || e.meta.noise || e.meta.category === 'desktop' || e.updatedAt < since) continue;
    by.set(cwd, Math.max(by.get(cwd) || 0, e.updatedAt));
  }
  return [...by].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([p, lastUsed]) => ({ path: p, name: path.basename(p), lastUsed }));
}

async function pick() {
  if (!IS_ELECTRON) return null;
  const { dialog, BrowserWindow } = require('electron');
  const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  const p = r.filePaths[0];
  return { path: p, name: path.basename(p), lastUsed: Date.now() };
}

async function browse(dirPath, opts = {}) {
  const home = os.homedir();
  const showFiles = !!opts.files;
  const exts = Array.isArray(opts.ext) ? opts.ext.map((x) => String(x).toLowerCase()) : null;
  const showHidden = !!opts.hidden;
  let target = dirPath ? path.resolve(expand(String(dirPath))) : home;
  try {
    const st = fs.statSync(target);
    if (!st.isDirectory()) target = path.dirname(target);
  } catch {
    target = home;
  }
  const entries = [];
  let error = null;
  try {
    for (const d of fs.readdirSync(target, { withFileTypes: true })) {
      if (!showHidden && d.name.startsWith('.') && !d.name.startsWith('.claude') && !d.name.startsWith('.codex')) continue;
      const full = path.join(target, d.name);
      const isDir = d.isDirectory();
      if (!isDir) {
        if (!showFiles) continue;
        if (exts && exts.length && !exts.some((ext) => d.name.toLowerCase().endsWith(ext))) continue;
      }
      entries.push({ name: d.name, path: full, isDir });
    }
    entries.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));
  } catch (e) {
    error = e.message;
  }
  const parent = path.dirname(target);
  const quick = [{ name: 'Home', path: home }];
  for (const cand of ['Desktop', 'Documents', 'Projects', 'Code', 'Developer', 'workspace']) {
    const p = path.join(home, cand);
    if (exists(p)) quick.push({ name: cand, path: p });
  }
  return {
    dir: target,
    parent: parent !== target ? parent : null,
    entries: entries.slice(0, 400),
    quick,
    recent: await recent().catch(() => []),
    error,
  };
}

function mkdir(parentDir, name) {
  const clean = String(name || '').trim();
  if (!clean || clean === '.' || clean === '..' || /[\\/\0]/.test(clean)) throw new Error('Enter a valid folder name');
  const base = path.resolve(expand(String(parentDir || os.homedir())));
  const next = path.join(base, clean);
  fs.mkdirSync(next, { recursive: true });
  return { path: next, name: path.basename(next), lastUsed: Date.now() };
}

module.exports = { handlers: { 'folders:recent': recent, 'folders:pick': pick, 'folders:browse': browse, 'folders:mkdir': mkdir } };
