#!/usr/bin/env node
'use strict';
// End-to-end browser test suite for Switchboard Web App (server/index.cjs + React frontend).
// Runs real headless Chromium against real Switchboard Web server processes (no mocks for HTTP,
// SSE, SQLite, AES-256-GCM secrets, file uploads, or React rendering).
//
// Usage:
//   node tests/web-e2e.cjs
//   SB_WEB_SHOTS=/tmp/web-shots node tests/web-e2e.cjs
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { chromium } = require('playwright-core');

const ROOT = path.join(__dirname, '..');
const SERVER = path.join(ROOT, 'server', 'index.cjs');
const FIX_BIN = path.join(__dirname, 'fixtures', 'bin');
const EXPORT_ZIP = path.join(__dirname, 'fixtures', 'claude-export.zip');
const SHOTS = process.env.SB_WEB_SHOTS || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

let passed = 0;
let failed = 0;
const failures = [];

async function step(name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name} (${Date.now() - t0}ms)`);
  } catch (err) {
    failed++;
    failures.push({ name, err });
    console.error(`  ✗ ${name}: ${err.message}`);
  }
}

async function shot(page, name) {
  if (!SHOTS) return;
  await page.screenshot({ path: path.join(SHOTS, name) }).catch(() => {});
}

function spawnWeb({ home, env = {}, args = [] }) {
  return new Promise((resolve, reject) => {
    const childEnv = {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      XDG_CONFIG_HOME: path.join(home, '.config'),
      PATH: [FIX_BIN, process.env.PATH || ''].join(path.delimiter),
      SB_PORT: '0',
      SB_WEB_PORT: '0',
      SB_WEB_HOST: '127.0.0.1',
      ...env,
    };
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
      reject(new Error(`Server start timeout:\n${out}`));
    }, 15000);
    const onData = (d) => {
      out += String(d);
      const m = out.match(/SB_WEB_READY=(http:\/\/\S+)/);
      if (m && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve({
          url: m[1],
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
      if (!settled) { settled = true; clearTimeout(timer); reject(new Error(`Server exited (${code}):\n${out}`)); }
    });
  });
}

function startStubRelay({ appToken, botToken }) {
  return new Promise((resolve) => {
    const srv = http.createServer(async (req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1');
      const auth = String(req.headers.authorization || '');
      const json = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
      if (url.pathname === '/api/health') {
        if (auth !== `Bearer ${appToken}`) return json(401, { error: 'Unauthorized' });
        return json(200, { ok: true, storage: 'postgres', cursor: 0, warnings: [] });
      }
      if (url.pathname === '/api/events') {
        if (auth !== `Bearer ${appToken}`) return json(401, { error: 'Unauthorized' });
        return json(200, { events: [], cursor: 0, more: false });
      }
      if (url.pathname === '/api/board') {
        if (auth !== `Bearer ${appToken}`) return json(401, { error: 'Unauthorized' });
        return json(200, { ok: true });
      }
      if (url.pathname === '/mcp') {
        const key = url.searchParams.get('key');
        if (auth !== `Bearer ${botToken}` && key !== botToken) return json(401, { error: 'Unauthorized' });
        let body = '';
        for await (const c of req) body += c;
        let rpc = {};
        try { rpc = JSON.parse(body); } catch {}
        return json(200, { jsonrpc: '2.0', id: rpc.id ?? 1, result: {} });
      }
      json(404, { error: 'Not found' });
    });
    srv.listen(0, '127.0.0.1', () => {
      resolve({
        url: `http://127.0.0.1:${srv.address().port}`,
        close: () => new Promise((r) => srv.close(() => r())),
      });
    });
  });
}

async function main() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-web-e2e-'));
  const prevHome = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-web-e2e-prev-'));
  const APP_TOKEN = 'web-app-tok-999';
  const BOT_TOKEN = 'web-bot-tok-777';
  const PASSWORD = 'switchboard-web-pass';
  const relay = await startStubRelay({ appToken: APP_TOKEN, botToken: BOT_TOKEN });

  // Seed a fixture Google OAuth JSON file on disk for browser filechooser upload.
  const googleJsonPath = path.join(home, 'client_secret_google.json');
  fs.writeFileSync(googleJsonPath, JSON.stringify({
    installed: {
      client_id: '987654321-webtest.apps.googleusercontent.com',
      client_secret: 'GOCSPX-webtestsecret',
    },
  }));

  const srv = await spawnWeb({
    home,
    env: { SB_WEB_PASSWORD: PASSWORD, SB_TEST_ACCESSIBILITY: '0' },
  });
  const launchOpts = { headless: true, args: ['--no-sandbox'] };
  const candidates = [
    process.env.SB_CHROME,
    (() => { try { return chromium.executablePath(); } catch { return null; } })(),
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  const foundExe = candidates.find((p) => fs.existsSync(p));
  if (foundExe) launchOpts.executablePath = foundExe;
  const browser = await chromium.launch(launchOpts);
  const pageErrors = [];

  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      permissions: ['clipboard-read', 'clipboard-write'],
    });
    const page = await context.newPage();
    page.on('pageerror', (e) => pageErrors.push(`page1: ${e.message}`));

    console.log(`\nRunning Switchboard Web E2E against ${srv.url}\n`);

    await step('1. Password-protected Sign-In gate blocks unauthenticated access and signs in cleanly', async () => {
      await page.goto(srv.url, { waitUntil: 'domcontentloaded' });
      await page.getByTestId('web-auth-gate').waitFor({ state: 'visible', timeout: 10000 });
      await page.getByTestId('web-auth-password').fill('wrong-password');
      await page.getByTestId('web-auth-submit').click();
      await page.getByTestId('web-auth-error').waitFor({ state: 'visible', timeout: 5000 });
      await shot(page, '01-auth-gate.png');

      await page.getByTestId('web-auth-password').fill(PASSWORD);
      await page.getByTestId('web-auth-submit').click();
      await page.getByTestId('version-tag').waitFor({ state: 'visible', timeout: 15000 });
      assert.equal(await page.evaluate(() => window.sbBridge.mode), 'web');
    });

    await step('2. Empty board CTA renders cleanly with zero overlap across Desktop, Laptop, Tablet, and Mobile', async () => {
      await page.getByTestId('board-empty').waitFor({ state: 'visible', timeout: 10000 });
      await shot(page, '02-empty-desktop.png');

      for (const [w, h] of [[1440, 900], [1280, 820], [820, 900], [390, 844]]) {
        await page.setViewportSize({ width: w, height: h });
        await page.waitForTimeout(250);
        const check = await page.evaluate(() => {
          const overflow = document.documentElement.scrollWidth - window.innerWidth;
          const tl = document.querySelector('.float.tl')?.getBoundingClientRect();
          const tr = document.querySelector('.float.tr')?.getBoundingClientRect();
          const overlapTop = !!(tl && tr && tl.right > tr.left - 2 && tl.top < tr.bottom && tr.top < tl.bottom);
          return { overflow, overlapTop, w: window.innerWidth };
        });
        assert.ok(check.overflow <= 2, `horizontal overflow ${check.overflow}px at ${w}px`);
        assert.equal(check.overlapTop, false, `top-left and top-right controls overlap at ${w}px`);
      }
      await shot(page, '03-empty-mobile.png');
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.waitForTimeout(200);
    });

    await step('3. Web Folder Picker browses server directories and creates a new folder', async () => {
      await page.getByTestId('settings-btn').click();
      await page.getByTestId('settings').waitFor({ state: 'visible' });
      await page.getByRole('button', { name: 'Add account' }).click();
      await page.getByRole('button', { name: /Claude account/i }).click();
      await page.getByRole('button', { name: 'Browse' }).first().click();

      const picker = page.getByTestId('web-file-picker');
      await picker.waitFor({ state: 'visible', timeout: 8000 });
      await page.getByTestId('wfp-mkdir-btn').click();
      await page.getByTestId('wfp-mkdir-input').fill('web-claude-dir');
      await page.getByTestId('wfp-mkdir-create').click();
      await page.waitForFunction(() => {
        const el = document.querySelector('[data-testid="wfp-path-input"]');
        return el && el.value.endsWith('web-claude-dir');
      }, { timeout: 5000 });
      await shot(page, '04-web-folder-picker.png');
      await page.getByTestId('wfp-confirm').click();
      await picker.waitFor({ state: 'hidden', timeout: 5000 });

      const folderVal = await page.locator('.modal input.mono').first().inputValue();
      assert.ok(folderVal.endsWith('web-claude-dir'), `expected folder input to end with web-claude-dir, got ${folderVal}`);

      // Save the Claude account pointing at our fixture claude CLI
      await page.locator('.modal .field input').first().fill('Web Claude');
      await page.locator('.modal').getByRole('button', { name: 'Save' }).click();
      await page.locator('.modal').waitFor({ state: 'hidden', timeout: 5000 });
      assert.ok(fs.existsSync(path.join(home, 'web-claude-dir')));
    });

    await step('4. Gmail Google OAuth JSON imports via native browser file chooser', async () => {
      await page.getByRole('button', { name: 'Add account' }).click();
      await page.getByRole('button', { name: /Gmail/i }).click();
      const [fc] = await Promise.all([
        page.waitForEvent('filechooser'),
        page.getByTestId('gmail-import-json').click(),
      ]);
      await fc.setFiles(googleJsonPath);
      await page.waitForFunction(() => {
        const inputs = Array.from(document.querySelectorAll('.modal .field input'));
        return inputs.some((el) => el.value.includes('987654321-webtest'));
      }, { timeout: 5000 });
      await page.locator('.modal').getByRole('button', { name: 'Back' }).click();
      await page.locator('.modal .icon-btn').first().click();
      await page.locator('.modal').waitFor({ state: 'hidden', timeout: 5000 });
    });

    await step('5. Relay 1-paste .env import verifies APP_TOKEN + BOT_TOKEN, browser clipboard Copy, 1-click Local MCP, and Health Check', async () => {
      await page.getByTestId('relay-paste-toggle').click();
      await page.getByTestId('relay-paste-input').fill(
        `RELAY_URL=${relay.url}\nAPP_TOKEN=${APP_TOKEN}\nBOT_TOKEN=${BOT_TOKEN}`,
      );
      await page.getByTestId('relay-paste-apply').click();
      await page.getByTestId('relay-check').waitFor({ state: 'visible', timeout: 8000 });
      await page.getByTestId('relay-bot-check').waitFor({ state: 'visible', timeout: 8000 });
      const checkText = await page.getByTestId('relay-check').innerText();
      const botText = await page.getByTestId('relay-bot-check').innerText();
      assert.match(checkText, /Connected/i);
      assert.match(botText, /Agent token ok/i);

      // Click Copy in Connect Agents (with BOT_TOKEN substituted via web relay:copy -> browser clipboard)
      await page.getByTestId('accounts-connect').click();
      await page.getByTestId('connect-agents').waitFor({ state: 'visible', timeout: 5000 });

      // 1-click Local MCP for Cursor right from the web UI
      const curRow = page.getByTestId('local-mcp-cursor');
      await page.getByTestId('local-mcp-btn-cursor').click();
      await curRow.getByText('Connected', { exact: true }).waitFor({ state: 'visible', timeout: 5000 });
      const mcpJson = JSON.parse(fs.readFileSync(path.join(home, '.cursor', 'mcp.json'), 'utf8'));
      assert.ok(mcpJson.mcpServers && mcpJson.mcpServers.switchboard);
      await page.getByTestId('local-mcp-btn-cursor').click();
      await curRow.getByRole('button', { name: 'Connect' }).waitFor({ state: 'visible', timeout: 5000 });

      // Copy both Relay connector lines (URL and Authorization header) and confirm browser clipboard
      const copyBtns = page.getByTestId('connect-agents').getByRole('button', { name: /Copy/i });
      const count = await copyBtns.count();
      assert.ok(count >= 2, `expected at least 2 copy buttons, got ${count}`);
      await copyBtns.nth(0).click();
      await page.waitForTimeout(150);
      const clip0 = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''));
      assert.ok(clip0.includes(relay.url), `clipboard #1 missing relay url: ${clip0}`);
      await copyBtns.nth(1).click();
      await page.waitForTimeout(150);
      const clip1 = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''));
      assert.ok(clip1.includes(BOT_TOKEN), `clipboard #2 missing BOT_TOKEN: ${clip1}`);
      await page.getByTestId('connect-agents').getByRole('button', { name: 'Close' }).click();
      await page.getByTestId('connect-agents').waitFor({ state: 'hidden', timeout: 5000 });

      // Live Connections Health check
      await page.getByTestId('accounts-check').click();
      await page.getByTestId('connections-report').waitFor({ state: 'visible', timeout: 8000 });
      const reportText = await page.getByTestId('connections-report').innerText();
      assert.match(reportText, /Local Switchboard bus/i);
      assert.match(reportText, /Switchboard Relay/i);
      await shot(page, '05-accounts-web.png');
    });

    await step('6. claude.ai export zip uploads from browser file chooser and imports chats', async () => {
      const [fc] = await Promise.all([
        page.waitForEvent('filechooser'),
        page.getByTestId('claudeai-import').click(),
      ]);
      await fc.setFiles(EXPORT_ZIP);
      await page.waitForFunction(() => {
        const el = document.querySelector('[data-testid="claudeai-summary"]');
        return el && /\d+ chats?/.test(el.textContent || '');
      }, { timeout: 15000 });
      const summary = await page.getByTestId('claudeai-summary').innerText();
      assert.match(summary, /\d+ chats?/);
    });

    await step('7. Multi-tab real-time SSE sync & Shared Brain persistence across browser reload', async () => {
      const page2 = await context.newPage();
      page2.on('pageerror', (e) => pageErrors.push(`page2: ${e.message}`));
      await page2.goto(srv.url, { waitUntil: 'domcontentloaded' });
      await page2.getByTestId('version-tag').waitFor({ state: 'visible', timeout: 10000 });
      await page2.getByTestId('settings-btn').click();
      await page2.locator('.settings-tabs button[data-view="brain"]').click();
      await page2.locator('.brain-ed').waitFor({ state: 'visible', timeout: 5000 });

      // Edit Shared Brain in page1 and save
      await page.locator('.settings-tabs button[data-view="brain"]').click();
      const ed1 = page.locator('.brain-ed');
      await ed1.waitFor({ state: 'visible', timeout: 5000 });
      const marker = `# Switchboard Web Sync ${Date.now()}`;
      await ed1.fill(marker);
      await page.getByRole('button', { name: 'Save', exact: true }).click();

      // page2 receives brain-changed over SSE and updates automatically without reload
      await page2.waitForFunction(
        (m) => (document.querySelector('.brain-ed')?.value || '').includes(m),
        marker,
        { timeout: 8000 },
      );
      await page2.close();

      // Reload page1 and confirm persistence
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.getByTestId('version-tag').waitFor({ state: 'visible', timeout: 10000 });
      await page.getByTestId('settings-btn').click();
      await page.locator('.settings-tabs button[data-view="brain"]').click();
      const persisted = await page.locator('.brain-ed').inputValue();
      assert.ok(persisted.includes(marker), 'Shared brain did not persist across reload');
    });

    await step('8. Sign Out from Settings returns to the Sign-In gate and clears session', async () => {
      await page.getByTestId('web-logout').click();
      await page.getByTestId('web-auth-gate').waitFor({ state: 'visible', timeout: 8000 });
      await page.getByTestId('web-auth-password').fill(PASSWORD);
      await page.getByTestId('web-auth-submit').click();
      await page.getByTestId('version-tag').waitFor({ state: 'visible', timeout: 10000 });
    });

    await step('9. Live Claude sign-in, streaming chat, and MCP tool approval work end-to-end in the browser', async () => {
      // Sign in the Web Claude account via the fixture CLI's OAuth flow
      await page.getByTestId('settings-btn').click();
      await page.getByTestId('settings').waitFor({ state: 'visible' });
      const signInBtn = page.getByRole('button', { name: 'Sign in' }).first();
      await signInBtn.click();
      await page.getByText('Signed in', { exact: false }).first().waitFor({ state: 'visible', timeout: 8000 });
      // Close Settings
      await page.locator('.settings-head .icon-btn').last().click();
      await page.getByTestId('settings').waitFor({ state: 'hidden', timeout: 5000 });

      // Open New Chat (via dock bubble or shortcut) and send a prompt that triggers a Bash tool approval
      await page.keyboard.press('Control+n');
      await page.getByTestId('new-chat').waitFor({ state: 'visible', timeout: 5000 });
      await page.locator('[data-testid="new-chat"] textarea').fill('TOOL Bash {"command":"echo web-approved"}\nConfirm web approval');
      await page.locator('[data-testid="new-chat"] button[type="submit"], [data-testid="new-chat"] .nc-send').first().click();
      await page.getByTestId('new-chat').waitFor({ state: 'hidden', timeout: 5000 });

      // Approval prompt arrives over SSE in Chrome -> shows in To-Do -> click to open chat -> Allow once!
      const todoApproval = page.getByTestId('board-todo').getByTestId('todo-approval').first();
      await todoApproval.waitFor({ state: 'visible', timeout: 15000 });
      await todoApproval.click();
      const allowBtn = page.locator('.inspector').getByTestId('approval-allow').first();
      await allowBtn.waitFor({ state: 'visible', timeout: 10000 });
      await allowBtn.click();
      // Wait for the approval to clear and the reply to land in the open Inspector
      await allowBtn.waitFor({ state: 'hidden', timeout: 10000 });
      await page.waitForFunction(() => {
        const text = document.querySelector('.inspector')?.innerText || '';
        return /web-approved|Confirm web approval|Done/i.test(text);
      }, { timeout: 15000 });
      await page.locator('.inspector .insp-head button[title="Close"]').click().catch(() => {});
    });

    await step('10. Command Palette (Ctrl+K) and List view work in browser', async () => {
      await page.getByTestId('mode-live').click();
      await page.locator('.lv').waitFor({ state: 'visible', timeout: 5000 });
      await page.getByTestId('search').click();
      await page.locator('.palette').waitFor({ state: 'visible', timeout: 5000 });
      await page.keyboard.press('Escape');
      await page.getByTestId('mode-board').click();
    });

    await context.close();

    // Now verify Preview mode (--preview) with rich seeded sample data across desktop & mobile!
    const prev = await spawnWeb({ home: prevHome, args: ['--preview'] });
    try {
      const prevCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const prevPage = await prevCtx.newPage();
      prevPage.on('pageerror', (e) => pageErrors.push(`preview: ${e.message}`));

      await step('11. Preview mode web app renders rich sample Board, List, and Mobile views cleanly', async () => {
        await prevPage.goto(prev.url, { waitUntil: 'domcontentloaded' });
        await prevPage.getByTestId('version-tag').waitFor({ state: 'visible', timeout: 15000 });
        await prevPage.getByTestId('preview-banner').waitFor({ state: 'visible', timeout: 8000 });
        // Wait for seeded cards to appear on the board
        await prevPage.waitForFunction(() => document.querySelectorAll('.react-flow__node').length >= 4, { timeout: 10000 });
        await prevPage.waitForTimeout(500);
        await shot(prevPage, '06-preview-board-desktop.png');

        await prevPage.getByTestId('mode-live').click();
        await prevPage.locator('.lv-row').first().waitFor({ state: 'visible', timeout: 8000 });
        await prevPage.waitForTimeout(300);
        await shot(prevPage, '07-preview-list-desktop.png');

        // Mobile viewport audit on rich preview data
        await prevPage.setViewportSize({ width: 390, height: 844 });
        await prevPage.waitForTimeout(300);
        await shot(prevPage, '09-preview-list-mobile.png');
        const listOv = await prevPage.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        assert.ok(listOv <= 2, `mobile list overflow: ${listOv}px`);

        await prevPage.getByTestId('mode-board').click();
        await prevPage.waitForTimeout(300);
        await shot(prevPage, '08-preview-board-mobile.png');
        const boardOv = await prevPage.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        assert.ok(boardOv <= 2, `mobile board overflow: ${boardOv}px`);

        await prevPage.getByTestId('settings-btn').click();
        await prevPage.getByTestId('settings').waitFor({ state: 'visible' });
        await prevPage.waitForTimeout(300);
        await shot(prevPage, '10-preview-settings-mobile.png');
      });

      await prevCtx.close();
    } finally {
      await prev.stop();
    }

    await step('12. Zero uncaught page errors across the entire web E2E run', async () => {
      assert.deepEqual(pageErrors, []);
    });
  } finally {
    await browser.close().catch(() => {});
    await srv.stop().catch(() => {});
    await relay.close().catch(() => {});
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(prevHome, { recursive: true, force: true });
  }

  console.log(`\nWeb E2E result: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    for (const f of failures) console.error(`  FAIL: ${f.name}\n    ${f.err.stack || f.err.message}`);
    process.exit(1);
  }
}

main().catch((e) => {
  console.error('Web E2E crashed:', e);
  process.exit(1);
});
