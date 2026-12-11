#!/usr/bin/env node
'use strict';
// Standalone Switchboard Web App server.
// Runs the exact same Switchboard backend (electron/runtime.cjs) over HTTP + SSE with zero extra
// runtime dependencies: serves the built React app (dist-renderer/), dispatches RPC calls at
// POST /api/rpc, streams live events over GET /api/events, supports streaming uploads for claude.ai
// exports, optional password auth (SB_WEB_PASSWORD), and AES-256-GCM secret storage.
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

function parseArgs(argv) {
  const out = { preview: false, open: false, help: false, host: null, port: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--preview') out.preview = true;
    else if (a === '--open') out.open = true;
    else if (a === '--help' || a === '-h') out.help = true;
    else if (a === '--port' && argv[i + 1] != null) out.port = Number(argv[++i]);
    else if (a.startsWith('--port=')) out.port = Number(a.slice(7));
    else if (a === '--host' && argv[i + 1] != null) out.host = argv[++i];
    else if (a.startsWith('--host=')) out.host = a.slice(7);
  }
  return out;
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

const DIST_DIR = path.resolve(__dirname, '..', 'dist-renderer');
const PKG_VERSION = require('../package.json').version;
const MAX_RPC_BYTES = 20 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;
const SESSION_COOKIE = 'sb_session';
const SESSION_TTL_SEC = 30 * 24 * 3600;
const UPLOAD_ROOT = path.join(os.tmpdir(), 'switchboard-web-uploads');

const sha256 = (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest();
function safeEqual(a, b) {
  if (!a || !b) return false;
  return crypto.timingSafeEqual(sha256(a), sha256(b));
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 1) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    try { out[k] = decodeURIComponent(v); } catch { out[k] = v; }
  }
  return out;
}

function isLoopbackHost(h) {
  const s = String(h || '').toLowerCase();
  return s === '127.0.0.1' || s === 'localhost' || s === '::1';
}

function openBrowserUrl(url) {
  try {
    if (process.platform === 'darwin') spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    else if (process.platform === 'win32') spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    else spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  } catch {}
}

function startWebServer(opts = {}) {
  const isPreview = !!(opts.preview || process.env.SB_PREVIEW === '1');
  if (isPreview && !process.env.SB_PREVIEW_ENTERED) {
    process.env.SB_PREVIEW_ENTERED = '1';
    require('../scripts/preview-data/preview-env.cjs').enter(null);
  }

  const host = opts.host != null ? String(opts.host) : (process.env.SB_WEB_HOST || process.env.HOST || '127.0.0.1');
  const rawPort = opts.port != null ? opts.port : (process.env.SB_WEB_PORT != null ? Number(process.env.SB_WEB_PORT) : (process.env.PORT != null ? Number(process.env.PORT) : 3847));
  const port = Number.isFinite(rawPort) ? rawPort : 3847;
  const authSecret = opts.password != null ? String(opts.password) : (process.env.SB_WEB_PASSWORD || process.env.SB_WEB_TOKEN || '');
  const authRequired = authSecret.length > 0;
  const distDir = opts.distDir ? path.resolve(opts.distDir) : DIST_DIR;
  const allowedOrigins = new Set(
    String(opts.allowedOrigins || process.env.SB_ALLOWED_ORIGINS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );

  // Per-server signing key derived from authSecret + random runtime salt or SB_SECRET_KEY so
  // session cookies are cryptographically bound to this server.
  const signingKey = authRequired
    ? crypto.createHmac('sha256', 'switchboard-web-session-v1')
      .update(authSecret)
      .update(process.env.SB_SECRET_KEY || process.env.SB_DATA_DIR || os.homedir())
      .digest()
    : null;

  const signSession = (issuedAt = Date.now()) => {
    const ts = issuedAt.toString(36);
    const mac = crypto.createHmac('sha256', signingKey).update(ts).digest('hex');
    return `${ts}.${mac}`;
  };
  const verifySession = (token) => {
    if (!token || !signingKey) return false;
    const dot = String(token).indexOf('.');
    if (dot < 1) return false;
    const ts = token.slice(0, dot);
    const mac = token.slice(dot + 1);
    const issued = parseInt(ts, 36);
    if (!Number.isFinite(issued) || Date.now() - issued > SESSION_TTL_SEC * 1000) return false;
    const want = crypto.createHmac('sha256', signingKey).update(ts).digest('hex');
    return safeEqual(mac, want);
  };

  function isAuthenticated(req) {
    if (!authRequired) return true;
    const auth = String(req.headers.authorization || '').trim();
    const m = /^Bearer\s+(\S+)$/i.exec(auth);
    if (m && safeEqual(m[1], authSecret)) return true;
    const cookies = parseCookies(req.headers.cookie);
    return verifySession(cookies[SESSION_COOKIE]);
  }

  // Cross-site request protection for mutating API routes.
  function checkOriginAndHeader(req) {
    const hdr = req.headers['x-switchboard-web'];
    const auth = String(req.headers.authorization || '').trim();
    if (hdr !== '1' && !/^Bearer\s+\S+$/i.test(auth)) return false;
    const origin = req.headers.origin;
    if (!origin) return true;
    if (allowedOrigins.has(origin)) return true;
    try {
      const o = new URL(origin);
      const reqHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
      if (o.host === reqHost) return true;
      // Allow local Vite dev server proxying to the local backend.
      if (isLoopbackHost(o.hostname) && (o.port === '5173' || isLoopbackHost(reqHost.split(':')[0]))) return true;
    } catch {}
    return false;
  }

  // Basic sliding-window login rate limiter per client IP.
  const loginAttempts = new Map();
  function rateLimited(req) {
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0].trim();
    const now = Date.now();
    const list = (loginAttempts.get(ip) || []).filter((t) => now - t < 60000);
    if (list.length >= 12) return true;
    list.push(now);
    loginAttempts.set(ip, list);
    if (loginAttempts.size > 500) {
      for (const [k, v] of loginAttempts) if (!v.some((t) => now - t < 60000)) loginAttempts.delete(k);
    }
    return false;
  }

  const sseClients = new Set();
  function broadcast(ev) {
    if (!sseClients.size) return;
    let payload;
    try { payload = `data: ${JSON.stringify(ev)}\n\n`; } catch { return; }
    for (const res of sseClients) {
      try { res.write(payload); } catch { sseClients.delete(res); }
    }
  }

  const runtime = require('../electron/runtime.cjs').createRuntime({
    mode: 'web',
    send: broadcast,
    openExternal: () => {},
    openPath: () => {},
    copyClipboard: () => {},
    pickFile: async () => null,
  });

  // Periodic SSE keepalive so proxies/browsers never close idle streams.
  const ssePing = setInterval(() => {
    for (const res of sseClients) {
      try { res.write(': ping\n\n'); } catch { sseClients.delete(res); }
    }
  }, 20000);
  if (ssePing.unref) ssePing.unref();

  // Clean up any abandoned uploads older than 30 minutes.
  function pruneUploads() {
    try {
      if (!fs.existsSync(UPLOAD_ROOT)) return;
      const cutoff = Date.now() - 30 * 60000;
      for (const name of fs.readdirSync(UPLOAD_ROOT)) {
        const p = path.join(UPLOAD_ROOT, name);
        try {
          if (fs.statSync(p).mtimeMs < cutoff) fs.rmSync(p, { recursive: true, force: true });
        } catch {}
      }
    } catch {}
  }

  function secHeaders(extra = {}) {
    return {
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'SAMEORIGIN',
      ...extra,
    };
  }

  function sendJson(res, status, body, extra = {}) {
    if (res.headersSent) return;
    res.writeHead(status, secHeaders({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extra,
    }));
    res.end(JSON.stringify(body));
  }

  async function readJson(req, limit = MAX_RPC_BYTES) {
    let size = 0;
    const chunks = [];
    for await (const c of req) {
      size += c.length;
      if (size > limit) {
        const err = new Error('Request body too large');
        err.status = 413;
        throw err;
      }
      chunks.push(c);
    }
    if (!chunks.length) return {};
    try {
      return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      const err = new Error('Invalid JSON body');
      err.status = 400;
      throw err;
    }
  }

  function serveStatic(req, res, pathname) {
    let rel = pathname === '/' ? '/index.html' : pathname;
    try { rel = decodeURIComponent(rel); } catch { return sendJson(res, 400, { error: 'Bad path' }); }
    let filePath = path.resolve(distDir, '.' + rel);
    if (filePath !== distDir && !filePath.startsWith(distDir + path.sep)) {
      return sendJson(res, 403, { error: 'Forbidden' });
    }
    let st = null;
    try { st = fs.statSync(filePath); } catch {}
    if (!st || st.isDirectory()) {
      // SPA fallback to index.html for client-side paths.
      filePath = path.join(distDir, 'index.html');
      try { st = fs.statSync(filePath); } catch { st = null; }
    }
    if (!st) {
      res.writeHead(503, secHeaders({ 'Content-Type': 'text/html; charset=utf-8' }));
      res.end('<!doctype html><title>Switchboard Web</title><body style="font:15px system-ui,sans-serif;padding:40px;color:#18181b"><h2>Switchboard UI not built yet</h2><p>Run <code>npm run build</code> (or <code>npm run web</code>) to build <code>dist-renderer/</code>, then reload this page.</p></body>');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const isHashedAsset = filePath.startsWith(path.join(distDir, 'assets') + path.sep);
    const cacheControl = isHashedAsset ? 'public, max-age=31536000, immutable' : 'no-cache';
    const etag = `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, secHeaders({ ETag: etag, 'Cache-Control': cacheControl }));
      res.end();
      return;
    }
    res.writeHead(200, secHeaders({
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': cacheControl,
      ETag: etag,
    }));
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(filePath).pipe(res);
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://switchboard.local');
      const pathname = url.pathname;

      if (pathname === '/api/health' && (req.method === 'GET' || req.method === 'HEAD')) {
        const body = {
          ok: true,
          mode: 'web',
          version: PKG_VERSION,
          preview: isPreview,
          authRequired,
          authenticated: isAuthenticated(req),
          platform: process.platform,
        };
        if (req.method === 'HEAD') { res.writeHead(200, secHeaders({ 'Cache-Control': 'no-store' })); return res.end(); }
        return sendJson(res, 200, body);
      }

      if (pathname === '/api/auth/me' && req.method === 'GET') {
        return sendJson(res, 200, {
          authRequired,
          authenticated: isAuthenticated(req),
          version: PKG_VERSION,
          preview: isPreview,
          platform: process.platform,
        });
      }

      if (pathname === '/api/auth/login' && req.method === 'POST') {
        if (!checkOriginAndHeader(req)) return sendJson(res, 403, { ok: false, error: 'Cross-origin request rejected' });
        if (!authRequired) return sendJson(res, 200, { ok: true });
        if (rateLimited(req)) return sendJson(res, 429, { ok: false, error: 'Too many sign-in attempts. Wait a minute and try again.' });
        const body = await readJson(req, 16384);
        const given = String(body.password ?? body.token ?? '');
        if (!safeEqual(given, authSecret)) return sendJson(res, 401, { ok: false, error: 'Incorrect password' });
        const secure = req.socket.encrypted || String(req.headers['x-forwarded-proto'] || '').includes('https');
        const cookie = `${SESSION_COOKIE}=${encodeURIComponent(signSession())}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL_SEC}${secure ? '; Secure' : ''}`;
        return sendJson(res, 200, { ok: true }, { 'Set-Cookie': cookie });
      }

      if (pathname === '/api/auth/logout' && req.method === 'POST') {
        if (!checkOriginAndHeader(req)) return sendJson(res, 403, { ok: false, error: 'Cross-origin request rejected' });
        const cookie = `${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`;
        return sendJson(res, 200, { ok: true }, { 'Set-Cookie': cookie });
      }

      if (pathname === '/api/events' && req.method === 'GET') {
        if (!isAuthenticated(req)) return sendJson(res, 401, { ok: false, error: 'Authentication required', code: 'auth_required' });
        res.writeHead(200, secHeaders({
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          'Connection': 'keep-alive',
          'X-Accel-Buffering': 'no',
        }));
        res.write(`event: ready\ndata: ${JSON.stringify({ ok: true, mode: 'web', version: PKG_VERSION })}\n\n`);
        sseClients.add(res);
        req.on('close', () => sseClients.delete(res));
        return;
      }

      if (pathname === '/api/rpc' && req.method === 'POST') {
        if (!checkOriginAndHeader(req)) return sendJson(res, 403, { ok: false, error: 'Cross-origin request rejected' });
        if (!isAuthenticated(req)) return sendJson(res, 401, { ok: false, error: 'Authentication required', code: 'auth_required' });
        const body = await readJson(req);
        const ch = typeof body.channel === 'string' ? body.channel : '';
        const fn = Object.prototype.hasOwnProperty.call(runtime.handlers, ch) ? runtime.handlers[ch] : null;
        if (!fn) return sendJson(res, 404, { ok: false, error: `Unknown channel: ${ch}` });
        const args = Array.isArray(body.args) ? body.args : [];
        try {
          const value = await fn(...args);
          return sendJson(res, 200, { ok: true, value });
        } catch (err) {
          return sendJson(res, 200, { ok: false, error: err && err.message ? err.message : String(err) });
        }
      }

      if (pathname === '/api/upload/file' && req.method === 'POST') {
        if (!checkOriginAndHeader(req)) return sendJson(res, 403, { ok: false, error: 'Cross-origin request rejected' });
        if (!isAuthenticated(req)) return sendJson(res, 401, { ok: false, error: 'Authentication required', code: 'auth_required' });
        pruneUploads();
        const uploadId = String(req.headers['x-upload-id'] || '');
        if (!/^[a-zA-Z0-9_-]{8,64}$/.test(uploadId)) return sendJson(res, 400, { ok: false, error: 'Invalid upload id' });
        let rawName = String(req.headers['x-filename'] || 'export.zip');
        try { rawName = decodeURIComponent(rawName); } catch {}
        const safeName = path.basename(rawName).replace(/[^a-zA-Z0-9._ -]/g, '_');
        if (!safeName || !/\.(zip|json)$/i.test(safeName)) return sendJson(res, 400, { ok: false, error: 'Only .zip and .json export files are supported' });
        const dir = path.join(UPLOAD_ROOT, uploadId);
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        const dest = path.join(dir, safeName);
        const ws = fs.createWriteStream(dest, { mode: 0o600 });
        let bytes = 0;
        try {
          for await (const chunk of req) {
            bytes += chunk.length;
            if (bytes > MAX_UPLOAD_BYTES) {
              ws.destroy();
              fs.rmSync(dest, { force: true });
              return sendJson(res, 413, { ok: false, error: 'Uploaded file is too large (max 500 MB)' });
            }
            if (!ws.write(chunk)) await new Promise((r) => ws.once('drain', r));
          }
          await new Promise((resolve, reject) => { ws.on('finish', resolve); ws.on('error', reject); ws.end(); });
          return sendJson(res, 200, { ok: true, name: safeName, bytes });
        } catch (err) {
          ws.destroy();
          fs.rmSync(dest, { force: true });
          return sendJson(res, 500, { ok: false, error: err.message });
        }
      }

      if (pathname === '/api/upload/claudeai' && req.method === 'POST') {
        if (!checkOriginAndHeader(req)) return sendJson(res, 403, { ok: false, error: 'Cross-origin request rejected' });
        if (!isAuthenticated(req)) return sendJson(res, 401, { ok: false, error: 'Authentication required', code: 'auth_required' });
        const body = await readJson(req, 16384);
        const uploadId = String(body.uploadId || '');
        if (!/^[a-zA-Z0-9_-]{8,64}$/.test(uploadId)) return sendJson(res, 400, { ok: false, error: 'Invalid upload id' });
        const dir = path.join(UPLOAD_ROOT, uploadId);
        try {
          const files = fs.existsSync(dir) ? fs.readdirSync(dir).map((f) => path.join(dir, f)) : [];
          if (!files.length) return sendJson(res, 400, { ok: false, error: 'No uploaded files found' });
          const claudeai = require('../electron/ext/claudeai.cjs');
          const result = await claudeai.importFrom(files);
          return sendJson(res, 200, { ok: true, value: result });
        } catch (err) {
          return sendJson(res, 200, { ok: false, error: err.message });
        } finally {
          fs.rmSync(dir, { recursive: true, force: true });
        }
      }

      if (pathname.startsWith('/api/')) {
        return sendJson(res, 404, { ok: false, error: 'Not found' });
      }

      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return sendJson(res, 405, { ok: false, error: 'Method not allowed' }, { Allow: 'GET, HEAD' });
      }

      return serveStatic(req, res, pathname);
    } catch (err) {
      const status = err && err.status ? err.status : 500;
      return sendJson(res, status, { ok: false, error: err && err.message ? err.message : 'Internal server error' });
    }
  });

  const busPort = opts.busPort != null ? opts.busPort : (process.env.SB_PORT != null ? Number(process.env.SB_PORT) : (isPreview ? 0 : 47821));
  runtime.start({ busPort });

  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    clearInterval(ssePing);
    for (const res of sseClients) try { res.end(); } catch {}
    sseClients.clear();
    await new Promise((r) => { try { server.close(() => r()); } catch { r(); } });
    await runtime.shutdown();
  }

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      const addr = server.address();
      const actualPort = typeof addr === 'object' && addr ? addr.port : port;
      const displayHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
      const url = `http://${displayHost}:${actualPort}`;
      resolve({ server, runtime, url, host, port: actualPort, close, authRequired, isPreview });
    });
  });
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log([
      `Switchboard Web App v${PKG_VERSION}`,
      '',
      'Usage: node server/index.cjs [options]',
      '  --port <port>   Port to listen on (default: 3847 or $PORT / $SB_WEB_PORT)',
      '  --host <host>   Host to bind to (default: 127.0.0.1 or $HOST / $SB_WEB_HOST)',
      '  --preview       Run in isolated sample-data preview mode',
      '  --open          Open Switchboard in your default web browser',
      '',
      'Environment variables:',
      '  SB_WEB_PASSWORD  Require a password to open Switchboard in the browser',
      '  SB_DATA_DIR      Directory for database, brain, and encrypted secrets key',
      '  SB_SECRET_KEY    Encryption key/passphrase for saved API keys & tokens',
    ].join('\n'));
    process.exit(0);
  }

  startWebServer({ host: args.host, port: args.port, preview: args.preview })
    .then((inst) => {
      console.log(`SB_WEB_READY=${inst.url}`);
      console.log(`Switchboard Web v${PKG_VERSION}${inst.isPreview ? ' (Preview · sample data)' : ''} running at ${inst.url}`);
      if (inst.authRequired) console.log('Authentication: enabled (SB_WEB_PASSWORD)');
      else if (!isLoopbackHost(inst.host)) {
        console.warn('WARNING: Listening on a non-loopback address without SB_WEB_PASSWORD set. Set SB_WEB_PASSWORD before exposing Switchboard on a network.');
      }
      if (args.open) openBrowserUrl(inst.url);

      let shuttingDown = false;
      const onSignal = () => {
        if (shuttingDown) return;
        shuttingDown = true;
        inst.close().finally(() => process.exit(0));
      };
      process.on('SIGINT', onSignal);
      process.on('SIGTERM', onSignal);
    })
    .catch((err) => {
      console.error('Failed to start Switchboard Web:', err.message);
      process.exit(1);
    });
}

module.exports = { startWebServer, parseArgs };
