'use strict';
const { app, BrowserWindow, ipcMain, shell, nativeTheme, Menu } = require('electron');
// Preview mode (SB_PREVIEW=1 or --preview): sample data in its own home folder, stub CLIs, no real
// Claude/Grok/Google. Must run before util.cjs, which reads HOME when it loads.
if (process.env.SB_PREVIEW === '1' || process.argv.includes('--preview')) require('../scripts/preview-data/preview-env.cjs').enter(app);
// macOS ignores $HOME for Electron's profile folder, so tests and sandboxes pass their own.
if (process.env.SB_USER_DATA) app.setPath('userData', process.env.SB_USER_DATA);
// Opening Switchboard again on Linux or Windows brings the open window forward instead of starting a
// second copy on the same database and port (macOS does this by itself). One lock per profile folder.
if (process.platform !== 'darwin' && !app.requestSingleInstanceLock()) {
  console.log('Switchboard is already open; bringing its window forward.');
  app.quit();
  return;
}
const fs = require('fs');
const path = require('path');
const util = require('./util.cjs');

// Linux on a desktop whose keyring isn't running: use Chromium's built-in key (decided before the app
// is ready, when Chromium picks where keys go), so sign-ins can still be saved. See keyringMissing.
if (process.platform === 'linux' && !app.commandLine.hasSwitch('password-store') && util.keyringMissing()) app.commandLine.appendSwitch('password-store', 'basic');
// Windows shows notifications only for an app whose ID matches its Start menu shortcut, which the
// installer gives build.appId from package.json (electron-builder leaves `build` out of the app's copy).
if (util.IS_WIN) app.setAppUserModelId('com.switchboard.desktop');

let win;
const isDev = !!process.env.SB_DEV;

// macOS: the board runs under the traffic lights (hiddenInset). Linux and Windows: the normal window
// frame, with the menu bar hidden until Alt is pressed (the app has its own top bar).
const chrome = util.IS_MAC ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 16, y: 18 } } : { autoHideMenuBar: true };

function createWindow() {
  win = new BrowserWindow({
    width: 1480, height: 940, minWidth: 980, minHeight: 640,
    title: `Switchboard v${app.getVersion().split('.').slice(0, 2).join('.')}`, backgroundColor: '#FFFFFF',
    ...chrome,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: false, nodeIntegration: false },
  });
  if (isDev) win.loadURL('http://localhost:5173');
  else win.loadFile(path.join(__dirname, '..', 'dist-renderer', 'index.html'));
  if (process.env.SB_LOG) {
    win.webContents.on('console-message', (e) => console.log('[renderer]', e.level || '', e.message));
    win.webContents.on('did-fail-load', (_e, code, desc, url) => console.log('[load failed]', code, desc, url));
    win.webContents.on('render-process-gone', (_e, d) => console.log('[renderer gone]', d.reason));
  }
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:') && !url.startsWith('http://localhost:5173')) { e.preventDefault(); shell.openExternal(url); } });
  if (process.env.SB_SCREENSHOT) {
    win.webContents.once('did-finish-load', () => setTimeout(async () => {
      const shots = process.env.SB_SCREENSHOT.split(',');
      for (let i = 0; i < shots.length; i++) {
        if (i > 0) { await win.webContents.executeJavaScript(`window.__sbScene && window.__sbScene(${i})`); await new Promise((r) => setTimeout(r, 1800)); }
        const img = await win.webContents.capturePage();
        fs.writeFileSync(shots[i], img.toPNG());
      }
      app.quit();
    }, Number(process.env.SB_SCREENSHOT_DELAY || 4000)));
  }
}

const send = (e) => { if (win && !win.isDestroyed()) win.webContents.send('sb:event', e); };

async function pickFile(filters) {
  const { dialog } = require('electron');
  const w = BrowserWindow.getFocusedWindow() || win || BrowserWindow.getAllWindows()[0];
  const r = await dialog.showOpenDialog(w, { properties: ['openFile'], filters });
  return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
}

const runtime = require('./runtime.cjs').createRuntime({
  mode: 'electron',
  send,
  openExternal: (url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); },
  openPath: (p) => shell.openPath(p),
  copyClipboard: (t) => require('electron').clipboard.writeText(t),
  pickFile,
});

for (const [ch, fn] of Object.entries(runtime.handlers)) {
  ipcMain.handle('sb:' + ch, async (_e, ...args) => {
    try { return { ok: true, value: await fn(...args) }; } catch (err) { return { ok: false, error: err.message }; }
  });
}

app.whenReady().then(() => {
  nativeTheme.themeSource = 'light';
  // macOS always has the Keychain and Windows DPAPI. On Linux without a desktop keyring (no GNOME
  // Keyring or KWallet running) fall back to Electron's built-in key, so sign-ins can still be saved.
  const { safeStorage } = require('electron');
  if (process.platform === 'linux' && !safeStorage.isEncryptionAvailable()) safeStorage.setUsePlainTextEncryption(true);
  runtime.start({ startExtensions: false });
  const viewMenu = { label: 'View', submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'togglefullscreen' }] };
  // Linux and Windows get the same short menu instead of Electron's default one, whose Ctrl+W would
  // close the board.
  Menu.setApplicationMenu(Menu.buildFromTemplate(util.IS_MAC
    ? [{ role: 'appMenu' }, { role: 'editMenu' }, viewMenu, { role: 'windowMenu' }]
    : [{ role: 'editMenu' }, viewMenu, { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'quit' }] }]));
  createWindow();
  // Extensions start after createWindow() so ext/preview.cjs can set the window title cleanly.
  runtime.startExtensionsOnly();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  app.on('second-instance', () => { if (!win || win.isDestroyed()) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
// A token saved a moment ago may still be encrypting: let it reach the database before quitting.
let flushed = false;
app.on('before-quit', (e) => {
  if (flushed) return;
  e.preventDefault();
  flushed = true;
  runtime.shutdown().finally(() => app.quit());
});
