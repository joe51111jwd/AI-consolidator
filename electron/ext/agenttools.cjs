'use strict';
// "Let agents use Switchboard": registers the Switchboard MCP tools (the sb command) in every
// Claude account folder and Codex on startup, so agents can see cards, send work and add to the
// shared brain. Setting 'autoAgentTools' (default on). Idempotent: an account that already has the
// right entry is left alone, so startup normally runs no commands at all.
const fs = require('fs');
const path = require('path');
const util = require('../util.cjs');
const claudeCode = require('../sources/claudeCode.cjs');

let ctx = null;
let last = { at: 0, results: [] };
let chain = Promise.resolve();

const sbPath = () => util.sbLauncher().sb;
const isOn = () => ctx.db.getSetting('autoAgentTools', true) !== false;

function claudeEntry(a) {
  const dir = claudeCode.configDir(a);
  const def = path.resolve(dir) === path.resolve(path.join(util.HOME, '.claude'));
  try {
    const j = JSON.parse(fs.readFileSync(def ? path.join(util.HOME, '.claude.json') : path.join(dir, '.claude.json'), 'utf8'));
    return (j.mcpServers && j.mcpServers.switchboard) || null;
  } catch { return null; }
}
const sameArgs = (x, y) => JSON.stringify(x || []) === JSON.stringify(y);
const claudeOk = (s, a, sb) => !!s && s.command === sb.command && sameArgs(s.args, sb.args) && (s.env || {}).SB_FROM === `ac:${a.id}`;
function codexConfig(a) {
  try { return fs.readFileSync(path.join(util.expand(a.config.home || '~/.codex'), 'config.toml'), 'utf8'); } catch { return ''; }
}
const codexHasAny = (t) => /\[mcp_servers\.switchboard\]/.test(t);
// config.toml writes the path as a TOML string, which escapes backslashes the way JSON does.
const codexOk = (t, a, sb) => codexHasAny(t) && t.includes(JSON.stringify(sb.command).slice(1, -1)) && t.includes(`ac:${a.id}`);
// `-e KEY=value` flags for this account's entry: who is asking, plus what the launcher needs.
const envFlags = (flag, a, sb) => Object.entries({ SB_FROM: `ac:${a.id}`, ...sb.env }).flatMap(([k, v]) => [flag, `${k}=${v}`]);

const fail = (e) => ({ code: 1, stderr: e.message });
const said = (r) => (r.code === 0 ? 'added' : util.truncate(r.stderr || r.stdout, 120));

// Never touches a config that is already right, and only removes an entry when one is there and
// differs (the CLIs refuse to add over it). If the add then fails, the old entry is put back, so
// a failed update never leaves an account without the server.
async function applyClaude(a, on, sb) {
  const bin = a.config.bin || util.which('claude'); if (!bin) return `${a.label}: claude command not found`;
  const env = claudeCode.childEnv(a);
  const cur = claudeEntry(a);
  if (!on) {
    if (cur) await util.run(bin, ['mcp', 'remove', '--scope', 'user', 'switchboard'], { env }).catch(() => {});
    return `${a.label}: removed`;
  }
  if (claudeOk(cur, a, sb)) return `${a.label}: ready`;
  if (cur) await util.run(bin, ['mcp', 'remove', '--scope', 'user', 'switchboard'], { env }).catch(() => {});
  const r = await util.run(bin, ['mcp', 'add', '--scope', 'user', 'switchboard', ...envFlags('-e', a, sb), '--', sb.command, ...sb.args], { env }).catch(fail);
  if (r.code !== 0 && cur) await util.run(bin, ['mcp', 'add-json', '--scope', 'user', 'switchboard', JSON.stringify(cur)], { env }).catch(() => {});
  return `${a.label}: ${said(r)}`;
}

function codexEnv(a) {
  return a && a.config && a.config.home ? { CODEX_HOME: util.expand(a.config.home) } : {};
}

async function applyCodex(a, on, sb) {
  const bin = (a.config && a.config.bin) || util.which('codex'); if (!bin) return `${a.label}: codex command not found`;
  const env = codexEnv(a);
  const t = codexConfig(a);
  if (!on) {
    if (codexHasAny(t)) await util.run(bin, ['mcp', 'remove', 'switchboard'], { env }).catch(() => {});
    return `${a.label}: removed`;
  }
  if (codexOk(t, a, sb)) return `${a.label}: ready`;
  if (codexHasAny(t)) await util.run(bin, ['mcp', 'remove', 'switchboard'], { env }).catch(() => {});
  const r = await util.run(bin, ['mcp', 'add', 'switchboard', ...envFlags('--env', a, sb), '--', sb.command, ...sb.args], { env }).catch(fail);
  return `${a.label}: ${said(r)}`;
}

async function apply(on) {
  const sb = util.sbLauncher();
  const results = [];
  for (const a of ctx.hub.accounts()) {
    if (a.kind === 'claude-code') results.push(await applyClaude(a, on, sb));
    if (a.kind === 'codex') results.push(await applyCodex(a, on, sb));
  }
  last = { at: Date.now(), results };
  return last;
}

function queue(on) {
  const job = chain.then(() => apply(on));
  chain = job.catch(() => {});
  return job;
}

// ---------- 1-click local MCP setup for Claude Desktop & Cursor ----------
// Lets desktop apps on this computer connect to Switchboard's local `sb` MCP server in one click,
// with zero Vercel/Relay deployment required, while preserving every other entry in their JSON file.
function mergeMcpJson(raw, key, entry) {
  let obj = {};
  if (raw && String(raw).trim()) {
    const parsed = JSON.parse(String(raw));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Existing MCP config file is not a JSON object.');
    }
    obj = parsed;
  }
  const servers = obj.mcpServers && typeof obj.mcpServers === 'object' && !Array.isArray(obj.mcpServers)
    ? { ...obj.mcpServers }
    : {};
  servers[key] = entry;
  return JSON.stringify({ ...obj, mcpServers: servers }, null, 2) + '\n';
}

function removeMcpJson(raw, key) {
  if (!raw || !String(raw).trim()) return null;
  const parsed = JSON.parse(String(raw));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  if (!parsed.mcpServers || typeof parsed.mcpServers !== 'object' || !(key in parsed.mcpServers)) return null;
  const servers = { ...parsed.mcpServers };
  delete servers[key];
  return JSON.stringify({ ...parsed, mcpServers: servers }, null, 2) + '\n';
}

function atomicWrite(filePath, content, { privateMode = false } = {}) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const existed = fs.existsSync(filePath);
  const tmp = `${filePath}.sb-tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, content, !existed && privateMode ? { mode: 0o600 } : undefined);
  fs.renameSync(tmp, filePath);
}

function localTargets() {
  const claudeDir = path.join(util.appDataDir(), 'Claude');
  const cursorDir = path.join(util.HOME, '.cursor');
  return {
    'claude-desktop': {
      id: 'claude-desktop',
      label: 'Claude Desktop',
      configPath: path.join(claudeDir, 'claude_desktop_config.json'),
      detected: fs.existsSync(claudeDir) || (util.IS_MAC && fs.existsSync('/Applications/Claude.app')),
      supportsRelay: false,
      note: 'Restart Claude Desktop after connecting to load Switchboard tools.',
    },
    cursor: {
      id: 'cursor',
      label: 'Cursor',
      configPath: path.join(cursorDir, 'mcp.json'),
      detected: fs.existsSync(cursorDir) || (util.IS_MAC && fs.existsSync('/Applications/Cursor.app')) || !!util.which('cursor'),
      supportsRelay: true,
      note: 'Reload Cursor (or open Settings → MCP) to pick up the change.',
    },
  };
}

function readServers(filePath) {
  try {
    const j = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return (j && j.mcpServers && typeof j.mcpServers === 'object') ? j.mcpServers : {};
  } catch { return {}; }
}

function localMcpStatus() {
  const sb = util.sbLauncher();
  const out = {};
  for (const [id, t] of Object.entries(localTargets())) {
    const servers = readServers(t.configPath);
    const loc = servers.switchboard;
    const rel = servers['switchboard-relay'];
    const installedLocal = !!(loc && loc.command === sb.command && sameArgs(loc.args, sb.args));
    const staleLocal = !!(loc && !installedLocal && (String(loc.command || '').includes('sb') || (Array.isArray(loc.args) && loc.args.some((x) => String(x).includes('sb.cjs')))));
    const installedRelay = !!(rel && typeof rel.url === 'string' && rel.url.includes('/mcp'));
    out[id] = {
      id: t.id,
      label: t.label,
      configPath: t.configPath,
      detected: t.detected,
      supportsRelay: t.supportsRelay,
      installedLocal,
      staleLocal,
      installedRelay,
      note: t.note,
    };
  }
  return out;
}

async function installLocalMcp(targetId, { mode = 'local' } = {}) {
  const t = localTargets()[targetId];
  if (!t) throw new Error(`Unknown app "${targetId}"`);
  let raw = '';
  try { raw = fs.readFileSync(t.configPath, 'utf8'); } catch {}
  if (mode === 'relay') {
    if (!t.supportsRelay) throw new Error(`${t.label} uses local MCP here — use Claude's Connectors menu for Relay.`);
    const relay = require('./relay.cjs');
    const secrets = require('../secrets.cjs');
    await secrets.ready(3000);
    const st = relay.status();
    const bot = secrets.get('relay:botToken');
    if (!st.url) throw new Error('Set up Switchboard Relay first.');
    if (!bot) throw new Error('Save your agent token (BOT_TOKEN) in Relay settings first.');
    const next = mergeMcpJson(raw, 'switchboard-relay', {
      url: `${st.url}/mcp?app=${targetId}`,
      headers: { Authorization: `Bearer ${bot}` },
    });
    atomicWrite(t.configPath, next, { privateMode: true });
    return localMcpStatus();
  }
  const sb = util.sbLauncher();
  const entry = {
    command: sb.command,
    args: sb.args,
    env: { ...sb.env, SB_FROM: `ext:${targetId}` },
  };
  const next = mergeMcpJson(raw, 'switchboard', entry);
  atomicWrite(t.configPath, next);
  return localMcpStatus();
}

function removeLocalMcp(targetId, { mode = 'local' } = {}) {
  const t = localTargets()[targetId];
  if (!t) throw new Error(`Unknown app "${targetId}"`);
  let raw = '';
  try { raw = fs.readFileSync(t.configPath, 'utf8'); } catch { return localMcpStatus(); }
  const key = mode === 'relay' ? 'switchboard-relay' : 'switchboard';
  const next = removeMcpJson(raw, key);
  if (next != null) atomicWrite(t.configPath, next);
  return localMcpStatus();
}

module.exports = {
  mergeMcpJson, removeMcpJson, localMcpStatus, installLocalMcp, removeLocalMcp,
  handlers: {
    'agentTools:get': () => ({ on: isOn(), ...last, sb: sbPath() }),
    'agentTools:set': async (on) => { ctx.db.setSetting('autoAgentTools', !!on); return { on: !!on, ...(await queue(!!on)) }; },
    'localMcp:status': () => localMcpStatus(),
    'localMcp:install': (targetId, opts) => installLocalMcp(targetId, opts || {}),
    'localMcp:remove': (targetId, opts) => removeLocalMcp(targetId, opts || {}),
  },
  start(c) {
    ctx = c;
    // Also picks up accounts added later (cheap: it only reads config files when nothing is missing).
    const tick = () => { if (isOn() && fs.existsSync(sbPath())) queue(true).catch(() => {}); };
    setTimeout(tick, 3000);
    setInterval(tick, 5 * 60000);
    if (ctx.hub && ctx.hub.events) {
      ctx.hub.events.on('event', (ev) => {
        if (ev && ev.type === 'account-saved' && (ev.kind === 'claude-code' || ev.kind === 'codex')) tick();
      });
    }
  },
};
