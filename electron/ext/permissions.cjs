'use strict';
// macOS permissions Switchboard needs. Accessibility lets it press Return in Grok Bot. Linux,
// Windows, and Web mode have no such permission, so there is nothing to ask for there.
const { IS_ELECTRON } = require('../util.cjs');
const PKG_VERSION = require('../../package.json').version;

const ACCESSIBILITY_URL = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility';
const isMac = process.platform === 'darwin';

function status() {
  if (!isMac || !IS_ELECTRON) return { accessibility: true, applies: false };
  // The end-to-end test pins the answer (SB_TEST_ACCESSIBILITY=0 or 1) so it doesn't depend on this Mac's settings.
  const pinned = process.env.SB_TEST_ACCESSIBILITY;
  if (pinned === '0' || pinned === '1') return { accessibility: pinned === '1', applies: true };
  return { accessibility: require('electron').systemPreferences.isTrustedAccessibilityClient(false), applies: true };
}

async function openAccessibility() {
  if (!isMac || !IS_ELECTRON) return status();
  const { systemPreferences, shell } = require('electron');
  // Passing true adds Switchboard to the Accessibility list so the user only has to flip it on.
  systemPreferences.isTrustedAccessibilityClient(true);
  await shell.openExternal(ACCESSIBILITY_URL);
  return status();
}

module.exports = {
  handlers: {
    'app:version': () => (IS_ELECTRON ? require('electron').app.getVersion() : PKG_VERSION),
    'perm:status': () => status(),
    'perm:openAccessibility': () => openAccessibility(),
  },
};
