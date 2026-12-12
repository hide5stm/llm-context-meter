import { saveSettings } from '../shared/settings';

// Materialize the defaults on first install so the popup always has a full
// settings object to render.
chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') {
    void saveSettings({}).catch(() => {
      // Nothing to recover from here; the defaults are also applied on read.
    });
  }
});
