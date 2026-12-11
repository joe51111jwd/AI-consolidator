'use strict';
// Shared Switchboard backend runtime used by both Electron (electron/main.cjs) and the standalone
// Web App server (server/index.cjs). Keeps all IPC/RPC handlers, extensions, watchers, CLI/MCP
// installers, bus, and secret warming identical across desktop and browser modes.
const fs = require('fs');
const path = require('path');
const util = require('./util.cjs');
const db = require('./db.cjs');
const hub = require('./hub.cjs');
const bus = require('./bus.cjs');
const secrets = require('./secrets.cjs');
const claudeCode = require('./sources/claudeCode.cjs');

function createRuntime({
  mode = util.IS_ELECTRON ? 'electron' : 'web',
  send = () => {},
  openExternal = () => {},
  openPath = () => {},
  copyClipboard = () => {},
  pickFile = async () => null,
} = {}) {
  util.fixPath();
  db.open(process.env.SB_DB || undefined);

  const onHubEvent = (e) => send(e);
  hub.events.on('event', onHubEvent);

  // Watch session folders so the board updates live.
  let watchers = [];
  let pending = null;
  function watchSources() {
    for (const w of watchers) try { w.close(); } catch {}
    watchers = [];
    const dirs = [];
    for (const a of hub.accounts()) {
      if (a.kind === 'claude-code') dirs.push(path.join(claudeCode.configDir(a), 'projects'));
      if (a.kind === 'codex') dirs.push(path.join(util.expand(a.config.home || '~/.codex'), 'sessions'));
      if (a.kind === 'granola') dirs.push(require('./sources/granola.cjs').DEFAULT_DIR);
    }
    for (const d of dirs) {
      if (!util.exists(d)) continue;
      try {
        watchers.push(fs.watch(d, { recursive: true }, () => {
          clearTimeout(pending);
          pending = setTimeout(() => { hub.invalidate(); send({ type: 'entities-changed' }); }, 700);
        }));
      } catch {}
    }
  }

  // The `sb` command for terminals and agents: a shell script, or sb.cmd on Windows.
  // In Electron it runs with ELECTRON_RUN_AS_NODE=1; in Node web mode it uses Node directly.
  function installCli() {
    const target = util.sbLauncher().sb;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const cli = path.join(__dirname, 'cli', 'sb.cjs');
    const envWin = util.IS_ELECTRON ? 'set ELECTRON_RUN_AS_NODE=1\r\n' : '';
    const envPosix = util.IS_ELECTRON ? 'ELECTRON_RUN_AS_NODE=1 ' : '';
    if (util.IS_WIN) {
      fs.writeFileSync(target, `@echo off\r\n${envWin}"${process.execPath}" "${cli}" %*\r\n`);
      return target;
    }
    fs.writeFileSync(target, `#!/bin/sh\n${envPosix}exec "${process.execPath}" "${cli}" "$@"\n`, { mode: 0o755 });
    return target;
  }

  async function addMcpToAgents() {
    installCli();
    const sb = util.sbLauncher();
    const env = (flag, a) => Object.entries({ SB_FROM: `ac:${a.id}`, ...sb.env }).flatMap(([k, v]) => [flag, `${k}=${v}`]);
    const results = [];
    for (const a of hub.accounts()) {
      if (a.kind === 'claude-code') {
        const bin = a.config.bin || util.which('claude'); if (!bin) { results.push(`${a.label}: claude command not found`); continue; }
        const childEnv = claudeCode.childEnv(a);
        // Rewriting ~/.claude.json while sessions run is risky, so only touch it when the entry is missing or stale.
        const have = await util.run(bin, ['mcp', 'get', 'switchboard'], { env: childEnv }).catch(() => ({ code: 1, stdout: '' }));
        if (have.code === 0 && (have.stdout || '').includes(sb.command) && (have.stdout || '').includes(`ac:${a.id}`)) { results.push(`${a.label}: already added`); continue; }
        if (have.code === 0) await util.run(bin, ['mcp', 'remove', '--scope', 'user', 'switchboard'], { env: childEnv }).catch(() => {});
        const r = await util.run(bin, ['mcp', 'add', '--scope', 'user', 'switchboard', ...env('-e', a), '--', sb.command, ...sb.args], { env: childEnv });
        results.push(`${a.label}: ${r.code === 0 ? 'added' : util.truncate(r.stderr || r.stdout, 120)}`);
      }
      if (a.kind === 'codex') {
        const bin = (a.config && a.config.bin) || util.which('codex'); if (!bin) { results.push(`${a.label}: codex command not found`); continue; }
        const codexEnv = a.config && a.config.home ? { CODEX_HOME: util.expand(a.config.home) } : {};
        const r = await util.run(bin, ['mcp', 'add', 'switchboard', ...env('--env', a), '--', sb.command, ...sb.args], { env: codexEnv });
        results.push(`${a.label}: ${r.code === 0 ? 'added' : util.truncate(r.stderr || r.stdout, 120)}`);
      }
    }
    return { sb: sb.sb, results };
  }

  // macOS desktop opens Terminal with the command typed in; elsewhere (and in web mode) returns
  // the command so the UI copies/shows it.
  function openLoginTerminal(accountId) {
    const a = hub.account(accountId);
    if (!a || a.kind !== 'claude-code') return;
    const dir = claudeCode.configDir(a);
    fs.mkdirSync(dir, { recursive: true });
    if (util.IS_WIN) return `$env:CLAUDE_CONFIG_DIR='${dir.replace(/'/g, "''")}'; claude`;
    const cmd = `CLAUDE_CONFIG_DIR='${dir}' claude`;
    if (util.IS_MAC && mode === 'electron') {
      util.run('osascript', ['-e', `tell application "Terminal" to do script "${cmd.replace(/"/g, '\\"')}"`, '-e', 'tell application "Terminal" to activate']);
    }
    return cmd;
  }

  const handlers = {
    'app:mode': () => mode,
    'entities': (opts) => hub.entities(opts),
    'transcript': (id) => hub.transcriptFor(id),
    'prompt': (id, text, opts) => hub.prompt(id, text, opts),
    'runs': () => [...hub.runs.values()].filter((r) => Date.now() - r.startedAt < 3600000),
    'accounts': () => hub.accounts().map(hub.publicAccount),
    'account:save': (a) => { const id = hub.saveAccount(a); watchSources(); return id; },
    'account:delete': (id) => { hub.deleteAccount(id); watchSources(); },
    'account:login': (id) => openLoginTerminal(id),
    'account:test': (id) => hub.testAccount(id),
    'claude:status': (id) => hub.claudeStatus(id),
    'claude:login': (id, opts) => hub.claudeLogin(id, opts),
    'claude:loginCancel': (id) => hub.claudeLoginCancel(id),
    'claude:logout': (id) => hub.claudeLogout(id),
    'account:detect': () => ({ claude: claudeCode.detect() }),
    // Only looks around the computer while onboarding is open; every later launch skips the scan.
    'onboard:status': () => { const pending = require('./onboarding.cjs').pending(); return { pending, found: pending ? hub.onboardingFound() : [] }; },
    'onboard:finish': () => require('./onboarding.cjs').finish(),
    'gmail:connect': (id) => hub.gmailConnect(id),
    'gmail:connectCancel': (id) => hub.gmailConnectCancel(id),
    'gmail:importClientJson': async (rawJson) => {
      if (typeof rawJson === 'string' && rawJson.trim()) {
        return require('./sources/gmail.cjs').parseClientJson(rawJson);
      }
      const f = await pickFile([{ name: 'Google OAuth JSON', extensions: ['json'] }]);
      if (!f) return null;
      return require('./sources/gmail.cjs').parseClientJson(fs.readFileSync(f, 'utf8'));
    },
    'granola:status': (id) => require('./sources/granola.cjs').status(id ? hub.account(id) : { config: {} }),
    'granola:pickCache': () => pickFile([{ name: 'Granola Cache JSON', extensions: ['json'] }]),
    'board': () => hub.board(),
    'board:save': (nodes) => hub.saveBoard(nodes),
    'board:delete': (ids) => hub.deleteBoardNodes(ids),
    'edges': () => hub.edges(),
    'edge:save': (e) => hub.saveEdge(e),
    'edge:delete': (id) => hub.deleteEdge(id),
    'flows': (id) => hub.flowsFor(id),
    'flow:record': (s, t, text) => hub.recordFlow(s, t, text, 'drag'),
    'output:save': (o) => hub.saveOutput(o),
    'note:save': (n) => hub.saveNote(n),
    'entity:delete': (id) => hub.deleteEntity(id),
    'brain': () => hub.brain(),
    'brain:set': (t) => hub.setBrain(t),
    'brain:append': (t, from) => hub.appendBrain(t, from),
    'brain:path': () => hub.BRAIN,
    'clients': () => hub.clients(),
    'client:save': (c) => hub.saveClient(c),
    'due': () => hub.due(),
    'suggestions': () => hub.suggestions(),
    'usage': () => hub.usageSummary(),
    'chief': (q, opts) => hub.chief(q, opts),
    'chief:history': () => hub.chiefHistory(),
    'settings:get': (k, d) => db.getSetting(k, d),
    'settings:set': (k, v) => db.setSetting(k, v),
    'cli:install': () => installCli(),
    'mcp:install': () => addMcpToAgents(),
    'bus:info': () => ({ tokenFile: bus.TOKEN_FILE, port: (() => { try { return fs.readFileSync(bus.PORT_FILE, 'utf8'); } catch { return null; } })() }),
    'open:external': (url) => openExternal(url),
    'open:path': (p) => openPath(p),
    'clipboard': (t) => copyClipboard(t),
    'secrets:where': () => secrets.where(),
    'secrets:retry': async () => {
      await secrets.warm();
      hub.invalidate();
      send({ type: 'entities-changed' });
      return { locked: secrets.lockedKeys() };
    },
  };

  // Feature modules in electron/ext/*.cjs each export { handlers, start? } and plug in here.
  const extDir = path.join(__dirname, 'ext');
  const exts = fs.existsSync(extDir)
    ? fs.readdirSync(extDir).filter((f) => f.endsWith('.cjs')).sort().map((f) => {
      try { return require(path.join(extDir, f)); } catch (e) { console.error(`ext ${f} failed to load:`, e.message); return {}; }
    })
    : [];
  for (const x of exts) Object.assign(handlers, x.handlers || {});

  let busServer = null;
  let refreshTimer = null;

  function start({ busPort = Number(process.env.SB_PORT || 47821), startExtensions = true } = {}) {
    const unreadable = mode === 'web'
      ? "Some saved sign-ins couldn't be decrypted with this server's encryption key. Sign in again or re-enter them in Settings → Accounts."
      : util.IS_MAC
        ? "Switchboard couldn't read your saved sign-ins. Allow it in the Keychain prompt; it will try again in a minute."
        : "Switchboard couldn't read your saved sign-ins. It will try again in a minute; if it keeps happening, unlock your keyring or sign in again in Settings.";
    secrets.onUnreadable(() => send({ type: 'toast', text: unreadable }));
    secrets.warm().then(() => { hub.invalidate(); send({ type: 'entities-changed' }); }).catch((e) => console.error('secrets:', e.message));
    hub.firstRunSetup();
    busServer = bus.start(busPort);
    try { installCli(); } catch {}
    watchSources();
    if (startExtensions) {
      for (const x of exts) { try { x.start && x.start({ hub, db, send }); } catch (e) { console.error('ext start', e.message); } }
    }
    refreshTimer = setInterval(() => { hub.invalidate(); send({ type: 'entities-changed' }); }, 30000);
    if (refreshTimer.unref) refreshTimer.unref();
  }

  function startExtensionsOnly() {
    for (const x of exts) { try { x.start && x.start({ hub, db, send }); } catch (e) { console.error('ext start', e.message); } }
  }

  async function shutdown() {
    hub.events.off('event', onHubEvent);
    clearInterval(refreshTimer);
    clearTimeout(pending);
    for (const w of watchers) try { w.close(); } catch {}
    watchers = [];
    try { require('./ext/preview.cjs').stopWebPreview(); } catch {}
    await secrets.flush().catch(() => {});
    if (busServer) {
      await new Promise((r) => { try { busServer.close(() => r()); } catch { r(); } });
      busServer = null;
    }
  }

  return {
    handlers,
    exts,
    start,
    startExtensionsOnly,
    shutdown,
    watchSources,
    installCli,
    addMcpToAgents,
    hub,
    db,
    bus,
    secrets,
  };
}

module.exports = { createRuntime };
