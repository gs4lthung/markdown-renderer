/* global chrome, module */
// Viewer settings shared by the popup and the content scripts. Stored as
// individual keys in chrome.storage.local so each can change independently
// (and so the existing `theme` / `liveReload` keys keep working).
'use strict';

const SETTINGS_DEFAULTS = Object.freeze({
  theme: 'auto',          // 'auto' | 'light' | 'dark'
  fontSize: 16,           // px, FONT_SIZE_MIN…FONT_SIZE_MAX
  contentWidth: 'normal', // key of CONTENT_WIDTHS
  mermaid: true,
  math: true,
  liveReload: true,
});

const FONT_SIZE_MIN = 13;
const FONT_SIZE_MAX = 22;
const CONTENT_WIDTHS = Object.freeze({ narrow: '720px', normal: '900px', wide: '1200px', full: 'none' });
const THEMES = ['auto', 'light', 'dark'];

// Coerces stored values (which may be missing, stale or hand-edited) into a
// complete, valid settings object.
function normalizeSettings(raw) {
  const r = raw || {};
  const size = Math.round(Number(r.fontSize));
  return {
    theme: THEMES.includes(r.theme) ? r.theme : SETTINGS_DEFAULTS.theme,
    fontSize: Number.isFinite(size) ? Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, size)) : SETTINGS_DEFAULTS.fontSize,
    contentWidth: Object.prototype.hasOwnProperty.call(CONTENT_WIDTHS, r.contentWidth) ? r.contentWidth : SETTINGS_DEFAULTS.contentWidth,
    mermaid: r.mermaid !== false,
    math: r.math !== false,
    liveReload: r.liveReload !== false,
  };
}

function loadSettings() {
  return new Promise(resolve => {
    try {
      chrome.storage.local.get(Object.keys(SETTINGS_DEFAULTS), data => resolve(normalizeSettings(data)));
    } catch {
      resolve(normalizeSettings({}));
    }
  });
}

function saveSetting(key, value) {
  try { chrome.storage.local.set({ [key]: value }); } catch {}
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { SETTINGS_DEFAULTS, FONT_SIZE_MIN, FONT_SIZE_MAX, CONTENT_WIDTHS, normalizeSettings };
}
