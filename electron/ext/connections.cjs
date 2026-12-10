'use strict';
// Connection health & diagnostics across every source, Relay, Keychain/keyring, local bus, and MCP apps.
// `connections:summary` is fast and offline (safe for the top-bar status dot and Accounts banner);
// `connections:check` runs live checks (Relay APP_TOKEN + BOT_TOKEN, Claude auth status, Granola cache, CLI bins).
const fs = require('fs');
const hub = require('../hub.cjs');
const secrets = require('../secrets.cjs');
const util = require('../util.cjs');
const bus = require('../bus.cjs');
const granola = require('../sources/granola.cjs');
const grokbot = require('../sources/grokbot.cjs');
const relay = require('./relay.cjs');
const agentTools = require('./agenttools.cjs');

function busPort() {
  try { return fs.readFileSync(bus.PORT_FILE, 'utf8').trim() || null; } catch { return null; }
}

function summary() {
  const issues = [];
  let okCount = 0;
  const locked = secrets.lockedKeys();
  if (locked.length) {
    issues.push({
      id: 'secrets',
      kind: 'secrets',
      label: 'Saved keys locked',
      severity: 'error',
      detail: `${locked.length} saved token${locked.length === 1 ? '' : 's'} couldn't be read from your Keychain/keyring.`,
    });
  }

  const r = relay.status();
  if (r.active && r.lastSync && !r.lastSync.ok) {
    issues.push({
      id: 'relay',
      kind: 'relay',
      label: 'Switchboard Relay',
      severity: 'error',
      detail: r.lastSync.error || 'Relay sync failed',
    });
  } else if (r.enabled && r.tokenLocked) {
    issues.push({
      id: 'relay',
      kind: 'relay',
      label: 'Switchboard Relay',
      severity: 'error',
      detail: 'Relay app token is locked in your Keychain/keyring.',
    });
  } else if (r.active) {
    okCount++;
  }

  for (const a of hub.accounts()) {
    switch (a.kind) {
      case 'claude-code': {
        const auth = a.config && a.config.auth;
        if (auth && auth.loggedIn === false) {
          issues.push({
            id: a.id,
            kind: a.kind,
            label: a.label,
            severity: 'warn',
            detail: auth.cli === false ? 'Claude Code CLI not found' : 'Not signed in to Claude',
          });
        } else {
          okCount++;
        }
        break;
      }
      case 'gmail': {
        const key = `gmail:${a.id}:refresh`;
        if (!secrets.has(key)) {
          issues.push({ id: a.id, kind: a.kind, label: a.label, severity: 'warn', detail: 'Not connected to Google' });
        } else if (secrets.isLocked(key)) {
          issues.push({ id: a.id, kind: a.kind, label: a.label, severity: 'error', detail: 'Gmail token is locked in Keychain/keyring' });
        } else {
          okCount++;
        }
        break;
      }
      case 'granola': {
        const st = granola.status(a);
        if (!st.found) {
          issues.push({ id: a.id, kind: a.kind, label: a.label, severity: 'warn', detail: 'Granola cache file not found' });
        } else {
          okCount++;
        }
        break;
      }
      case 'cursor': {
        const key = `cursor:${a.id}:key`;
        if (!secrets.has(key)) {
          issues.push({ id: a.id, kind: a.kind, label: a.label, severity: 'warn', detail: 'Cursor API key not added' });
        } else if (secrets.isLocked(key)) {
          issues.push({ id: a.id, kind: a.kind, label: a.label, severity: 'error', detail: 'Cursor API key is locked' });
        } else {
          okCount++;
        }
        break;
      }
      case 'anthropic-api':
      case 'openai-compatible': {
        const key = `api:${a.id}:key`;
        if (!secrets.has(key)) {
          issues.push({ id: a.id, kind: a.kind, label: a.label, severity: 'warn', detail: 'API key not added' });
        } else if (secrets.isLocked(key)) {
          issues.push({ id: a.id, kind: a.kind, label: a.label, severity: 'error', detail: 'API key is locked' });
        } else {
          okCount++;
        }
        break;
      }
      case 'grok-bot': {
        if (grokbot.enabled()) {
          const st = grokbot.status();
          if (!st.installed) {
            issues.push({ id: a.id, kind: a.kind, label: a.label, severity: 'warn', detail: 'Grok Bot app not found on this computer' });
          } else {
            okCount++;
          }
        }
        break;
      }
      case 'codex': {
        const bin = (a.config && a.config.bin) || util.which('codex');
        if (!bin) {
          issues.push({ id: a.id, kind: a.kind, label: a.label, severity: 'warn', detail: 'Codex CLI not found' });
        } else {
          okCount++;
        }
        break;
      }
      default:
        okCount++;
        break;
    }
  }

  return {
    at: Date.now(),
    issues,
    okCount,
    lockedCount: locked.length,
    busPort: busPort(),
    sbReady: fs.existsSync(util.sbLauncher().sb),
    localMcp: agentTools.localMcpStatus(),
    relay: {
      active: r.active,
      enabled: r.enabled,
      url: r.url,
      hasToken: r.hasToken,
      hasBotToken: r.hasBotToken,
      lastSync: r.lastSync,
    },
  };
}

async function check() {
  await secrets.ready(4000);
  const items = [];
  const port = busPort();
  items.push({
    id: 'bus',
    label: 'Local Switchboard bus',
    ok: !!port && fs.existsSync(util.sbLauncher().sb),
    detail: port ? `Listening on 127.0.0.1:${port}` : 'Bus not running',
  });

  const r = relay.status();
  if (r.url && r.hasToken) {
    try {
      const t = await relay.handlers['relay:test']();
      const botOk = t.botToken === 'ok' || t.botToken === 'missing';
      const detail = t.botToken === 'ok'
        ? `Connected (${t.storage} storage, APP_TOKEN + BOT_TOKEN verified)`
        : t.botToken === 'missing'
          ? `Connected (${t.storage} storage; add BOT_TOKEN to auto-fill agent setup)`
          : (t.botError || `BOT_TOKEN check failed (${t.botToken})`);
      items.push({ id: 'relay', label: 'Switchboard Relay', ok: t.ok && botOk, detail, botToken: t.botToken });
    } catch (e) {
      items.push({ id: 'relay', label: 'Switchboard Relay', ok: false, detail: e.message });
    }
  }

  for (const a of hub.accounts()) {
    try {
      if (a.kind === 'claude-code') {
        const st = await hub.claudeStatus(a.id);
        items.push({
          id: a.id,
          label: a.label,
          ok: !!st.loggedIn,
          detail: st.loggedIn ? (st.email ? `Signed in as ${st.email}` : 'Signed in') : (st.cli ? 'Not signed in' : 'Claude CLI not found'),
        });
      } else if (a.kind === 'granola') {
        const st = granola.status(a);
        items.push({ id: a.id, label: a.label, ok: st.found, detail: st.found ? `${st.meetings} meetings (${st.name})` : 'Granola cache not found' });
      } else if (a.kind === 'gmail') {
        const has = secrets.has(`gmail:${a.id}:refresh`);
        const locked = secrets.isLocked(`gmail:${a.id}:refresh`);
        items.push({ id: a.id, label: a.label, ok: has && !locked, detail: locked ? 'Locked in Keychain/keyring' : has ? (a.config.email || 'Connected') : 'Not connected' });
      } else if (a.kind === 'codex') {
        const bin = (a.config && a.config.bin) || util.which('codex');
        items.push({ id: a.id, label: a.label, ok: !!bin, detail: bin ? 'Codex CLI found' : 'Codex CLI not found' });
      } else if (a.kind === 'grok-bot') {
        const st = grokbot.status();
        items.push({ id: a.id, label: a.label, ok: st.installed, detail: st.installed ? `${st.bots} bots` : 'Grok Bot app not found' });
      } else if (a.kind === 'cursor' || a.kind === 'anthropic-api' || a.kind === 'openai-compatible') {
        const key = a.kind === 'cursor' ? `cursor:${a.id}:key` : `api:${a.id}:key`;
        const has = secrets.has(key);
        const locked = secrets.isLocked(key);
        items.push({ id: a.id, label: a.label, ok: has && !locked, detail: locked ? 'Locked in Keychain/keyring' : has ? 'Key saved' : 'Key missing' });
      }
    } catch (e) {
      items.push({ id: a.id, label: a.label, ok: false, detail: e.message });
    }
  }

  return { at: Date.now(), items, summary: summary() };
}

module.exports = {
  summary,
  check,
  handlers: {
    'connections:summary': () => summary(),
    'connections:check': () => check(),
  },
  start({ send }) {
    let timer = null;
    const notify = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { try { send({ type: 'connections-changed', summary: summary() }); } catch {} }, 250);
    };
    hub.events.on('event', (ev) => {
      if (ev && ['account-saved', 'relay', 'auth', 'gmail-auth'].includes(ev.type)) notify();
    });
    secrets.onReady(() => notify());
  },
};
