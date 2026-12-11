'use strict';
// Unit & HTTP API tests for the Switchboard Web App server (server/index.cjs) and Node AES-256-GCM
// secret storage (electron/secrets.cjs). Spawns real server instances on ephemeral ports with
// isolated temp homes so nothing touches the user's real Switchboard data.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SERVER = path.join(ROOT, 'server', 'index.cjs');
const EXPORT_ZIP = path.join(__dirname, 'fixtures', 'claude-export.zip');

function spawnWeb({ home, dataDir, env = {}, args = [] } = {}) {
  return new Promise((resolve, reject) => {
    const childEnv = {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      XDG_CONFIG_HOME: path.join(home, '.config'),
      SB_PORT: '0',
      SB_WEB_PORT: '0',
      SB_WEB_HOST: '127.0.0.1',
      ...env,
    };
    if (dataDir) childEnv.SB_DATA_DIR = dataDir;
    delete childEnv.ELECTRON_RUN_AS_NODE;
    const child = spawn(process.execPath, [SERVER, '--port', '0', '--host', '127.0.0.1', ...args], {
      env: childEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGKILL');
      reject(new Error(`Web server did not start in time. Output:\n${out}`));
    }, 15000);
    const onData = (d) => {
      out += String(d);
      const m = out.match(/SB_WEB_READY=(http:\/\/\S+)/);
      if (m && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve({
          url: m[1],
          child,
          logs: () => out,
          stop: () => new Promise((done) => {
            if (child.exitCode !== null) return done();
            child.once('exit', () => done());
            child.kill('SIGTERM');
            setTimeout(() => { try { child.kill('SIGKILL'); } catch {} done(); }, 3000);
          }),
        });
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`Web server exited early (${code}). Output:\n${out}`));
      }
    });
  });
}

async function rpc(baseUrl, channel, args = [], headers = {}) {
  const r = await fetch(`${baseUrl}/api/rpc`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Switchboard-Web': '1', ...headers },
    body: JSON.stringify({ channel, args }),
  });
  return { status: r.status, body: await r.json().catch(() => null), headers: r.headers };
}

test('health, static PWA assets, path traversal block, and CSRF protection', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-web-test-'));
  const srv = await spawnWeb({ home });
  try {
    const h = await fetch(`${srv.url}/api/health`).then((r) => r.json());
    assert.equal(h.ok, true);
    assert.equal(h.mode, 'web');
    assert.equal(h.authRequired, false);
    assert.equal(h.authenticated, true);

    const html = await fetch(`${srv.url}/`).then((r) => r.text());
    assert.match(html, /<title>Switchboard<\/title>/);

    const fav = await fetch(`${srv.url}/favicon.svg`);
    assert.equal(fav.status, 200);
    assert.match(fav.headers.get('content-type') || '', /svg/);

    const mf = await fetch(`${srv.url}/manifest.webmanifest`).then((r) => r.json());
    assert.equal(mf.name, 'Switchboard');

    // Path traversal must never leak package.json
    const trav = await fetch(`${srv.url}/..%2Fpackage.json`);
    const travText = await trav.text();
    assert.ok(!travText.includes('"electron-builder"'), 'path traversal leaked package.json');

    // CSRF: missing X-Switchboard-Web header is rejected
    const noHdr = await fetch(`${srv.url}/api/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel: 'app:mode', args: [] }),
    });
    assert.equal(noHdr.status, 403);

    // CSRF: foreign Origin header is rejected
    const badOrigin = await fetch(`${srv.url}/api/rpc`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Switchboard-Web': '1', Origin: 'https://evil.example' },
      body: JSON.stringify({ channel: 'app:mode', args: [] }),
    });
    assert.equal(badOrigin.status, 403);

    // Valid RPC succeeds
    const ok = await rpc(srv.url, 'app:mode');
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.body, { ok: true, value: 'web' });
  } finally {
    await srv.stop();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('AES-256-GCM secrets persist across web server restarts and relay:copy substitutes BOT_TOKEN', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-web-sec-'));
  const dataDir = path.join(home, 'data');
  let srv = await spawnWeb({ home, dataDir });
  try {
    const where = await rpc(srv.url, 'secrets:where');
    assert.equal(where.body.ok, true);
    assert.match(where.body.value, /AES-256-GCM/);

    const cfg = await rpc(srv.url, 'relay:configure', [{
      url: 'https://relay.example.test',
      appToken: 'app-secret-12345',
      botToken: 'bot-secret-67890',
      enabled: false,
    }]);
    assert.equal(cfg.body.ok, true);
    assert.equal(cfg.body.value.hasToken, true);
    assert.equal(cfg.body.value.hasBotToken, true);

    const keyFile = path.join(dataDir, 'secrets.key');
    assert.ok(fs.existsSync(keyFile), 'secrets.key should be created in SB_DATA_DIR');
    assert.equal(fs.statSync(keyFile).mode & 0o777, 0o600, 'secrets.key should be 0600');

    const copied = await rpc(srv.url, 'relay:copy', ['{MCP}?key={TOKEN}']);
    assert.equal(copied.body.ok, true);
    assert.equal(copied.body.value.full, true);
    assert.equal(copied.body.value.text, 'https://relay.example.test/mcp?key=bot-secret-67890');
  } finally {
    await srv.stop();
  }

  // Restart a brand-new server process pointing at the same dataDir
  srv = await spawnWeb({ home, dataDir });
  try {
    const copied2 = await rpc(srv.url, 'relay:copy', ['{MCP}?key={TOKEN}']);
    assert.equal(copied2.body.ok, true);
    assert.equal(copied2.body.value.full, true);
    assert.equal(copied2.body.value.text, 'https://relay.example.test/mcp?key=bot-secret-67890');
  } finally {
    await srv.stop();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('password auth protects RPC & SSE, sets HttpOnly cookie, supports Bearer token and logout', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-web-auth-'));
  const srv = await spawnWeb({ home, env: { SB_WEB_PASSWORD: 'correct-horse-battery' } });
  try {
    const me0 = await fetch(`${srv.url}/api/auth/me`).then((r) => r.json());
    assert.equal(me0.authRequired, true);
    assert.equal(me0.authenticated, false);

    // Unauthenticated RPC and SSE fail with 401
    assert.equal((await rpc(srv.url, 'accounts')).status, 401);
    assert.equal((await fetch(`${srv.url}/api/events`)).status, 401);

    // Wrong password rejected
    const bad = await fetch(`${srv.url}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Switchboard-Web': '1' },
      body: JSON.stringify({ password: 'wrong' }),
    });
    assert.equal(bad.status, 401);

    // Right password sets HttpOnly SameSite=Lax cookie
    const good = await fetch(`${srv.url}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Switchboard-Web': '1' },
      body: JSON.stringify({ password: 'correct-horse-battery' }),
    });
    assert.equal(good.status, 200);
    const setCookie = good.headers.get('set-cookie') || '';
    assert.match(setCookie, /sb_session=/);
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);
    const cookie = setCookie.split(';')[0];

    // Authenticated RPC succeeds with cookie and with Bearer token
    const r1 = await rpc(srv.url, 'accounts', [], { Cookie: cookie });
    assert.equal(r1.status, 200);
    assert.equal(r1.body.ok, true);

    const r2 = await rpc(srv.url, 'accounts', [], { Authorization: 'Bearer correct-horse-battery' });
    assert.equal(r2.status, 200);
    assert.equal(r2.body.ok, true);

    // Logout clears cookie
    const out = await fetch(`${srv.url}/api/auth/logout`, {
      method: 'POST',
      headers: { 'X-Switchboard-Web': '1', Cookie: cookie },
    });
    assert.equal(out.status, 200);
    assert.match(out.headers.get('set-cookie') || '', /Max-Age=0/);
  } finally {
    await srv.stop();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('SSE live broadcast, folders:browse/mkdir, streaming claude.ai upload, and preview mode', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-web-live-'));
  const srv = await spawnWeb({ home });
  try {
    // 1. Live SSE broadcast
    const ac = new AbortController();
    const sseRes = await fetch(`${srv.url}/api/events`, { signal: ac.signal });
    assert.equal(sseRes.status, 200);
    assert.match(sseRes.headers.get('content-type') || '', /text\/event-stream/);
    const reader = sseRes.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    const readUntil = async (re, timeoutMs = 4000) => {
      const end = Date.now() + timeoutMs;
      while (Date.now() < end) {
        if (re.test(buf)) return buf;
        const { value, done } = await Promise.race([
          reader.read(),
          new Promise((r) => setTimeout(() => r({ value: null, done: false }), 100)),
        ]);
        if (done) break;
        if (value) buf += dec.decode(value, { stream: true });
      }
      return buf;
    };
    await readUntil(/event: ready/);
    assert.match(buf, /event: ready/);

    // Editing Shared Brain emits brain-changed over SSE
    await rpc(srv.url, 'brain:set', ['# Web brain test']);
    await readUntil(/brain-changed/);
    assert.match(buf, /brain-changed/);
    ac.abort();

    // 2. Server folder browser & mkdir
    const mk = await rpc(srv.url, 'folders:mkdir', [home, 'web-proj']);
    assert.equal(mk.body.ok, true);
    assert.equal(mk.body.value.path, path.join(home, 'web-proj'));

    const br = await rpc(srv.url, 'folders:browse', [home]);
    assert.equal(br.body.ok, true);
    assert.ok(br.body.value.entries.some((e) => e.name === 'web-proj' && e.isDir));

    const badMk = await rpc(srv.url, 'folders:mkdir', [home, '../escape']);
    assert.equal(badMk.body.ok, false);

    // 3. Streaming claude.ai zip upload & import
    const uploadId = 'sb_test_upload_1234';
    const zipBuf = fs.readFileSync(EXPORT_ZIP);
    const up = await fetch(`${srv.url}/api/upload/file`, {
      method: 'POST',
      headers: {
        'X-Switchboard-Web': '1',
        'X-Upload-Id': uploadId,
        'X-Filename': encodeURIComponent('claude-export.zip'),
        'Content-Type': 'application/octet-stream',
      },
      body: zipBuf,
    });
    assert.equal(up.status, 200);
    const fin = await fetch(`${srv.url}/api/upload/claudeai`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Switchboard-Web': '1' },
      body: JSON.stringify({ uploadId }),
    }).then((r) => r.json());
    assert.equal(fin.ok, true);
    assert.ok(fin.value.added > 0, `expected imported chats, got ${JSON.stringify(fin.value)}`);

    const st = await rpc(srv.url, 'claudeai:status');
    assert.ok(st.body.value.chats > 0);
  } finally {
    await srv.stop();
    fs.rmSync(home, { recursive: true, force: true });
  }

  // 4. Web preview mode (--preview)
  const prevHome = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-web-prev-'));
  const prev = await spawnWeb({ home: prevHome, args: ['--preview'] });
  try {
    const h = await fetch(`${prev.url}/api/health`).then((r) => r.json());
    assert.equal(h.preview, true);
    const ents = await rpc(prev.url, 'entities', [{ force: true }]);
    assert.equal(ents.body.ok, true);
    assert.ok(ents.body.value.length >= 10, `expected rich preview entities, got ${ents.body.value.length}`);
  } finally {
    await prev.stop();
    fs.rmSync(prevHome, { recursive: true, force: true });
  }
});
