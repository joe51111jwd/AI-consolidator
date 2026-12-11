import { create } from 'zustand';

export interface PickerRequest {
  mode: 'folder' | 'file';
  title: string;
  ext?: string[];
  startDir?: string;
  resolve: (value: any) => void;
}

export interface WebState {
  mode: 'electron' | 'web';
  authChecked: boolean;
  authRequired: boolean;
  authenticated: boolean;
  preview: boolean;
  version: string;
  sseStatus: 'idle' | 'connecting' | 'connected' | 'reconnecting';
  picker: PickerRequest | null;
}

const isElectronEnv = () => typeof window !== 'undefined' && !!window.sbBridge && window.sbBridge.mode !== 'web';

export function detectClientPlatform(): string {
  if (typeof navigator === 'undefined') return 'linux';
  const ua = ((navigator as any).userAgentData?.platform || navigator.platform || navigator.userAgent || '').toLowerCase();
  if (ua.includes('mac') || ua.includes('iphone') || ua.includes('ipad')) return 'darwin';
  if (ua.includes('win')) return 'win32';
  return 'linux';
}

export const useWebState = create<WebState>(() => ({
  mode: isElectronEnv() ? 'electron' : 'web',
  authChecked: isElectronEnv(),
  authRequired: false,
  authenticated: isElectronEnv(),
  preview: false,
  version: '',
  sseStatus: isElectronEnv() ? 'connected' : 'idle',
  picker: null,
}));

const listeners = new Set<(ev: any) => void>();
let eventSource: EventSource | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let retryDelay = 1000;
let hadConnection = false;
const openedAuthUrls = new Set<string>();

function dispatchLocalEvent(ev: any) {
  for (const fn of listeners) {
    try { fn(ev); } catch {}
  }
}

export async function copyToClipboard(text: string): Promise<void> {
  const s = String(text ?? '');
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(s);
      return;
    } catch { /* fall back to textarea copy on non-HTTPS origins */ }
  }
  if (typeof document === 'undefined') return;
  const ta = document.createElement('textarea');
  ta.value = s;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  ta.style.top = '0';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); } finally { document.body.removeChild(ta); }
}

function pickLocalFiles({ accept, multiple = false, testId }: { accept: string; multiple?: boolean; testId: string }): Promise<File[] | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.dataset.testid = testId;
    input.style.position = 'fixed';
    input.style.left = '-9999px';
    input.style.opacity = '0';
    let done = false;
    const finish = (files: File[] | null) => {
      if (done) return;
      done = true;
      window.removeEventListener('focus', onFocus);
      setTimeout(() => { try { input.remove(); } catch {} }, 100);
      resolve(files);
    };
    const onFocus = () => {
      setTimeout(() => {
        if (!done && (!input.files || input.files.length === 0)) finish(null);
      }, 400);
    };
    input.addEventListener('change', () => {
      const arr = input.files ? Array.from(input.files) : [];
      finish(arr.length ? arr : null);
    });
    input.addEventListener('cancel', () => finish(null));
    document.body.appendChild(input);
    window.addEventListener('focus', onFocus);
    input.click();
  });
}

function openServerPicker(req: Omit<PickerRequest, 'resolve'>): Promise<any> {
  return new Promise((resolve) => {
    const prev = useWebState.getState().picker;
    if (prev) prev.resolve(null);
    useWebState.setState({ picker: { ...req, resolve } });
  });
}

export function resolveServerPicker(value: any) {
  const cur = useWebState.getState().picker;
  useWebState.setState({ picker: null });
  if (cur) cur.resolve(value);
}

function handleServerEvent(ev: any) {
  if (!ev || typeof ev !== 'object') return;
  // Auto-open OAuth consent pages in a new browser tab (once per unique URL).
  if ((ev.type === 'gmail-auth' || ev.type === 'claude-auth') && ev.status === 'waiting' && typeof ev.url === 'string' && /^https?:\/\//.test(ev.url)) {
    if (!openedAuthUrls.has(ev.url)) {
      openedAuthUrls.add(ev.url);
      if (openedAuthUrls.size > 40) openedAuthUrls.clear();
      try { window.open(ev.url, '_blank', 'noopener,noreferrer'); } catch {}
    }
  }
  // Browser Notifications for web mode (electron/ext/notify.cjs pushes `notify` over SSE).
  if (ev.type === 'notify' && ev.notification) {
    const n = ev.notification;
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      try {
        const bn = new Notification(n.title || 'Switchboard', { body: n.body || '', icon: './favicon.svg' });
        bn.onclick = () => {
          try { window.focus(); } catch {}
          if (n.open) dispatchLocalEvent({ type: 'notify-open', id: n.open });
          bn.close();
        };
      } catch {}
    } else if (n.kind === 'sample') {
      dispatchLocalEvent({ type: 'toast', text: `${n.title}: ${n.body}` });
    }
  }
  dispatchLocalEvent(ev);
}

export function stopEventStream() {
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  if (eventSource) {
    try { eventSource.close(); } catch {}
    eventSource = null;
  }
  useWebState.setState({ sseStatus: 'idle' });
}

export function startEventStream() {
  if (useWebState.getState().mode !== 'web') return;
  if (!useWebState.getState().authenticated) return;
  if (eventSource) return;
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }

  useWebState.setState({ sseStatus: hadConnection ? 'reconnecting' : 'connecting' });
  const es = new EventSource('/api/events');
  eventSource = es;

  es.addEventListener('ready', () => {
    const reconnected = hadConnection;
    hadConnection = true;
    retryDelay = 1000;
    useWebState.setState({ sseStatus: 'connected' });
    if (reconnected) dispatchLocalEvent({ type: 'entities-changed' });
  });

  es.onmessage = (msg) => {
    try { handleServerEvent(JSON.parse(msg.data)); } catch {}
  };

  es.onerror = () => {
    if (eventSource !== es) return;
    try { es.close(); } catch {}
    eventSource = null;
    if (!useWebState.getState().authenticated) {
      useWebState.setState({ sseStatus: 'idle' });
      return;
    }
    useWebState.setState({ sseStatus: 'reconnecting' });
    const delay = retryDelay;
    retryDelay = Math.min(10000, retryDelay * 1.6);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      // Verify auth still holds before endlessly reconnecting if a session expired.
      checkWebAuth().then((ok) => { if (ok) startEventStream(); }).catch(() => startEventStream());
    }, delay);
  };
}

export async function checkWebAuth(): Promise<boolean> {
  if (useWebState.getState().mode !== 'web') return true;
  try {
    const r = await fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' });
    const j = await r.json();
    const authed = !j.authRequired || !!j.authenticated;
    useWebState.setState({
      authChecked: true,
      authRequired: !!j.authRequired,
      authenticated: authed,
      preview: !!j.preview,
      version: j.version || '',
    });
    if (authed) startEventStream();
    else stopEventStream();
    return authed;
  } catch {
    useWebState.setState({ authChecked: true });
    return useWebState.getState().authenticated;
  }
}

export async function webLogin(password: string): Promise<{ ok: boolean; error?: string }> {
  const r = await fetch('/api/auth/login', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Switchboard-Web': '1' },
    body: JSON.stringify({ password }),
  });
  const j = await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
  if (r.ok && j.ok) {
    useWebState.setState({ authChecked: true, authenticated: true });
    startEventStream();
    return { ok: true };
  }
  return { ok: false, error: j.error || 'Sign-in failed' };
}

export async function webLogout(): Promise<void> {
  stopEventStream();
  await fetch('/api/auth/logout', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'X-Switchboard-Web': '1' },
  }).catch(() => {});
  useWebState.setState({ authenticated: !useWebState.getState().authRequired });
}

async function rpcCall(channel: string, args: any[]): Promise<any> {
  const r = await fetch('/api/rpc', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Switchboard-Web': '1' },
    body: JSON.stringify({ channel, args }),
  });
  if (r.status === 401) {
    stopEventStream();
    useWebState.setState({ authRequired: true, authenticated: false });
    throw new Error('Sign in required');
  }
  const j = await r.json().catch(() => ({ ok: false, error: `Server returned HTTP ${r.status}` }));
  if (!r.ok || !j.ok) throw new Error(j.error || `Request failed (HTTP ${r.status})`);
  return j.value;
}

async function uploadClaudeAiExport(files: File[]): Promise<any> {
  const uploadId = `sb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  for (const file of files) {
    const r = await fetch('/api/upload/file', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'X-Switchboard-Web': '1',
        'X-Upload-Id': uploadId,
        'X-Filename': encodeURIComponent(file.name),
        'Content-Type': 'application/octet-stream',
      },
      body: file,
    });
    const j = await r.json().catch(() => ({ ok: false, error: `Upload failed (HTTP ${r.status})` }));
    if (!r.ok || !j.ok) throw new Error(j.error || `Could not upload ${file.name}`);
  }
  const fin = await fetch('/api/upload/claudeai', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Switchboard-Web': '1' },
    body: JSON.stringify({ uploadId }),
  });
  const j = await fin.json().catch(() => ({ ok: false, error: `Import failed (HTTP ${fin.status})` }));
  if (!fin.ok || !j.ok) throw new Error(j.error || 'Import failed');
  return j.value;
}

async function webCall(channel: string, ...args: any[]): Promise<any> {
  if (channel === 'open:external') {
    const url = String(args[0] || '');
    if (/^https?:\/\//.test(url)) window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }
  if (channel === 'clipboard') {
    await copyToClipboard(String(args[0] ?? ''));
    return;
  }
  if (channel === 'open:path') {
    const p = String(args[0] || '');
    if (p) {
      await copyToClipboard(p);
      dispatchLocalEvent({ type: 'toast', text: `Copied path: ${p}` });
    }
    return;
  }
  if (channel === 'relay:copy') {
    const res = await rpcCall(channel, args);
    if (res && typeof res.text === 'string') await copyToClipboard(res.text);
    return { full: !!(res && res.full) };
  }
  if (channel === 'folders:pick') {
    return openServerPicker({ mode: 'folder', title: 'Choose a folder on this server' });
  }
  if (channel === 'granola:pickCache') {
    const st = await rpcCall('granola:status', []).catch(() => null);
    return openServerPicker({
      mode: 'file',
      title: 'Choose Granola cache JSON',
      ext: ['.json'],
      startDir: st && st.dir ? st.dir : undefined,
    });
  }
  if (channel === 'gmail:importClientJson' && !args[0]) {
    const files = await pickLocalFiles({ accept: '.json,application/json', multiple: false, testId: 'web-file-input-gmail' });
    if (!files || !files[0]) return null;
    const raw = await files[0].text();
    return rpcCall('gmail:importClientJson', [raw]);
  }
  if (channel === 'claudeai:import' && (!Array.isArray(args[0]) || args[0].length === 0)) {
    const files = await pickLocalFiles({ accept: '.zip,.json', multiple: true, testId: 'web-file-input-claudeai' });
    if (!files || !files.length) return null;
    return uploadClaudeAiExport(files);
  }
  if (channel === 'preview:open') {
    const res = await rpcCall(channel, args);
    if (res && typeof res.url === 'string') window.open(res.url, '_blank', 'noopener');
    return res;
  }
  return rpcCall(channel, args);
}

export function initWebBridge() {
  if (typeof window === 'undefined') return;
  if (window.sbBridge) {
    useWebState.setState({
      mode: window.sbBridge.mode === 'web' ? 'web' : 'electron',
      authChecked: true,
      authenticated: true,
      sseStatus: 'connected',
    });
    return;
  }
  window.sbBridge = {
    call: webCall,
    onEvent: (fn: (ev: any) => void) => {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
    platform: detectClientPlatform(),
    mode: 'web',
  };
  useWebState.setState({ mode: 'web' });
}

initWebBridge();
