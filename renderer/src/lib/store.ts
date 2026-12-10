import { create } from 'zustand';
import { api, Entity, BoardRow, EdgeRow, Run, Account, Attach, DueItem, Approval, ConnectionsSummary } from './api';

export type View = 'board' | 'clients' | 'brain' | 'accounts';

interface State {
  view: View;
  entities: Entity[];
  byId: Record<string, Entity>;
  board: BoardRow[];
  edges: EdgeRow[];
  runs: Record<string, Run>;          // run id -> run
  liveByEntity: Record<string, Run>;  // entity id -> latest run
  accounts: Account[];
  due: DueItem[];
  inspector: string | null;
  selected: string[];
  attach: Record<string, Attach[]>;   // target entity id -> pending attachments
  activeEdges: Record<string, { until: number; preview: string }>;
  toast: string | null;
  auth: Record<string, { phase: string; url?: string; error?: string }>;
  gmailAuth: Record<string, { phase: string; url?: string; email?: string; error?: string }>;
  connections: ConnectionsSummary | null;
  paletteOpen: boolean;
  chiefOpen: boolean;
  settingsTab: 'accounts' | 'clients' | 'brain' | null; // slide-over settings panel
  outputsOpen: boolean;
  chiefMin: boolean;
  pins: string[];                     // entity ids tagged as context for the next prompt
  approvals: Approval[];              // tools Claude chats are waiting for your OK to use
  approvalRules: Record<string, string[]>; // chat id -> tools always allowed there
  set: (p: Partial<State>) => void;
  refresh: (force?: boolean) => Promise<void>;
  refreshConnections: () => Promise<void>;
  boardLoaded: boolean;
  refreshBoard: () => Promise<void>;
  refreshDue: () => Promise<void>;
  open: (id: string | null) => void;
  openAny: (id: string) => Promise<void>;
  addAttach: (target: string, a: Attach) => void;
  clearAttach: (target: string) => void;
  notify: (t: string) => void;
}

// Cards opened by id that the list doesn't carry (a sub-agent's own chat) are kept here, so a refresh
// of the list doesn't close them.
const extras: Record<string, Entity> = {};
const index = (entities: Entity[]) => {
  const byId: Record<string, Entity> = { ...extras };
  for (const e of entities) byId[e.id] = e;
  return byId;
};

export const useStore = create<State>((set, get) => ({
  view: 'board', entities: [], byId: {}, board: [], edges: [], runs: {}, liveByEntity: {}, accounts: [], due: [],
  boardLoaded: false, inspector: null, selected: [], attach: {}, activeEdges: {}, toast: null, auth: {}, gmailAuth: {}, connections: null,
  paletteOpen: false, chiefOpen: false, settingsTab: null, outputsOpen: false, chiefMin: false, pins: [],
  approvals: [], approvalRules: {},
  set: (p) => set(p as any),
  refresh: async (force = false) => {
    const [entities, accounts] = await Promise.all([api.entities(force), api.accounts()]);
    set({ entities, byId: index(entities), accounts });
    api.connectionsSummary().then((connections) => set({ connections })).catch(() => {});
  },
  refreshConnections: async () => {
    try { set({ connections: await api.connectionsSummary() }); } catch {}
  },
  refreshBoard: async () => {
    const [board, edges] = await Promise.all([api.board(), api.edges()]);
    set({ board, edges, boardLoaded: true });
  },
  refreshDue: async () => { try { set({ due: await api.due() }); } catch {} },
  // An open card takes the right-hand side, so it replaces the agent panel instead of hiding under it.
  open: (id) => set(id ? { inspector: id, chiefOpen: false } : { inspector: null }),
  // Opens a card the list may not have (a sub-agent of a chat): it is fetched first.
  openAny: async (id) => {
    if (!get().byId[id]) {
      const e = await api.entity(id).catch(() => null);
      if (!e) { get().notify("Couldn't open that"); return; }
      extras[id] = e;
      set((s) => ({ byId: { ...s.byId, [id]: e } }));
    }
    set({ inspector: id, chiefOpen: false });
  },
  addAttach: (target, a) => set((s) => ({ attach: { ...s.attach, [target]: [...(s.attach[target] || []), a] } })),
  clearAttach: (target) => set((s) => { const n = { ...s.attach }; delete n[target]; return { attach: n }; }),
  notify: (t) => { set({ toast: t }); setTimeout(() => { if (get().toast === t) set({ toast: null }); }, 3200); },
}));

// Wire main-process events into the store once.
let wired = false;
export function wireEvents() {
  if (wired) return; wired = true;
  let t: any = null;
  api.approvals().then((r) => useStore.setState({ approvals: r.approvals, approvalRules: r.rules })).catch(() => {});
  api.connectionsSummary().then((connections) => useStore.setState({ connections })).catch(() => {});
  api.onEvent((e) => {
    const s = useStore.getState();
    if (e.type === 'toast' && typeof e.text === 'string') s.notify(e.text);
    if (e.type === 'connections-changed' && e.summary) useStore.setState({ connections: e.summary });
    if (e.type === 'entities-changed') { clearTimeout(t); t = setTimeout(() => { t = null; s.refresh(); }, 250); }
    if (e.type === 'approvals') {
      useStore.setState({ approvals: e.approvals || [], approvalRules: e.rules || {} });
      // A brand-new chat can ask before its card has been loaded; load it so the request has a home.
      if (e.added?.chat && !s.byId[e.added.chat]) s.refresh(true);
    }
    if (e.type === 'board-changed') {
      if (!t) s.refreshBoard();
      else {
        // Cards and their rows changed together (claude.ai history removed): load both and swap them in
        // at once, or the placement pass sees cards without rows for a moment and puts them back.
        clearTimeout(t); t = null;
        Promise.all([api.entities(), api.accounts(), api.board(), api.edges()])
          .then(([entities, accounts, board, edges]) => useStore.setState({ entities, byId: index(entities), accounts, board, edges, boardLoaded: true }))
          .catch(() => s.refreshBoard());
      }
    }
    if (e.type === 'auth') {
      useStore.setState((st) => ({ auth: { ...st.auth, [e.accountId]: { phase: e.phase, url: e.url ?? (e.phase === 'waiting' && st.auth[e.accountId]?.phase === 'waiting' ? st.auth[e.accountId]?.url : undefined), error: e.error } } }));
      if (e.phase === 'done' || e.phase === 'status') s.refresh();
    }
    if (e.type === 'gmail-auth') {
      useStore.setState((st) => ({
        gmailAuth: {
          ...st.gmailAuth,
          [e.accountId]: {
            phase: e.phase,
            url: e.url ?? (e.phase === 'waiting' && st.gmailAuth[e.accountId]?.phase === 'waiting' ? st.gmailAuth[e.accountId]?.url : undefined),
            email: e.email,
            error: e.error,
          },
        },
      }));
      if (e.phase === 'done') s.refresh();
    }
    if (e.type === 'run') {
      const r: Run = e.run;
      useStore.setState((st) => ({ runs: { ...st.runs, [r.id]: r }, liveByEntity: { ...st.liveByEntity, [r.entityId]: r } }));
    }
    if (e.type === 'flow' && e.edgeId) {
      const until = Date.now() + 6000;
      useStore.setState((st) => ({ activeEdges: { ...st.activeEdges, [e.edgeId]: { until, preview: e.flow.preview } } }));
      s.refreshBoard();
      setTimeout(() => useStore.setState((st) => { const n = { ...st.activeEdges }; if (n[e.edgeId] && n[e.edgeId].until <= Date.now()) delete n[e.edgeId]; return { activeEdges: n }; }), 6200);
    }
  });
}
