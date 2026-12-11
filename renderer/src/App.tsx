import React, { useEffect, useState } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import { Search, Settings2 } from 'lucide-react';
import { useStore, wireEvents } from './lib/store';
import { wireNotify } from './lib/notify';
import { loadSeen } from './lib/attention';
import { isElectron, isMac, key } from './lib/platform';
import Board from './components/Board';
import Inspector from './components/Inspector';
import Chief from './components/Chief';
import Palette from './components/Palette';
import Onboarding from './components/Onboarding';
import Welcome from './components/Welcome';
import Tour, { useTour } from './components/Tour';
import ImportChats from './components/ImportChats';
import VersionTag from './components/VersionTag';
import Outputs from './components/Outputs';
import Dock from './components/Dock';
import UsagePill from './components/UsagePill';
import Settings, { SettingsTab } from './components/Settings';
import BrandMark from './components/BrandMark';
import LiveView from './components/LiveView';
import { BoardToDo } from './components/home/ToDo';
import { ensurePreviewBanner } from './components/PreviewToggle';
import WebFilePicker from './components/WebFilePicker';
import WebStatus from './components/WebStatus';
import './components/shell.css';

const TABS = ['accounts', 'clients', 'brain'];
type Mode = 'board' | 'live';
const MODE_KEY = 'sb.mode';
// The board (this week's work, laid out) is the home; the list only once you've picked it.
const savedMode = (): Mode => (localStorage.getItem(MODE_KEY) === 'live' ? 'live' : 'board');

export default function App() {
  const { view, toast, set, refresh, refreshBoard, refreshDue, inspector, settingsTab, connections } = useStore();
  const [mode, setModeState] = useState<Mode>(savedMode);
  const setMode = (m: Mode) => { localStorage.setItem(MODE_KEY, m); setModeState(m); };

  // Older callers still switch "views"; every non-board view now lives in the settings panel.
  useEffect(() => { if (view !== 'board') set({ settingsTab: view as SettingsTab, view: 'board' }); }, [view]);

  useEffect(() => {
    wireEvents();
    wireNotify();
    loadSeen();
    ensurePreviewBanner();
    refresh().then(refreshBoard);
    refreshDue();
    const t = setInterval(refreshDue, 120000);
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); set({ paletteOpen: !useStore.getState().paletteOpen }); }
      if ((e.metaKey || e.ctrlKey) && e.key === 'j') { e.preventDefault(); set({ chiefOpen: !useStore.getState().chiefOpen }); }
      if ((e.metaKey || e.ctrlKey) && e.key === ',') { e.preventDefault(); set({ settingsTab: useStore.getState().settingsTab ? null : 'accounts' }); }
      if ((e.metaKey || e.ctrlKey) && (e.key === '1' || e.key === '2')) { e.preventDefault(); setMode(e.key === '1' ? 'board' : 'live'); }
      if (e.key === 'Escape') set({ paletteOpen: false });
    };
    window.addEventListener('keydown', key);
    // Used by the end-to-end tests after changing the board behind the window's back.
    (window as any).__sbRefresh = async () => { await useStore.getState().refresh(true); await useStore.getState().refreshBoard(); };
    // Used by the end-to-end tests: 'board' closes the settings panel, anything else opens that tab.
    (window as any).__sbView = (name: string) => set({ settingsTab: TABS.includes(name) ? (name as SettingsTab) : null });
    // Used by the end-to-end tests: 'live' shows the list, anything else the board.
    (window as any).__sbMode = (name: string) => setMode(name === 'live' ? 'live' : 'board');
    // Used by the screenshot mode in main.cjs to step through screens.
    (window as any).__sbScene = (i: number) => {
      const clean = { inspector: null, chiefOpen: false, settingsTab: null, paletteOpen: false, outputsOpen: false };
      const scenes: (() => void)[] = [
        () => set(clean),
        () => { const first = useStore.getState().entities.find((e) => e.kind === 'session'); set({ ...clean, inspector: first?.id || null }); },
        () => set({ ...clean, chiefOpen: true }),
        () => set({ ...clean, settingsTab: 'clients' }),
        () => set({ ...clean, settingsTab: 'accounts' }),
        () => set({ ...clean, settingsTab: 'brain' }),
        () => set({ ...clean, paletteOpen: true }),
        () => set({ ...clean, outputsOpen: true }),
      ];
      scenes[i]?.();
    };
    return () => { clearInterval(t); window.removeEventListener('keydown', key); };
  }, []);

  const issues = connections?.issues || [];
  const hasError = issues.some((x) => x.severity === 'error');
  const settingsTitle = issues.length
    ? `Settings (${key(',')}) · ${issues.length} connection ${issues.length === 1 ? 'issue' : 'issues'}: ${issues[0].label}`
    : `Settings (${key(',')})`;

  return (
    <div className={`shell ${isElectron && isMac ? 'mac' : ''}`}>
      <ReactFlowProvider>
        <main className={`main ${mode === 'live' ? 'is-hidden' : ''}`} aria-hidden={mode === 'live'}><Board /></main>
        {mode === 'live' && <LiveView onMode={setMode} />}
        {mode === 'board' && <BoardToDo />}
        {isElectron && <div className="drag-strip" />}
        <div className="float tl">
          <div className="tl-pill">
            <BrandMark />
            <span className="div" />
            <button className="search-btn" data-testid="search" data-tour="search" onClick={() => set({ paletteOpen: true })}><Search size={14} />Search<kbd>{key('K')}</kbd></button>
          </div>
          <div className="mode-seg" role="tablist" aria-label="View" data-tour="mode">
            <button role="tab" aria-selected={mode === 'board'} className={mode === 'board' ? 'on' : ''} data-testid="mode-board" title={`Board (${key('1')})`} onClick={() => setMode('board')}>Board</button>
            <button role="tab" aria-selected={mode === 'live'} className={mode === 'live' ? 'on' : ''} data-testid="mode-live" title={`List (${key('2')})`} onClick={() => setMode('live')}>List</button>
          </div>
        </div>
        <div className="float tr">
          <UsagePill />
          <button className={`round-btn ${settingsTab ? 'on' : ''}`} title={settingsTitle} data-testid="settings-btn" data-tour="settings" onClick={() => set({ settingsTab: settingsTab ? null : 'accounts' })}>
            <Settings2 size={16} />
            {issues.length > 0 && <span className={`conn-dot ${hasError ? 'err' : ''}`} data-testid="settings-issue-dot" />}
          </button>
        </div>
        <Dock />
        <Outputs />
        <Chief />
        {inspector && <Inspector />}
        <Palette />
        <Onboarding />
        <Tour />
        {/* Welcome only opens on a new install or a new build, so Done always hands over to the tour. */}
        <Welcome onDone={() => useTour.getState().start()} />
        <ImportChats />
        <VersionTag />
        <Settings />
        <WebFilePicker />
        <WebStatus />
      </ReactFlowProvider>
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
