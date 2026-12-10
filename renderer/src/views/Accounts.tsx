import React, { useEffect, useState } from 'react';
import {
  Plus, LogIn, LogOut, Trash2, Copy, X, KeyRound, Check, RefreshCw, Terminal,
  ExternalLink, TriangleAlert, ChevronRight, Compass, FolderOpen, Plug, Upload, ShieldCheck,
} from 'lucide-react';
import { useStore } from '../lib/store';
import { api, Account, ClaudeAuth, ConnectionsCheck, GranolaStatus } from '../lib/api';
import { SOURCE, tokens } from '../lib/format';
import { AgentLogo } from '../components/Logos';
import { useTour } from '../components/Tour';
import RelaySettings from '../components/RelaySettings';
import NotifySettings from '../components/NotifySettings';
import ContextSettings from '../components/ContextSettings';
import ClaudeAiImport from '../components/ClaudeAiImport';
import { CONNECT_APPS, ConnectApp, ConnectState, ConnectSteps, openRelaySetup, useConnectAgents, useRelay } from '../components/ConnectAgents';
import { HERE, isMac, isWindows } from '../lib/platform';

type Kind = { kind: string; label: string; blurb: string };
const KINDS: Kind[] = [
  { kind: 'claude-code', label: 'Claude account', blurb: 'Your Claude login, through Claude Code.' },
  { kind: 'gmail', label: 'Gmail', blurb: 'Read-only, with Google sign-in.' },
  { kind: 'granola', label: 'Granola', blurb: `Meeting notes on ${HERE}.` },
];
// Key-based and rarely used sources stay out of the way.
const ADVANCED: Kind[] = [
  { kind: 'codex', label: 'Codex', blurb: 'Codex CLI sessions.' },
  { kind: 'cursor', label: 'Cursor cloud agents', blurb: 'Uses a Cursor API key.' },
  { kind: 'anthropic-api', label: 'Claude API key', blurb: 'Chats billed to an Anthropic key.' },
  { kind: 'openai-compatible', label: 'Grok API or other model API', blurb: 'Any OpenAI-compatible key. Defaults to xAI.' },
];
// Bots you add here; Codex stays under Advanced and Claude Code on this Mac shows up by itself.
const BOT_APPS = CONNECT_APPS.filter((a) => ['grok-bot', 'claude', 'chatgpt', 'cursor'].includes(a.id));
const PERMISSIONS: [string, string][] = [['default', 'Ask first'], ['acceptEdits', 'Edit files'], ['bypassPermissions', 'Full access']];

function grokText(sb: string) {
  return [
    `You can reach my other AI agents on my ${isMac ? 'Mac' : 'computer'} through Switchboard.`,
    `Run "${sb} cards" to list them, and "${sb} send --from grok-bot --wait <card name> <message>" to hand one a task and get its reply.`,
    `Add notes everyone should know with "${sb} brain append <note>".`,
  ].join('\n');
}

function freeClaudeDir(accounts: Account[]) {
  const used = new Set(accounts.filter((a) => a.kind === 'claude-code').map((a) => (a.config.configDir || '~/.claude').replace(/\/$/, '')));
  if (!used.has('~/.claude')) return '~/.claude';
  for (let i = 2; ; i++) if (!used.has(`~/.claude-${i}`)) return `~/.claude-${i}`;
}

function planLabel(p?: string | null) {
  if (!p) return null;
  const m: Record<string, string> = { max: 'Max', pro: 'Pro', team: 'Team', enterprise: 'Enterprise', free: 'Free' };
  return m[p.toLowerCase()] || p.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

// Sign-in state for one Claude account card. Each card has its own Claude Code folder, so two
// plans on the same email (for example a Team org and a personal Max plan) stay separate.
function ClaudeSignIn({ a, all }: { a: Account; all: Account[] }) {
  const { notify } = useStore();
  const live = useStore((s) => s.auth[a.id]);
  const st: ClaudeAuth | undefined = a.config.auth;
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!st || Date.now() - st.checkedAt > 10 * 60000) api.claudeStatus(a.id).catch(() => {}); }, [a.id]);
  const waiting = live?.phase === 'waiting';
  const twin = st?.loggedIn && all.find((b) => b.id !== a.id && b.kind === 'claude-code' && b.config.auth?.loggedIn
    && b.config.auth.email === st.email && (st.orgId && b.config.auth.orgId ? b.config.auth.orgId === st.orgId : (b.config.auth.org || '') === (st.org || '') && (b.config.auth.plan || '') === (st.plan || '')));
  const signIn = async () => {
    try { const r = await api.claudeLogin(a.id); notify(r.loggedIn ? `${a.label} is signed in` : 'Sign-in did not finish'); }
    catch (e: any) { if (!/cancel/i.test(e.message)) notify(e.message); }
  };
  const check = async () => { setBusy(true); await api.claudeStatus(a.id).catch(() => {}); setBusy(false); };
  return (
    <div className="signin" data-testid={`claude-auth-${a.id}`}>
      {waiting ? (
        <div className="signin-row"><span className="status running"><i /></span><span>Finish in the browser and pick the organization for this card.</span></div>
      ) : st?.loggedIn ? (
        <div className="signin-row">
          <span className="chip green"><Check size={11} />Signed in</span>
          <span className="who">{st.email || 'claude.ai account'}{st.org ? ` · ${st.org}` : ''}{st.plan ? ` · ${planLabel(st.plan)}` : ''}</span>
        </div>
      ) : st && !st.cli ? (
        <div className="signin-row"><span className="chip amber"><TriangleAlert size={11} />Claude Code not found</span><span className="who">Install it, then Check.</span></div>
      ) : st ? (
        <div className="signin-row"><span className="chip amber"><KeyRound size={11} />Not signed in</span></div>
      ) : <div className="signin-row hint">Checking…</div>}
      {twin && <div className="hint" style={{ color: 'var(--amber)' }}>Same login as {twin.label}. Sign out here and sign in again with the other organization.</div>}
      {live?.phase === 'error' && live.error && !/cancel/i.test(live.error) && <div className="hint" style={{ color: 'var(--red)' }}>{live.error}</div>}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {waiting ? (<>
          {live?.url && <button className="btn" onClick={() => api.openExternal(live.url!)}><ExternalLink size={13} />Open sign-in page</button>}
          <button className="btn" onClick={() => api.claudeLoginCancel(a.id)}>Cancel</button>
        </>) : st?.loggedIn ? (<>
          <button className="btn" disabled={busy} onClick={check}><RefreshCw size={13} />Check</button>
          <button className="btn" onClick={async () => { await api.claudeLogout(a.id).catch((e) => notify(e.message)); }}><LogOut size={13} />Sign out</button>
        </>) : (<>
          <button className="btn accent" onClick={signIn}><LogIn size={13} />Sign in</button>
          <button className="btn" disabled={busy} onClick={check}><RefreshCw size={13} />Check</button>
          <button className="btn ghost" title={isMac ? "Open Terminal in this account's folder and type /login" : "Copy the command that starts Claude Code in this account's folder, then type /login"} onClick={async () => {
            const cmd = await api.loginAccount(a.id);
            if (isMac) { notify('Opened Terminal. Type /login there.'); return; }
            api.copy(cmd); notify(`Copied. Run it in a terminal, then type /login: ${cmd}`);
          }}><Terminal size={13} />Terminal</button>
        </>)}
      </div>
    </div>
  );
}

// Folders this Claude account is dedicated to: new work started in them always uses it.
function Dedicated({ a, map, onChange }: { a: Account; map: Record<string, string>; onChange: (m: Record<string, string>) => void }) {
  const [dir, setDir] = useState('');
  const [expanded, setExpanded] = useState(false);
  const mine = Object.entries(map).filter(([, id]) => id === a.id).map(([p]) => p);
  const add = (value?: string) => {
    const p = (value ?? dir).trim().replace(/\/+$/, '');
    if (!p) return;
    onChange({ ...map, [p]: a.id }); setDir('');
  };
  const browse = async () => {
    const picked = await api.pickFolder().catch(() => null);
    if (picked?.path) add(picked.path);
  };
  const remove = (p: string) => { const m = { ...map }; delete m[p]; onChange(m); };
  if (!mine.length && !expanded) {
    return (
      <div className="dedicated" data-testid={`dedicated-${a.id}`}>
        <button className="disclose" style={{ padding: '2px 0' }} onClick={() => setExpanded(true)}>
          <FolderOpen size={12} />Assign dedicated folders…
        </button>
      </div>
    );
  }
  return (
    <div className="dedicated" data-testid={`dedicated-${a.id}`}>
      <div className="hint">Dedicated to {mine.length ? '' : 'no folders yet. New work in a folder added here always uses this account.'}</div>
      {mine.length > 0 && <div className="chips">{mine.map((p) => (
        <span key={p} className="chip mono" title={p}>{p}<button className="icon-btn" aria-label={`Remove ${p}`} onClick={() => remove(p)}><X size={11} /></button></span>
      ))}</div>}
      <div style={{ display: 'flex', gap: 6 }}>
        <input className="mono" style={{ flex: 1, minWidth: 0 }} placeholder="~/Projects/client-site" value={dir} onChange={(e) => setDir(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add(); }} />
        <button className="btn ghost" title="Pick folder" onClick={browse}><FolderOpen size={13} /></button>
        <button className="btn" disabled={!dir.trim()} onClick={() => add()}><Plus size={13} />Add folder</button>
      </div>
    </div>
  );
}

// Live cache check for a Granola card so the user knows immediately if meetings are being read.
function GranolaCardStatus({ a }: { a: Account }) {
  const [st, setSt] = useState<GranolaStatus | null>(null);
  useEffect(() => { api.granolaStatus(a.id).then(setSt).catch(() => {}); }, [a.id, a.config?.path]);
  if (!st) return null;
  return (
    <div className="signin-row" data-testid={`granola-status-${a.id}`}>
      {st.found ? (
        <>
          <span className="chip green"><Check size={11} />Connected</span>
          <span className="who">{st.meetings} meeting{st.meetings === 1 ? '' : 's'}{st.name ? ` · ${st.name}` : ''}</span>
        </>
      ) : (
        <>
          <span className="chip amber"><TriangleAlert size={11} />Cache not found</span>
          <span className="who">Open Granola once or pick its cache file in Edit.</span>
        </>
      )}
    </div>
  );
}

// Live key test button for Cursor & API key cards.
function ApiKeyTest({ a }: { a: Account }) {
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<{ ok: boolean; detail: string } | null>(null);
  const test = async () => {
    setBusy(true); setRes(null);
    try { setRes(await api.testAccount(a.id)); }
    catch (e: any) { setRes({ ok: false, detail: e.message }); }
    setBusy(false);
  };
  return (
    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
      <button className="btn" disabled={busy || !a.secrets?.key} onClick={test}>
        <RefreshCw size={12} className={busy ? 'spin' : ''} />Test key
      </button>
      {res && (
        <span className={`chip ${res.ok ? 'green' : 'amber'}`} title={res.detail}>
          {res.ok ? <Check size={11} /> : <TriangleAlert size={11} />}{res.ok ? res.detail : 'Failed'}
        </span>
      )}
      {res && !res.ok && <span className="hint" style={{ color: 'var(--red)', width: '100%' }}>{res.detail}</span>}
    </div>
  );
}

type GrokStatus = { enabled: boolean; installed: boolean; running: boolean; signedIn: boolean; bots: number; cache: boolean };

// A bot is added by adding the Switchboard connector to it: it counts once it has connected.
function AddBot({ app, hasAccount, onDone, onBack, onSetupRelay }: { app: ConnectApp; hasAccount: boolean; onDone: () => void; onBack: () => void; onSetupRelay: () => void }) {
  const { st, loaded, setSt } = useRelay(true);
  const notify = useStore((s) => s.notify);
  const [busy, setBusy] = useState(false);
  const [botToken, setBotToken] = useState('');
  const on = !!st?.apps?.[app.id];
  const syncFailed = !!(st?.active && st?.lastSync && !st.lastSync.ok);
  const finish = async () => {
    try {
      if (app.id === 'grok-bot' && !hasAccount) await api.saveAccount({ kind: 'grok-bot', label: 'Grok Bot', config: {} });
    } catch (e: any) { notify(e.message); return; }
    onDone(); notify(`${app.label} connected`);
  };
  const connectCursorLocal = async () => {
    setBusy(true);
    try {
      await api.localMcpInstall('cursor', { mode: 'local' });
      onDone();
      notify('Connected Cursor locally via ~/.cursor/mcp.json. Reload Cursor to use Switchboard tools.');
    } catch (e: any) { notify(e.message); }
    setBusy(false);
  };
  const turnOn = async () => {
    setBusy(true);
    try { setSt(await api.call('relay:configure', { enabled: true })); }
    catch (e: any) { notify(e.message); }
    setBusy(false);
  };
  const saveBotToken = async () => {
    if (!botToken.trim()) return;
    setBusy(true);
    try { setSt(await api.call('relay:configure', { botToken: botToken.trim() })); setBotToken(''); notify('Agent token saved'); }
    catch (e: any) { notify(e.message); }
    setBusy(false);
  };

  if (loaded && !st?.url) return (
    <div className="form" data-testid="add-bot">
      <p className="hint">Cloud &amp; remote bots connect through Switchboard Relay, which isn't set up yet. Set it up under Connections on this page, then come back here.</p>
      {app.id === 'cursor' && (
        <div className="well" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ flex: 1 }}>Using Cursor on {HERE}? You can connect it directly in 1 click without Relay.</span>
          <button className="btn primary" disabled={busy} onClick={connectCursorLocal}>Connect locally</button>
        </div>
      )}
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="btn primary" onClick={onSetupRelay}>Set up Relay</button>
        <button className="btn" onClick={onBack}>Back</button>
      </div>
    </div>
  );
  return (
    <div className="form" data-testid="add-bot">
      <p className="hint">Add the Switchboard connector in {app.label}. It shows up here the moment it connects.</p>
      {st && !st.active && (
        <div className="well" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ flex: 1, color: 'var(--amber)' }}>Switchboard Relay is switched off, so connections won't appear yet.</span>
          {st.hasToken && <button className="btn primary" disabled={busy} onClick={turnOn}>Turn Relay on</button>}
        </div>
      )}
      {syncFailed && (
        <div className="well err" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ flex: 1 }}>{st?.lastSync?.error || 'Relay sync failed'}</span>
          <button className="btn" onClick={onSetupRelay}>Fix Relay</button>
        </div>
      )}
      <ConnectSteps app={app} st={st} />
      {st && !st.hasBotToken && (
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input type="password" className="mono" style={{ flex: 1, minWidth: 0, border: '1px solid var(--line-2)', borderRadius: 9, padding: '6px 10px', background: 'var(--card)' }}
            placeholder="Save BOT_TOKEN so Copy fills it in…" value={botToken} onChange={(e) => setBotToken(e.target.value)} />
          <button className="btn" disabled={busy || !botToken.trim()} onClick={saveBotToken}>Save</button>
        </div>
      )}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <ConnectState on={on} waiting={!!st?.active && !syncFailed} />
        <span className="spacer" />
        <button className="btn" onClick={onBack}>Back</button>
        <button className="btn primary" data-testid="add-bot-done" disabled={!on} onClick={finish}>Done</button>
      </div>
    </div>
  );
}

function KindButton({ k, onPick }: { k: Kind; onPick: (k: Kind) => void }) {
  return (
    <button className="due-item" onClick={() => onPick(k)}>
      <span style={{ display: 'grid', placeItems: 'center' }}><AgentLogo source={k.kind} size={16} /></span>
      <div><div className="t">{k.label}</div><div className="s">{k.blurb}</div></div>
    </button>
  );
}

function Toggle({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return <button role="switch" aria-checked={on} aria-label={label} className={`switch ${on ? 'on' : ''}`} onClick={() => onChange(!on)} />;
}

export default function Accounts() {
  const { accounts, entities, notify, connections, gmailAuth } = useStore();
  const [edit, setEdit] = useState<any | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const [split, setSplit] = useState(true);
  const [tools, setTools] = useState<{ on: boolean; results: string[] } | null>(null);
  const [toolsBusy, setToolsBusy] = useState(false);
  const [grok, setGrok] = useState<GrokStatus | null>(null);
  const [grokAuto, setGrokAuto] = useState(true);
  const [claudeApp, setClaudeApp] = useState(true);
  const [axOk, setAxOk] = useState<boolean | null>(null);
  const [dedicated, setDedicated] = useState<Record<string, string>>({});
  const [detected, setDetected] = useState<string[]>([]);
  const [gmailBusy, setGmailBusy] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const [bus, setBus] = useState<{ tokenFile: string; port: string | null } | null>(null);
  const [checkBusy, setCheckBusy] = useState(false);
  const [checkReport, setCheckReport] = useState<ConnectionsCheck | null>(null);
  const sbPath = isWindows ? '~\\.switchboard\\bin\\sb.cmd' : '~/.switchboard/bin/sb';
  const [keysWhere, setKeysWhere] = useState('');
  useEffect(() => {
    useStore.getState().refresh(true);
    api.getSetting('splitUsage', true).then(setSplit);
    api.detect().then((d) => setDetected(d.claude));
    api.busInfo().then(setBus);
    api.call('agentTools:get').then(setTools).catch(() => {});
    api.call('grokbot:status').then(setGrok).catch(() => {});
    api.call<string>('secrets:where').then(setKeysWhere).catch(() => {});
    api.getSetting('grokAutoSend', true).then(setGrokAuto);
    api.getSetting('claudeAppSessions', true).then((v) => setClaudeApp(v !== false));
    const checkAx = () => api.call('perm:status').then((p: { accessibility: boolean }) => setAxOk(p.accessibility)).catch(() => {});
    checkAx(); window.addEventListener('focus', checkAx);
    api.getSetting<Record<string, string>>('accountForPath', {}).then((m) => setDedicated(m || {}));
    return () => window.removeEventListener('focus', checkAx);
  }, []);
  const saveDedicated = (m: Record<string, string>) => { setDedicated(m); api.setSetting('accountForPath', m); };
  const setAgentTools = async (on: boolean) => {
    setToolsBusy(true); setTools((t) => ({ results: [], ...t, on }));
    try { setTools(await api.call('agentTools:set', on)); } catch (e: any) { notify(e.message); }
    setToolsBusy(false);
  };
  const setGrokOn = async (on: boolean) => { try { setGrok(await api.call('grokbot:setEnabled', on)); refresh(); } catch (e: any) { notify(e.message); } };
  const refresh = () => useStore.getState().refresh(true);

  const runHealthCheck = async () => {
    setCheckBusy(true);
    try {
      const r = await api.connectionsCheck();
      setCheckReport(r);
      useStore.setState({ connections: r.summary });
    } catch (e: any) { notify(e.message); }
    setCheckBusy(false);
  };

  const retryUnlock = async () => {
    setCheckBusy(true);
    try {
      const r = await api.retrySecrets();
      await useStore.getState().refreshConnections();
      notify(r.locked.length ? `${r.locked.length} saved key(s) still locked` : 'Saved keys unlocked');
    } catch (e: any) { notify(e.message); }
    setCheckBusy(false);
  };

  const save = async () => {
    const { secretsIn, ...a } = edit;
    try { await api.saveAccount({ ...a, secrets: secretsIn }); } catch (e: any) { notify(e.message); return; }
    setEdit(null); await refresh(); notify('Saved');
  };
  const pick = (k: Kind) => setEdit({
    ...edit, kind: k.kind,
    label: k.kind === 'openai-compatible' ? 'Grok API' : k.kind === 'claude-code' ? 'Claude' : k.label,
    config: k.kind === 'openai-compatible' ? { baseUrl: 'https://api.x.ai/v1', model: 'grok-4' } : k.kind === 'claude-code' ? { configDir: freeClaudeDir(accounts) } : {},
  });
  const bot = edit && !edit.kind && edit.bot ? BOT_APPS.find((a) => a.id === edit.bot) || null : null;
  const usageOf = (id: string) => entities.find((e) => e.id === `ac:${id}`)?.meta?.usage;
  const field = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setEdit({ ...edit, config: { ...edit.config, [k]: e.target.value } });
  const secret = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setEdit({ ...edit, secretsIn: { ...edit.secretsIn, [k]: e.target.value } });

  const issues = connections?.issues || [];

  return (
    <div className="page">
      <div className="page-h" style={{ flexWrap: 'wrap' }}>
        <span className="hint" data-testid="keys-where">{keysWhere}</span>
        <span className="spacer" />
        <button className="btn" data-testid="accounts-check" disabled={checkBusy} onClick={runHealthCheck}>
          <ShieldCheck size={14} className={checkBusy ? 'spin' : ''} />Check
        </button>
        <button className="btn" data-testid="accounts-connect" onClick={() => useConnectAgents.getState().set(true)}><Plug size={14} />Connect agents</button>
        <button className="btn" data-testid="accounts-tour" onClick={() => useTour.getState().start()}><Compass size={14} />Take the tour</button>
        <button className="btn primary" onClick={() => { setAdvanced(false); setEdit({ kind: '', config: {}, secretsIn: {} }); }}><Plus size={14} />Add account</button>
      </div>

      {(issues.length > 0 || checkReport) && (
        <div className={`well conn-banner ${issues.some((x) => x.severity === 'error') ? 'err' : ''}`} data-testid="connections-banner">
          <div className="conn-banner-head">
            {issues.length > 0
              ? <><TriangleAlert size={14} /><b>{issues.length} connection {issues.length === 1 ? 'item needs' : 'items need'} attention</b></>
              : <><Check size={14} style={{ color: 'var(--green)' }} /><b>All connections healthy</b></>}
            <span className="spacer" />
            {(connections?.lockedCount || 0) > 0 && (
              <button className="btn" disabled={checkBusy} onClick={retryUnlock}>Retry unlock</button>
            )}
            {checkReport && (
              <button className="icon-btn" style={{ width: 24, height: 24 }} title="Dismiss report" onClick={() => setCheckReport(null)}><X size={13} /></button>
            )}
          </div>
          {issues.map((it) => (
            <div key={`${it.kind}-${it.id}`} className="conn-banner-row">
              <span className="conn-banner-lbl">{it.label}</span>
              <span className="conn-banner-det">{it.detail}</span>
            </div>
          ))}
          {checkReport && (
            <div className="conn-report" data-testid="connections-report">
              {checkReport.items.map((it) => (
                <div key={it.id} className="conn-banner-row">
                  <span className={`chip ${it.ok ? 'green' : 'amber'}`} style={{ height: 18, fontSize: 10.5 }}>
                    {it.ok ? <Check size={10} /> : <TriangleAlert size={10} />}{it.label}
                  </span>
                  <span className="conn-banner-det">{it.detail}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="accounts-grid">
        {accounts.map((a) => {
          const u = usageOf(a.id); const src = SOURCE[a.kind] || { label: a.kind, color: '#888' };
          const sub = [src.label !== a.label && src.label, a.config.configDir, a.config.email].filter(Boolean).join(' · ');
          const gmLive = a.kind === 'gmail' ? gmailAuth[a.id] : undefined;
          const gmWaiting = a.kind === 'gmail' && (gmailBusy === a.id || gmLive?.phase === 'waiting');
          return (
            <div key={a.id} className="card acc-card" style={{ cursor: 'default', '--ring': a.color } as React.CSSProperties}>
              <div className="acc-head">
                <div className="avatar"><AgentLogo source={a.kind} size={17} /></div>
                <div className="grow"><div className="t">{a.label}</div><div className="s" title={sub}>{sub}</div></div>
                <div className="acc-actions">
                  <button className="btn ghost" onClick={() => setEdit({ ...a, secretsIn: {} })}>Edit</button>
                  {confirmDel === a.id
                    ? <button className="btn danger" onClick={async () => { await api.deleteAccount(a.id); setConfirmDel(null); refresh(); useStore.getState().refreshBoard(); }}>Remove</button>
                    : <button className="icon-btn" title="Remove account" onClick={() => setConfirmDel(a.id)}><Trash2 size={14} /></button>}
                </div>
              </div>
              {u && <div className="stats"><span><b>{tokens(u.h5)}</b> 5 hr</span><span><b>{tokens(u.d1)}</b> today</span><span><b>{tokens(u.d7)}</b> 7 days</span></div>}
              {a.kind === 'claude-code' && <ClaudeSignIn a={a} all={accounts} />}
              {a.kind === 'claude-code' && <Dedicated a={a} map={dedicated} onChange={saveDedicated} />}
              {a.kind === 'granola' && <GranolaCardStatus a={a} />}
              {a.kind === 'grok-bot' && grok && (
                <div className="hint">{!grok.installed ? (isMac ? 'Grok Bot app not found on this Mac.' : 'The Grok Bot app is only on macOS. Your bots can still reach Switchboard through the relay.') : !grok.enabled ? 'Connection off.' : `${grok.bots} bot${grok.bots === 1 ? '' : 's'} · ${grok.running ? (grok.signedIn ? 'app running' : 'app running, not signed in') : 'app closed (showing last sync)'}`}</div>
              )}
              {a.secrets && Object.keys(a.secrets).length > 0 && (
                <div className="chips">{Object.entries(a.secrets).map(([k, v]) => <span key={k} className={`chip ${v ? 'green' : 'amber'}`}>{v ? <Check size={11} /> : <KeyRound size={11} />}{k === 'refresh' ? (v ? 'Signed in' : 'Not signed in') : k.replace('_', ' ')}</span>)}</div>
              )}
              {(a.kind === 'cursor' || a.kind === 'anthropic-api' || a.kind === 'openai-compatible') && <ApiKeyTest a={a} />}
              {a.kind === 'gmail' && (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  <button className="btn accent" disabled={gmWaiting} onClick={async () => {
                    setGmailBusy(a.id);
                    try { const email = await api.gmailConnect(a.id); notify(`Connected ${email}`); refresh(); }
                    catch (e: any) { notify(e.message); }
                    setGmailBusy(null);
                  }}><LogIn size={13} />{gmWaiting ? 'Waiting for Google…' : a.secrets?.refresh ? 'Reconnect' : 'Sign in with Google'}</button>
                  {gmWaiting && gmLive?.url && (
                    <button className="btn" onClick={() => api.openExternal(gmLive.url!)}><ExternalLink size={13} />Open sign-in page</button>
                  )}
                  {gmWaiting && (
                    <button className="btn" data-testid={`gmail-cancel-${a.id}`} onClick={() => api.gmailConnectCancel(a.id)}>Cancel</button>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {!accounts.length && <div className="empty">No accounts yet. Click <b>Add account</b> above to connect Claude, Gmail, Granola, or an agent.</div>}
      </div>

      <div className="panel">
        <div className="panel-h">Connections</div>
        <div className="set-row">
          <div className="txt"><b>Let agents use Switchboard</b><span className="hint">Your Claude and Codex agents can see your cards, send each other work and add to the shared brain. Set up automatically.</span></div>
          <Toggle label="Let agents use Switchboard" on={tools ? tools.on : true} onChange={(v) => { if (!toolsBusy) setAgentTools(v); }} />
        </div>
        {tools && tools.results.length > 0 && <div className="well" data-testid="agent-tools-results">{tools.results.map((r) => <div key={r}>{r}</div>)}</div>}
        <RelaySettings />
        <ClaudeAiImport />
        {/* Off on a new install until it's turned on here or in Welcome (electron/onboarding.cjs). */}
        <div className="set-row" data-testid="claude-app-sessions">
          <div className="txt"><b>Claude desktop app</b><span className="hint">Show agent sessions from the Claude app, read-only.</span></div>
          <Toggle label="Show Claude desktop app sessions" on={claudeApp} onChange={async (v) => { setClaudeApp(v); await api.setSetting('claudeAppSessions', v); await refresh(); useStore.getState().refreshBoard(); }} />
        </div>
        <div className="set-row">
          <div className="txt"><b>Grok Bot</b><span className="hint">{grok && grok.enabled ? `${grok.bots} bot${grok.bots === 1 ? '' : 's'}${grok.running ? '' : ' · app closed'}` : 'Off'}</span></div>
          <Toggle label="Connect Grok Bot" on={grok ? grok.enabled : true} onChange={setGrokOn} />
        </div>
        {/* Sending for you presses Return in Grok Bot with AppleScript, so these are macOS only. */}
        {isMac && (!grok || grok.enabled) && (<>
          <div className="set-row">
            <div className="txt"><b>Send in background</b><span className="hint">Sends without leaving Switchboard.</span></div>
            <Toggle label="Send in background" on={grokAuto} onChange={(v) => { setGrokAuto(v); api.setSetting('grokAutoSend', v); }} />
          </div>
          {grokAuto && (
            <div className="set-row" data-testid="grok-accessibility">
              <div className="txt"><b>Accessibility</b><span className="hint">Needed to send for you.</span></div>
              {axOk
                ? <span className="chip green"><Check size={11} />Allowed</span>
                : <button className="btn" onClick={async () => { try { const p = await api.call('perm:openAccessibility'); setAxOk(p.accessibility); } catch (e: any) { notify(e.message); } }}><ExternalLink size={13} />Open Settings</button>}
            </div>
          )}
        </>)}
        <div className="set-row">
          <div className="txt"><b>Balance usage</b><span className="hint">On: new work goes to the Claude account used least in the last 5 hours. Off: the first account. Dedicated folders always win.</span></div>
          <Toggle label="Balance usage" on={split} onChange={(v) => { setSplit(v); api.setSetting('splitUsage', v); }} />
        </div>
        <ContextSettings />
        {(isMac || grok?.installed) && <details className="more">
          <summary>Let a Grok bot message your other agents (optional)</summary>
          <p className="hint">Needs "Execution on this computer" on in Grok Bot. Paste this into the bot once.</p>
          <button className="btn" onClick={() => { api.copy(grokText(sbPath)); notify('Copied'); }}><Copy size={13} />Copy note for Grok Bot</button>
        </details>}
        <details className="more">
          <summary>The sb command</summary>
          <div className="well mono" style={{ whiteSpace: 'pre-wrap', lineHeight: 1.6 }}>{`${sbPath} cards\n${sbPath} send "client-site" "Fix the footer" --wait\n${sbPath} board "Plan" --json '{"nodes":[...],"edges":[...]}'\n${sbPath} brain append "Client wants Friday delivery"`}</div>
          {bus && <p className="hint">Listening on 127.0.0.1:{bus.port}. Only programs that can read <span className="mono">{bus.tokenFile}</span> can use it.</p>}
        </details>
      </div>

      <NotifySettings />

      {edit && (
        <div className="overlay" onClick={() => setEdit(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex' }}><h3>{edit.id ? edit.label : edit.kind ? (SOURCE[edit.kind]?.label || 'Add account') : bot ? `Add ${bot.label}` : 'Add account'}</h3><button className="icon-btn" style={{ marginLeft: 'auto' }} onClick={() => setEdit(null)}><X size={16} /></button></div>
            {bot ? (
              <AddBot
                app={bot}
                hasAccount={accounts.some((a) => a.kind === bot.id)}
                onBack={() => setEdit({ ...edit, bot: '' })}
                onDone={() => { setEdit(null); refresh(); }}
                onSetupRelay={() => { setEdit(null); openRelaySetup(); }}
              />
            ) : !edit.kind ? (
              <div className="kind-list">
                {KINDS.map((k) => <KindButton key={k.kind} k={k} onPick={pick} />)}
                <div className="kind-sub">Bots and agents · added with the Switchboard connector</div>
                {BOT_APPS.map((a) => <KindButton key={a.id} k={{ kind: a.source, label: a.label, blurb: 'Add the Switchboard connector to it' }} onPick={() => setEdit({ ...edit, bot: a.id })} />)}
                <button className={`disclose ${advanced ? 'open' : ''}`} onClick={() => setAdvanced(!advanced)}><ChevronRight size={13} />Advanced</button>
                {advanced && ADVANCED.map((k) => <KindButton key={k.kind} k={k} onPick={pick} />)}
              </div>
            ) : (
              <div className="form">
                <div className="field"><label>Name</label><input value={edit.label || ''} onChange={(e) => setEdit({ ...edit, label: e.target.value })} /></div>
                {edit.kind === 'claude-code' && (<>
                  <div className="field">
                    <label>Folder</label>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input className="mono" style={{ flex: 1, minWidth: 0 }} value={edit.config.configDir || ''} onChange={field('configDir')} />
                      <button className="btn" type="button" onClick={async () => { const f = await api.pickFolder().catch(() => null); if (f?.path) setEdit({ ...edit, config: { ...edit.config, configDir: f.path } }); }}><FolderOpen size={13} />Browse</button>
                    </div>
                    <span className="hint">One folder per Claude login, like ~/.claude-2. After saving, press Sign in and pick the organization.{detected.length ? ` Found: ${detected.join(', ')}` : ''}</span>
                  </div>
                  <div className="field"><label>Permissions</label>
                    <select value={edit.config.permissionMode || 'default'} onChange={field('permissionMode')}>
                      {PERMISSIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                    </select></div>
                </>)}
                {edit.kind === 'codex' && (
                  <div className="field">
                    <label>Codex folder</label>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input className="mono" style={{ flex: 1, minWidth: 0 }} placeholder="~/.codex" value={edit.config.home || ''} onChange={field('home')} />
                      <button className="btn" type="button" onClick={async () => { const f = await api.pickFolder().catch(() => null); if (f?.path) setEdit({ ...edit, config: { ...edit.config, home: f.path } }); }}><FolderOpen size={13} />Browse</button>
                    </div>
                  </div>
                )}
                {edit.kind === 'granola' && (
                  <div className="field">
                    <label>Cache file (optional)</label>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input className="mono" style={{ flex: 1, minWidth: 0 }} placeholder="Auto-detected from Granola folder" value={edit.config.path || ''} onChange={field('path')} />
                      <button className="btn" type="button" onClick={async () => { const p = await api.granolaPickCache().catch(() => null); if (p) setEdit({ ...edit, config: { ...edit.config, path: p } }); }}><FolderOpen size={13} />Browse</button>
                    </div>
                  </div>
                )}
                {(edit.kind === 'anthropic-api' || edit.kind === 'openai-compatible') && (<>
                  {edit.kind === 'openai-compatible' && <div className="field"><label>API base URL</label><input className="mono" value={edit.config.baseUrl || ''} onChange={field('baseUrl')} /></div>}
                  <div className="field"><label>Model</label><input className="mono" placeholder={edit.kind === 'anthropic-api' ? 'claude-sonnet-5-5' : 'grok-4'} value={edit.config.model || ''} onChange={field('model')} /></div>
                  <div className="field"><label>API key {edit.secrets?.key ? '(saved)' : ''}</label><input type="password" value={edit.secretsIn.key || ''} onChange={secret('key')} /></div>
                </>)}
                {edit.kind === 'cursor' && <div className="field"><label>Cursor API key {edit.secrets?.key ? '(saved)' : ''}</label><input type="password" value={edit.secretsIn.key || ''} onChange={secret('key')} /><span className="hint">Cursor dashboard → API Keys.</span></div>}
                {edit.kind === 'gmail' && (<>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <button className="btn" type="button" data-testid="gmail-import-json" onClick={async () => {
                      try {
                        const r = await api.gmailImportClientJson();
                        if (!r) return;
                        setEdit({ ...edit, secretsIn: { ...edit.secretsIn, client_id: r.client_id, client_secret: r.client_secret } });
                        notify('Imported Google OAuth credentials');
                      } catch (e: any) { notify(e.message); }
                    }}><Upload size={13} />Import Google JSON…</button>
                    <span className="hint">Downloaded from Google Cloud Console</span>
                  </div>
                  <div className="field"><label>Google OAuth client ID {edit.secrets?.client_id ? '(saved)' : ''}</label><input value={edit.secretsIn.client_id || ''} onChange={secret('client_id')} /></div>
                  <div className="field"><label>Client secret</label><input type="password" value={edit.secretsIn.client_secret || ''} onChange={secret('client_secret')} /><span className="hint">A Desktop-app client with the Gmail API on. Then Sign in with Google.</span></div>
                  <details className="more">
                    <summary>How to get a Google OAuth client (2 min)</summary>
                    <div className="well" style={{ display: 'grid', gap: 5, marginTop: 4 }}>
                      <span>1. Open <button type="button" style={{ textDecoration: 'underline', color: 'var(--ink)' }} onClick={() => api.openExternal('https://console.cloud.google.com/apis/credentials')}>Google Cloud Console → Credentials</button>.</span>
                      <span>2. Enable the <b>Gmail API</b> and add your Gmail address as a Test user on the OAuth consent screen.</span>
                      <span>3. Click <b>Create Credentials → OAuth client ID → Desktop app</b>.</span>
                      <span>4. Download the JSON file and click <b>Import Google JSON…</b> above, then Save and Sign in with Google.</span>
                    </div>
                  </details>
                </>)}
                {edit.kind === 'grok-bot' && <p className="hint">Reads your bots from the Grok Bot app on {HERE}. Messages go straight into the bot you send to.</p>}
                <div style={{ display: 'flex', gap: 8 }}><button className="btn primary" onClick={save}>Save</button>{!edit.id && <button className="btn" onClick={() => setEdit({ ...edit, kind: '' })}>Back</button>}</div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
