// What to call keys and the computer on this platform: ⌘ and ⌥ on a Mac, Ctrl and Alt on Linux and
// Windows (where the shortcuts are Ctrl+K and so on; see the (e.metaKey || e.ctrlKey) handlers).
function detectPlatform(): string {
  if (typeof window !== 'undefined' && window.sbBridge?.platform) return window.sbBridge.platform;
  if (typeof navigator !== 'undefined') {
    const ua = ((navigator as any).userAgentData?.platform || navigator.platform || navigator.userAgent || '').toLowerCase();
    if (ua.includes('mac') || ua.includes('iphone') || ua.includes('ipad')) return 'darwin';
    if (ua.includes('win')) return 'win32';
  }
  return 'linux';
}

export const isElectron = typeof window !== 'undefined' && !!window.sbBridge && window.sbBridge.mode !== 'web';
export const isWeb = !isElectron;
export const isMac = detectPlatform() === 'darwin';
export const isWindows = detectPlatform() === 'win32';

// key('K') is "⌘K" on a Mac and "Ctrl+K" elsewhere; alt('Space') is "⌥Space" or "Alt+Space".
export const key = (k: string) => (isMac ? `⌘${k}` : `Ctrl+${k}`);
export const alt = (k: string) => (isMac ? `⌥${k}` : `Alt+${k}`);
export const ENTER = isMac ? '↵' : 'Enter';

export const HERE = isWeb ? 'this server' : (isMac ? 'this Mac' : 'this computer');
