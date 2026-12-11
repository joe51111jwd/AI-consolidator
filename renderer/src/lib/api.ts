// Typed wrapper around the bridge the preload script exposes.
export type Status = 'running' | 'idle' | 'waiting' | string;
export interface Entity {
  id: string; kind: 'account' | 'session' | 'project' | 'meeting' | 'thread' | 'client' | 'output' | 'note' | 'error';
  source: string; accountId?: string; title: string; preview?: string; updatedAt: number; status?: Status; meta: any;
}
export interface PlanItem { content: string; status: string }
export interface Message { id: string; role: string; text: string; ts: number; kind?: string; plan?: PlanItem[] }
// 'stopped' means the owner pressed Stop; text keeps what the agent had said by then.
export interface Run { id: string; entityId: string; text: string; status: 'running' | 'done' | 'error' | 'stopped'; error?: string; startedAt: number; stoppedAt?: number; result?: any; model?: string | null }
export interface BoardRow { id: string; x: number; y: number; w?: number | null; h?: number | null; parent_id?: string | null; data: any; hidden?: number }
export interface EdgeRow { id: string; source: string; target: string; kind: 'flow' | 'link'; data: any }
export interface Flow { id: string; source: string; target: string; preview: string; content: string; via: string; ts: number }
export interface Account { id: string; kind: string; label: string; color: string; config: any; secrets?: Record<string, boolean> }
export interface ClaudeAuth { loggedIn: boolean; method?: string | null; email?: string | null; org?: string | null; orgId?: string | null; plan?: string | null; dir: string; cli: boolean; checkedAt: number }
export interface Client {
  id: string; name: string; company?: string; emails: string[]; domains: string[]; status: string; value?: number | null;
  next_action?: string | null; due?: string | null; notes?: string | null; project_paths: string[]; updated_at?: number;
}
export interface DueItem { id: string; clientId: string; client: string; kind: 'action' | 'reply' | 'followup'; title: string; due?: number; overdue: boolean; ref: string }
export interface Usage { h5: number; d1: number; d7: number; out7: number; sessions: number; byModel: Record<string, number> }
export interface Attach { id?: string; title?: string; text?: string; sourceId?: string }
// A Claude chat asking to use a tool (electron/approvals.cjs). `chat` is the chat's card; `origin` is
// the card the prompt was sent to (an account, folder or client for a new chat).
export interface ApprovalSummary {
  kind: 'command' | 'edit' | 'write' | 'web' | 'tool'; title: string; line: string;
  command?: string; file?: string; detail?: string;
  diff?: { lines: [string, string][]; added: number; removed: number; more: number };
}
export interface Approval { id: string; tool: string; chat: string | null; origin: string | null; accountId: string | null; summary: ApprovalSummary; createdAt: number; expiresAt: number }
export type ApprovalChoice = 'once' | 'always' | 'deny';
export interface ConnectionIssue { id: string; kind: string; label: string; severity: 'error' | 'warn'; detail: string }
export interface LocalMcpTarget {
  id: string; label: string; configPath: string; detected: boolean; supportsRelay: boolean;
  installedLocal: boolean; staleLocal: boolean; installedRelay: boolean; note: string;
}
export interface ConnectionsSummary {
  at: number; issues: ConnectionIssue[]; okCount: number; lockedCount: number;
  busPort: string | null; sbReady: boolean; localMcp: Record<string, LocalMcpTarget>;
  relay: { active: boolean; enabled: boolean; url: string; hasToken: boolean; hasBotToken: boolean; lastSync: { at: number; ok: boolean; error?: string; count?: number } | null };
}
export interface ConnectionsCheck {
  at: number;
  items: { id: string; label: string; ok: boolean; detail: string; botToken?: string }[];
  summary: ConnectionsSummary;
}
export interface GranolaStatus { found: boolean; file: string | null; name?: string; dir: string; meetings: number; mtimeMs: number }

declare global {
  interface Window { sbBridge: { call: (ch: string, ...a: any[]) => Promise<any>; onEvent: (fn: (e: any) => void) => () => void; platform: string; mode?: 'electron' | 'web' } }
}

const c = (ch: string, ...a: any[]) => window.sbBridge.call(ch, ...a);

export const api = {
  call: <T = any,>(ch: string, ...a: any[]): Promise<T> => c(ch, ...a),
  entities: (force = false): Promise<Entity[]> => c('entities', { force }),
  transcript: (id: string): Promise<Message[]> => c('transcript', id),
  entity: (id: string): Promise<Entity | null> => c('entity:get', id),
  prompt: (id: string, text: string, opts: { attach?: Attach[]; includeBrain?: boolean; from?: string; model?: string } = {}): Promise<string> => c('prompt', id, text, opts),
  runs: (): Promise<Run[]> => c('runs'),
  stopRun: (id: string): Promise<{ stopped: number }> => c('run:stop', id),
  accounts: (): Promise<Account[]> => c('accounts'),
  saveAccount: (a: Partial<Account> & { secrets?: Record<string, string> }): Promise<string> => c('account:save', a),
  deleteAccount: (id: string) => c('account:delete', id),
  loginAccount: (id: string): Promise<string> => c('account:login', id),
  testAccount: (id: string): Promise<{ ok: boolean; detail: string }> => c('account:test', id),
  detect: (): Promise<{ claude: string[] }> => c('account:detect'),
  claudeStatus: (id: string): Promise<ClaudeAuth> => c('claude:status', id),
  claudeLogin: (id: string, opts: { email?: string } = {}): Promise<ClaudeAuth> => c('claude:login', id, opts),
  claudeLoginCancel: (id: string) => c('claude:loginCancel', id),
  claudeLogout: (id: string): Promise<ClaudeAuth> => c('claude:logout', id),
  gmailConnect: (id: string): Promise<string> => c('gmail:connect', id),
  gmailConnectCancel: (id: string) => c('gmail:connectCancel', id),
  gmailImportClientJson: (): Promise<{ client_id: string; client_secret: string } | null> => c('gmail:importClientJson'),
  granolaStatus: (id?: string): Promise<GranolaStatus> => c('granola:status', id),
  granolaPickCache: (): Promise<string | null> => c('granola:pickCache'),
  pickFolder: (): Promise<{ path: string; name: string; lastUsed: number } | null> => c('folders:pick'),
  retrySecrets: (): Promise<{ locked: string[] }> => c('secrets:retry'),
  connectionsSummary: (): Promise<ConnectionsSummary> => c('connections:summary'),
  connectionsCheck: (): Promise<ConnectionsCheck> => c('connections:check'),
  localMcpStatus: (): Promise<Record<string, LocalMcpTarget>> => c('localMcp:status'),
  localMcpInstall: (targetId: string, opts: { mode?: 'local' | 'relay' } = {}): Promise<Record<string, LocalMcpTarget>> => c('localMcp:install', targetId, opts),
  localMcpRemove: (targetId: string, opts: { mode?: 'local' | 'relay' } = {}): Promise<Record<string, LocalMcpTarget>> => c('localMcp:remove', targetId, opts),
  board: (): Promise<BoardRow[]> => c('board'),
  saveBoard: (rows: BoardRow[]) => c('board:save', rows),
  deleteBoard: (ids: string[]) => c('board:delete', ids),
  edges: (): Promise<EdgeRow[]> => c('edges'),
  saveEdge: (e: Partial<EdgeRow>): Promise<string> => c('edge:save', e),
  deleteEdge: (id: string) => c('edge:delete', id),
  flows: (id: string): Promise<Flow[]> => c('flows', id),
  recordFlow: (s: string, t: string, text: string) => c('flow:record', s, t, text),
  saveOutput: (o: { title?: string; content: string; source?: string }): Promise<string> => c('output:save', o),
  saveNote: (n: { id?: string; text: string }): Promise<string> => c('note:save', n),
  deleteEntity: (id: string) => c('entity:delete', id),
  brain: (): Promise<string> => c('brain'),
  setBrain: (t: string) => c('brain:set', t),
  appendBrain: (t: string, from?: string) => c('brain:append', t, from),
  brainPath: (): Promise<string> => c('brain:path'),
  clients: (): Promise<Client[]> => c('clients'),
  saveClient: (cl: Partial<Client>): Promise<string> => c('client:save', cl),
  due: (): Promise<DueItem[]> => c('due'),
  suggestions: (): Promise<any[]> => c('suggestions'),
  usage: (): Promise<{ id: string; label: string; kind: string; color: string; usage: Usage | null }[]> => c('usage'),
  chief: (q: string, opts: { selected?: string[]; accountId?: string } = {}): Promise<string> => c('chief', q, opts),
  chiefHistory: (): Promise<Message[]> => c('chief:history'),
  getSetting: <T,>(k: string, d: T): Promise<T> => c('settings:get', k, d),
  setSetting: (k: string, v: any) => c('settings:set', k, v),
  installMcp: (): Promise<{ sb: string; results: string[] }> => c('mcp:install'),
  busInfo: (): Promise<{ tokenFile: string; port: string | null }> => c('bus:info'),
  openExternal: (u: string) => c('open:external', u),
  openPath: (p: string) => c('open:path', p),
  copy: (t: string) => c('clipboard', t),
  approvals: (): Promise<{ approvals: Approval[]; rules: Record<string, string[]> }> => c('approvals'),
  answerApproval: (id: string, choice: ApprovalChoice, message?: string) => c('approval:answer', id, choice, message),
  forgetApproval: (chat: string, tool?: string) => c('approval:forget', chat, tool),
  onEvent: (fn: (e: any) => void) => window.sbBridge.onEvent(fn),
};
