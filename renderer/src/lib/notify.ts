import { api } from './api';
import { useStore } from './store';
import { useSeen } from './attention';
import { isWeb } from './platform';

// Keeps the backend's notifications (electron/ext/notify.cjs) in step with the window/tab: which
// card is open (no notification for the chat you're looking at), whether the tab is focused, and
// how many cards need you (shown as the Dock badge in Electron or tab title badge in Web mode).
export interface NotifyPrefs { finished: boolean; waiting: boolean; grok: boolean; todo: boolean; onlyAway: boolean; badge: boolean }

// A notification can be about a card the window hasn't loaded yet (a chat or client that just
// appeared), so load the cards first in that case.
async function reveal(id: string) {
  const s = useStore.getState();
  s.set({ settingsTab: null, paletteOpen: false });
  if (!s.byId[id]) await s.refresh(true).catch(() => {});
  useStore.getState().open(id);
}

let wired = false;
let baseTitle = 'Switchboard';
let badgeEnabled = true;

export function updateWebBadgePref(on: boolean) {
  badgeEnabled = on;
  applyWebTitle();
}

function applyWebTitle() {
  if (!isWeb || typeof document === 'undefined') return;
  const flag = (window as any).__sbAttention;
  const attention = Array.isArray(flag) ? flag.length : 0;
  document.title = badgeEnabled && attention > 0 ? `(${attention}) ${baseTitle}` : baseTitle;
}

export function wireNotify() {
  if (wired) return; wired = true;
  api.onEvent((e) => { if (e.type === 'notify-open' && typeof e.id === 'string') reveal(e.id); });
  api.call<string | null>('notify:pending').then((id) => { if (id) reveal(id); }).catch(() => {});

  if (isWeb) {
    Promise.all([
      api.call<boolean>('app:isPreview').catch(() => false),
      api.call<NotifyPrefs>('notify:settings').catch(() => null),
    ]).then(([preview, prefs]) => {
      baseTitle = preview ? 'Switchboard — Preview' : 'Switchboard';
      if (prefs && typeof prefs.badge === 'boolean') badgeEnabled = prefs.badge;
      applyWebTitle();
    });
  }

  let last = '';
  const push = () => {
    const flag = (window as any).__sbAttention;
    const attention = Array.isArray(flag) ? flag.length : 0;
    const open = useStore.getState().inspector;
    const front = typeof document !== 'undefined' ? document.visibilityState === 'visible' && document.hasFocus() : true;
    applyWebTitle();
    const key = `${open}|${attention}|${front}`;
    if (key === last) return;
    last = key;
    api.call('notify:state', { open, attention, front }).catch(() => { last = ''; });
  };
  // The board recomputes __sbAttention after it renders, so look shortly after anything changes.
  let t: ReturnType<typeof setTimeout> | undefined;
  const soon = () => { clearTimeout(t); t = setTimeout(push, 200); };
  useStore.subscribe(soon);
  useSeen.subscribe(soon);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', soon);
    window.addEventListener('focus', soon);
    window.addEventListener('blur', soon);
  }
  setInterval(push, 2000);
  soon();
}
