import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { Check, Copy, Loader2, RefreshCw, TriangleAlert, X } from 'lucide-react';
import { api, LocalMcpTarget } from '../lib/api';
import { HERE } from '../lib/platform';
import { useStore } from '../lib/store';
import { AgentLogo } from './Logos';
import './connect.css';

export const useConnectAgents = create<{ open: boolean; set: (open: boolean) => void }>((set) => ({ open: false, set: (open) => set({ open }) }));

export type RelayStatus = {
  url: string; mcpUrl: string; enabled: boolean; active: boolean;
  hasToken?: boolean; hasBotToken: boolean;
  lastSync?: { at: number; ok: boolean; error?: string; count?: number } | null;
  apps?: Record<string, number>;
};

export function openRelaySetup() {
  useStore.getState().set({ settingsTab: 'accounts' });
  setTimeout(() => {
    const el = document.querySelector('[data-testid="relay"]');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const inp = document.querySelector<HTMLInputElement>('[data-testid="relay-url"]');
    if (inp) inp.focus();
  }, 160);
}

// {MCP} and {TOKEN} are filled in by the main process when copying (relay:copy), so the token never
// reaches this window. Same setup lines as Settings → Accounts → Switchboard Relay.
type Step = { text: string; value?: string };
export type ConnectApp = { id: string; source: string; label: string; steps: Step[] };
export const CONNECT_APPS: ConnectApp[] = [
  { id: 'grok-bot', source: 'grok-bot', label: 'Grok Bot', steps: [
    { text: 'Plugins → Add custom MCP server. URL:', value: '{MCP}?app=grok-bot' },
    { text: 'Add a header named Authorization with the value:', value: 'Bearer {TOKEN}' },
  ] },
  { id: 'claude', source: 'claude-code', label: 'Claude app & claude.ai', steps: [
    { text: 'Settings → Connectors → Add custom connector, with this URL:', value: '{MCP}?app=claude&key={TOKEN}' },
    { text: 'Turn it on for the chats that should report.' },
  ] },
  { id: 'claude-code', source: 'claude-code', label: 'Claude Code elsewhere', steps: [
    { text: `Run once on each other computer or cloud box (${HERE} already shows up):`, value: 'claude mcp add --transport http --scope user switchboard-relay "{MCP}?app=claude-code" --header "Authorization: Bearer {TOKEN}"' },
  ] },
  { id: 'cursor', source: 'cursor', label: 'Cursor', steps: [
    { text: 'Add to ~/.cursor/mcp.json:', value: '{"mcpServers":{"switchboard-relay":{"url":"{MCP}?app=cursor","headers":{"Authorization":"Bearer {TOKEN}"}}}}' },
  ] },
  { id: 'codex', source: 'codex', label: 'Codex', steps: [
    { text: 'Add to ~/.codex/config.toml:', value: '[mcp_servers.switchboard-relay]\nurl = "{MCP}?app=codex&key={TOKEN}"' },
  ] },
  { id: 'chatgpt', source: 'chatgpt', label: 'ChatGPT', steps: [
    { text: 'Create a custom connector (developer mode), no authentication, with this URL:', value: '{MCP}?app=chatgpt&key={TOKEN}' },
  ] },
];

const APPS = CONNECT_APPS;

// The relay's status. While `watch` is on it pulls from the relay every few seconds, so an app
// that just added the connector shows as connected right away.
export function useRelay(watch: boolean) {
  const [st, setSt] = useState<RelayStatus | null>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!watch) return;
    let live = true;
    setLoaded(false);
    api.call<RelayStatus>('relay:status').then((s) => { if (live) setSt(s); }).catch(() => { if (live) setSt(null); }).finally(() => { if (live) setLoaded(true); });
    const off = api.onEvent((e) => { if (live && e.type === 'relay' && e.status) setSt(e.status); });
    const t = setInterval(() => { api.call<RelayStatus>('relay:sync').then((s) => { if (live && s) setSt(s); }).catch(() => {}); }, 3000);
    return () => { live = false; off(); clearInterval(t); };
  }, [watch]);
  return { st, loaded, setSt };
}

export function useCopySetup() {
  const notify = useStore((s) => s.notify);
  return async (template: string) => {
    try {
      const r = await api.call<{ full: boolean }>('relay:copy', template);
      notify(r.full || !template.includes('{TOKEN}') ? 'Copied' : 'Copied. Replace <BOT_TOKEN> with your agent token.');
    } catch (e: any) { notify(e.message || 'Could not copy'); }
  };
}

// One app's connector setup lines, each with a Copy button.
export function ConnectSteps({ app, st }: { app: ConnectApp; st: RelayStatus | null }) {
  const copy = useCopySetup();
  const shown = (v: string) => v.replaceAll('{MCP}', st?.mcpUrl || '').replaceAll('{TOKEN}', st?.hasBotToken ? '••••••••' : '<BOT_TOKEN>');
  return (<>
    {app.steps.map((s, i) => (
      <div key={i} className="ca-step">
        <span>{app.steps.length > 1 ? `${i + 1}. ` : ''}{s.text}</span>
        {s.value && (
          <div className="ca-val">
            <span className="mono" title={shown(s.value)}>{shown(s.value)}</span>
            <button className="ca-btn" onClick={() => copy(s.value!)}><Copy size={12} />Copy</button>
          </div>
        )}
      </div>
    ))}
  </>);
}

export function ConnectState({ on, waiting = false }: { on: boolean; waiting?: boolean }) {
  if (on) return <span className="ca-state on" data-testid="connect-state"><Check size={11} />Connected</span>;
  return waiting
    ? <span className="ca-state" data-testid="connect-state"><Loader2 size={11} className="bt-spin" />Waiting for it to connect</span>
    : <span className="ca-state" data-testid="connect-state">Not connected</span>;
}

// "Connect your agents": 1-click local MCP for apps on this computer, plus Switchboard Relay for cloud & remote apps.
export default function ConnectAgents() {
  const { open, set } = useConnectAgents();
  const { notify } = useStore();
  const { st, loaded, setSt } = useRelay(open);
  const [local, setLocal] = useState<Record<string, LocalMcpTarget>>({});
  const [localBusy, setLocalBusy] = useState<string | null>(null);
  const [relayBusy, setRelayBusy] = useState(false);
  const [botToken, setBotToken] = useState('');

  useEffect(() => {
    if (!open) return;
    api.localMcpStatus().then(setLocal).catch(() => {});
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); set(false); } };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [open]);
  if (!open) return null;

  const setUp = !!st?.url;
  const isOn = (id: string) => !!st?.apps?.[id];
  const openSettings = () => { set(false); openRelaySetup(); };
  const count = APPS.filter((a) => isOn(a.id)).length;
  const syncFailed = !!(st?.active && st?.lastSync && !st.lastSync.ok);

  const toggleLocal = async (target: LocalMcpTarget, mode: 'local' | 'relay' = 'local') => {
    const k = `${target.id}:${mode}`;
    setLocalBusy(k);
    try {
      const installed = mode === 'relay' ? target.installedRelay : target.installedLocal;
      const next = installed
        ? await api.localMcpRemove(target.id, { mode })
        : await api.localMcpInstall(target.id, { mode });
      setLocal(next);
      notify(installed ? `Removed Switchboard from ${target.label}` : `Connected ${target.label}. ${target.note}`);
    } catch (e: any) { notify(e.message); }
    setLocalBusy(null);
  };

  const turnRelayOn = async () => {
    setRelayBusy(true);
    try {
      const next = await api.call<RelayStatus>('relay:configure', { enabled: true });
      setSt(next);
      notify(next.lastSync && !next.lastSync.ok ? (next.lastSync.error || 'Relay did not answer') : 'Switchboard Relay turned on');
    } catch (e: any) { notify(e.message); }
    setRelayBusy(false);
  };

  const retrySync = async () => {
    setRelayBusy(true);
    try { setSt(await api.call<RelayStatus>('relay:sync')); } catch (e: any) { notify(e.message); }
    setRelayBusy(false);
  };

  const saveBotToken = async () => {
    if (!botToken.trim()) return;
    setRelayBusy(true);
    try {
      const next = await api.call<RelayStatus>('relay:configure', { botToken: botToken.trim() });
      setSt(next);
      setBotToken('');
      notify('Agent token saved — Copy now fills it in automatically.');
    } catch (e: any) { notify(e.message); }
    setRelayBusy(false);
  };

  const localList = Object.values(local);

  return createPortal(
    <div className="ca-back" onMouseDown={() => set(false)}>
      <div className="ca" role="dialog" aria-label="Connect your agents" data-testid="connect-agents" onMouseDown={(e) => e.stopPropagation()}>
        <div className="ca-head">
          <b>Connect your agents</b>
          {loaded && <span className={`ca-status ${st?.active ? 'on' : ''}`} data-testid="connect-status">{st?.active ? 'Relay connected' : setUp ? 'Relay off' : 'Relay not set up'}</span>}
          {setUp && <span className="ca-count">{count} / {APPS.length} connected</span>}
          <button className="ca-x" onClick={() => set(false)} aria-label="Close"><X size={15} /></button>
        </div>
        <p className="ca-lede">Connect local apps in one click, or add the Switchboard Relay connector to cloud &amp; remote agents.</p>
        <div className="ca-list">
          {localList.length > 0 && (
            <div className="ca-sec" data-testid="connect-local">
              <div className="ca-sec-h">On {HERE} · 1-click local MCP (no Relay needed)</div>
              {localList.map((t) => (
                <div key={t.id} className={`ca-row ${t.installedLocal ? 'done' : ''}`} data-testid={`local-mcp-${t.id}`}>
                  <div className="ca-row-head">
                    <AgentLogo source={t.id === 'cursor' ? 'cursor' : 'claude-code'} size={15} />
                    <b>{t.label}</b>
                    <span className={`ca-state ${t.installedLocal ? 'on' : ''}`}>
                      {t.installedLocal ? <><Check size={11} />Connected</> : t.staleLocal ? 'Needs update' : 'Not connected'}
                    </span>
                    <button
                      className={`ca-btn ${t.installedLocal ? 'ghost' : ''}`}
                      data-testid={`local-mcp-btn-${t.id}`}
                      disabled={localBusy === `${t.id}:local`}
                      onClick={() => toggleLocal(t, 'local')}
                    >
                      {t.installedLocal ? 'Disconnect' : t.staleLocal ? 'Update' : 'Connect'}
                    </button>
                  </div>
                  <div className="ca-step">
                    <span className="mono" title={t.configPath} style={{ fontSize: 11, color: 'var(--ink-3)' }}>{t.configPath}</span>
                    {t.installedLocal && <span style={{ fontSize: 11.5 }}>{t.note}</span>}
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="ca-sec-h">Anywhere &amp; cloud · via Switchboard Relay</div>
          {loaded && !setUp && (
            <div className="ca-wait" data-testid="connect-waiting">
              <span>Waiting for the relay to be set up.</span>
              <button className="ca-btn" onClick={openSettings}>Set up Relay</button>
            </div>
          )}
          {setUp && (
            <>
              {!st?.active && (
                <div className="ca-wait">
                  <span>The relay is saved but switched off, so nothing will show until it's on.</span>
                  {st?.hasToken && <button className="ca-btn" disabled={relayBusy} onClick={turnRelayOn}>Turn on</button>}
                  <button className="ca-btn ghost" onClick={openSettings}>Settings</button>
                </div>
              )}
              {syncFailed && (
                <div className="ca-wait err">
                  <TriangleAlert size={14} style={{ flex: 'none', color: 'var(--red)' }} />
                  <span>{st?.lastSync?.error || 'Relay sync failed.'}</span>
                  <button className="ca-btn" disabled={relayBusy} onClick={retrySync}><RefreshCw size={11} />Retry</button>
                  <button className="ca-btn ghost" onClick={openSettings}>Fix</button>
                </div>
              )}
              {APPS.map((a) => (
                <div key={a.id} className={`ca-row ${isOn(a.id) ? 'done' : ''}`} data-testid={`connect-${a.id}`}>
                  <div className="ca-row-head">
                    <AgentLogo source={a.source} size={15} />
                    <b>{a.label}</b>
                    {a.id === 'cursor' && st?.hasBotToken && local.cursor && (
                      <button className="ca-btn ghost" disabled={localBusy === 'cursor:relay'} onClick={() => toggleLocal(local.cursor, 'relay')}>
                        {local.cursor.installedRelay ? 'Remove from mcp.json' : 'Auto-add to mcp.json'}
                      </button>
                    )}
                    <ConnectState on={isOn(a.id)} />
                  </div>
                  <ConnectSteps app={a} st={st} />
                </div>
              ))}
              {!st?.hasBotToken && (
                <div className="ca-wait">
                  <input type="password" className="ca-in mono" placeholder="Save BOT_TOKEN so Copy fills it in…" value={botToken} onChange={(e) => setBotToken(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') saveBotToken(); }} />
                  <button className="ca-btn" disabled={relayBusy || !botToken.trim()} onClick={saveBotToken}>Save token</button>
                </div>
              )}
              {count === APPS.length && <p className="ca-hint"><Check size={12} /> All connected.</p>}
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
