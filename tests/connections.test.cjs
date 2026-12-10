'use strict';
// node --test tests/*.test.cjs — unit tests for connection parsing, auth URL extraction,
// Granola numeric cache ordering, Gmail OAuth JSON + body decoding, Relay setup paste parsing,
// and 1-click local MCP config merging for Claude Desktop & Cursor.
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const { test, after } = require('node:test');
const assert = require('node:assert/strict');

const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-connections-home-'));
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;
process.env.XDG_CONFIG_HOME = path.join(HOME, '.config');
process.env.APPDATA = path.join(HOME, 'AppData', 'Roaming');

// Stub Electron APIs so main-process modules can be unit-tested directly under Node.
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'electron') {
    return {
      shell: { openExternal: () => {} },
      clipboard: { writeText: () => {} },
      safeStorage: {
        isEncryptionAvailable: () => true,
        encryptStringAsync: async (s) => Buffer.from(`enc:${s}`),
        decryptStringAsync: async (b) => ({ result: Buffer.from(b).toString().replace(/^enc:/, '') }),
        getSelectedStorageBackend: () => 'basic_text',
      },
    };
  }
  return origLoad.call(this, request, parent, isMain);
};

const db = require(path.join(__dirname, '..', 'electron', 'db.cjs'));
db.open(path.join(HOME, 'test.sqlite'));
const claudeCode = require(path.join(__dirname, '..', 'electron', 'sources', 'claudeCode.cjs'));
const granola = require(path.join(__dirname, '..', 'electron', 'sources', 'granola.cjs'));
const gmail = require(path.join(__dirname, '..', 'electron', 'sources', 'gmail.cjs'));
const relay = require(path.join(__dirname, '..', 'electron', 'ext', 'relay.cjs'));
const agenttools = require(path.join(__dirname, '..', 'electron', 'ext', 'agenttools.cjs'));

after(() => {
  Module._load = origLoad;
  fs.rmSync(HOME, { recursive: true, force: true });
});

test('claudeCode.parseAuthJson handles pretty multi-line JSON, warnings, and single-line output', () => {
  const pretty = `{\n  "loggedIn": true,\n  "email": "ada@example.com",\n  "subscriptionType": "max"\n}`;
  assert.deepEqual(claudeCode.parseAuthJson(pretty), { loggedIn: true, email: 'ada@example.com', subscriptionType: 'max' });

  const noisy = `Warning: checking keyring...\n{\n  "loggedIn": false,\n  "authMethod": "none"\n}\nDone.`;
  assert.deepEqual(claudeCode.parseAuthJson(noisy), { loggedIn: false, authMethod: 'none' });

  const single = `info line\n{"loggedIn":true,"orgName":"Acme"}`;
  assert.deepEqual(claudeCode.parseAuthJson(single), { loggedIn: true, orgName: 'Acme' });

  assert.equal(claudeCode.parseAuthJson('not json at all'), null);
  assert.equal(claudeCode.parseAuthJson(''), null);
});

test('claudeCode.extractAuthUrl strips ANSI color escapes and trailing punctuation', () => {
  const ansiLine = 'Open \x1b[36mhttps://claude.ai/oauth/authorize?code=abc123&state=xyz\x1b[0m).';
  assert.equal(claudeCode.extractAuthUrl(ansiLine), 'https://claude.ai/oauth/authorize?code=abc123&state=xyz');

  const platformLine = 'Visit https://platform.claude.com/login?token=123, to finish.';
  assert.equal(claudeCode.extractAuthUrl(platformLine), 'https://platform.claude.com/login?token=123');

  assert.equal(claudeCode.extractAuthUrl('Visit https://example.com/nope'), null);
});

test('claudeCode.detect finds freshly signed-in folders even before projects/ exists', () => {
  fs.mkdirSync(path.join(HOME, '.claude'), { recursive: true });
  fs.writeFileSync(path.join(HOME, '.claude.json'), '{"oauthAccount":{"emailAddress":"a@b.com"}}');
  fs.mkdirSync(path.join(HOME, '.claude-work'), { recursive: true });
  fs.writeFileSync(path.join(HOME, '.claude-work', '.credentials.json'), '{}');
  fs.mkdirSync(path.join(HOME, '.claude-empty'), { recursive: true });

  const found = claudeCode.detect();
  assert.deepEqual(found, ['~/.claude', '~/.claude-work']);
});

test('granola.findCache picks cache-v10.json over cache-v9.json numerically and status reads meetings', () => {
  const gdir = granola.DEFAULT_DIR;
  fs.mkdirSync(gdir, { recursive: true });
  fs.writeFileSync(path.join(gdir, 'cache-v2.json'), JSON.stringify({ state: { documents: {} } }));
  fs.writeFileSync(path.join(gdir, 'cache-v9.json'), JSON.stringify({ state: { documents: { a: { id: 'a', title: 'Old' } } } }));
  fs.writeFileSync(path.join(gdir, 'cache-v10.json'), JSON.stringify({
    state: {
      documents: {
        m1: { id: 'm1', title: 'Launch Review', notes_plain: 'Ship Friday' },
        m2: { id: 'm2', title: 'Design Sync', notes_plain: 'Looks good' },
      },
    },
  }));

  const cache = granola.findCache({ config: {} });
  assert.equal(path.basename(cache), 'cache-v10.json');

  const st = granola.status({ config: {} });
  assert.equal(st.found, true);
  assert.equal(st.name, 'cache-v10.json');
  assert.equal(st.meetings, 2);
});

test('gmail.parseClientJson supports installed & web OAuth JSON and rejects invalid files', () => {
  const installed = JSON.stringify({ installed: { client_id: '123.apps.googleusercontent.com', client_secret: 'sec-1' } });
  assert.deepEqual(gmail.parseClientJson(installed), { client_id: '123.apps.googleusercontent.com', client_secret: 'sec-1' });

  const web = JSON.stringify({ web: { client_id: '456.apps.googleusercontent.com', client_secret: 'sec-2' } });
  assert.deepEqual(gmail.parseClientJson(web), { client_id: '456.apps.googleusercontent.com', client_secret: 'sec-2' });

  assert.throws(() => gmail.parseClientJson('{}'), /client_id/);
});

test('gmail.extractBody decodes base64url and falls back to stripped HTML', () => {
  // base64url string containing '-' and '_' characters
  const text = 'Hello? Price is >$100 & ready~\nSecond line';
  const encoded = Buffer.from(text, 'utf8').toString('base64url');
  assert.equal(gmail.extractBody({ mimeType: 'text/plain', body: { data: encoded } }), text);

  const html = '<style>body{color:red}</style><div>Hi <b>Sam</b>,<br/>Let&apos;s ship &amp; celebrate!</div><p>Next step</p>';
  const htmlEnc = Buffer.from(html, 'utf8').toString('base64url');
  const extracted = gmail.extractBody({ mimeType: 'multipart/alternative', parts: [{ mimeType: 'text/html', body: { data: htmlEnc } }] });
  assert.match(extracted, /Hi Sam,/);
  assert.match(extracted, /ship & celebrate!/);
  assert.match(extracted, /Next step/);
  assert.doesNotMatch(extracted, /color:red/);
});

test('relay.parseSetupText parses relay-setup.json and Vercel .env blocks', () => {
  const fromJson = relay.parseSetupText(JSON.stringify({
    url: 'https://my-relay.vercel.app/mcp/',
    appToken: 'app-123',
    botToken: 'bot-456',
  }));
  assert.deepEqual(fromJson, { url: 'https://my-relay.vercel.app', appToken: 'app-123', botToken: 'bot-456' });

  const fromEnv = relay.parseSetupText([
    '# Relay config',
    'export RELAY_URL="https://team-relay.vercel.app/mcp"',
    "APP_TOKEN='tok_app_abc'",
    'BOT_TOKEN=tok_bot_xyz',
  ].join('\n'));
  assert.deepEqual(fromEnv, { url: 'https://team-relay.vercel.app', appToken: 'tok_app_abc', botToken: 'tok_bot_xyz' });

  assert.throws(() => relay.parseSetupText('hello world nothing here'), /Could not find/);
});

test('agenttools local MCP config merge and remove preserve existing servers', async () => {
  const before = JSON.stringify({
    theme: 'light',
    mcpServers: {
      github: { command: 'npx', args: ['-y', '@modelcontextprotocol/server-github'] },
    },
  }, null, 2);

  const merged = JSON.parse(agenttools.mergeMcpJson(before, 'switchboard', { command: '/bin/sb', args: ['mcp'], env: { SB_FROM: 'ext:cursor' } }));
  assert.equal(merged.theme, 'light');
  assert.deepEqual(merged.mcpServers.github, { command: 'npx', args: ['-y', '@modelcontextprotocol/server-github'] });
  assert.deepEqual(merged.mcpServers.switchboard, { command: '/bin/sb', args: ['mcp'], env: { SB_FROM: 'ext:cursor' } });

  const removed = JSON.parse(agenttools.removeMcpJson(JSON.stringify(merged), 'switchboard'));
  assert.equal(removed.theme, 'light');
  assert.ok(removed.mcpServers.github);
  assert.equal(removed.mcpServers.switchboard, undefined);

  // End-to-end file install + status + remove for Cursor and Claude Desktop in temp HOME
  await agenttools.installLocalMcp('cursor', { mode: 'local' });
  await agenttools.installLocalMcp('claude-desktop', { mode: 'local' });
  let st = agenttools.localMcpStatus();
  assert.equal(st.cursor.installedLocal, true);
  assert.equal(st['claude-desktop'].installedLocal, true);

  agenttools.removeLocalMcp('cursor', { mode: 'local' });
  st = agenttools.localMcpStatus();
  assert.equal(st.cursor.installedLocal, false);
  assert.equal(st['claude-desktop'].installedLocal, true);
});
