/* global chrome, loadSettings, saveSetting, FONT_SIZE_MIN, FONT_SIZE_MAX */
(function () {
  'use strict';

  const MD_EXTS = ['.md', '.markdown', '.mdown', '.mkd', '.mkdn', '.mdwn', '.mdtext'];

  function isMarkdownUrl(url) {
    if (!url) return false;
    const clean = url.toLowerCase().split('?')[0].split('#')[0];
    return MD_EXTS.some(e => clean.endsWith(e));
  }

  // ── Status indicator ────────────────────────────────────────────────────────
  function updateStatus(tab) {
    const dot  = document.getElementById('status-dot');
    const text = document.getElementById('status-text');
    if (isMarkdownUrl(tab && tab.url)) {
      dot.classList.add('active');
      text.textContent = 'Active on this page';
    } else {
      dot.classList.remove('active');
      text.textContent = 'Not a Markdown file';
    }
  }

  chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => updateStatus(tab));

  // ── File access hint (only when it's actually off) ──────────────────────────
  chrome.extension.isAllowedFileSchemeAccess(allowed => {
    document.getElementById('file-access').hidden = allowed;
  });
  document.getElementById('ext-settings').addEventListener('click', e => {
    e.preventDefault();
    chrome.tabs.create({ url: 'chrome://extensions/?id=' + chrome.runtime.id });
  });

  document.getElementById('version').textContent = 'v' + chrome.runtime.getManifest().version;

  // ── Settings controls ───────────────────────────────────────────────────────
  function selectSegment(group, value) {
    group.querySelectorAll('button').forEach(b => {
      const on = b.dataset.value === value;
      b.classList.toggle('active', on);
      b.setAttribute('aria-checked', String(on));
      b.tabIndex = on ? 0 : -1; // roving tabindex: one tab stop per group
    });
  }

  // The popup follows the viewer's theme setting.
  function applyPopupTheme(theme) {
    if (theme === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.dataset.theme = theme;
  }

  loadSettings().then(settings => {
    applyPopupTheme(settings.theme);
    // Segmented radio groups (theme, page width)
    document.querySelectorAll('.segmented').forEach(group => {
      const key = group.dataset.setting;
      selectSegment(group, settings[key]);
      group.addEventListener('click', e => {
        const btn = e.target.closest('button');
        if (!btn) return;
        selectSegment(group, btn.dataset.value);
        saveSetting(key, btn.dataset.value);
        if (key === 'theme') applyPopupTheme(btn.dataset.value);
      });
      // Arrow keys move between options, as in a native radio group.
      group.addEventListener('keydown', e => {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
        e.preventDefault();
        const btns = [...group.querySelectorAll('button')];
        const i = btns.findIndex(b => b.classList.contains('active'));
        const dir = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1;
        const next = btns[(i + dir + btns.length) % btns.length];
        next.focus();
        next.click();
      });
    });

    // Text size slider
    const slider = document.getElementById('font-size');
    const out = document.getElementById('font-size-val');
    slider.min = FONT_SIZE_MIN;
    slider.max = FONT_SIZE_MAX;
    slider.value = settings.fontSize;
    out.textContent = settings.fontSize + 'px';
    slider.addEventListener('input', () => {
      out.textContent = slider.value + 'px';
      saveSetting('fontSize', Number(slider.value));
    });

    // Feature switches
    document.querySelectorAll('input.switch').forEach(input => {
      const key = input.dataset.setting;
      input.checked = settings[key];
      input.addEventListener('change', () => saveSetting(key, input.checked));
    });
  });
})();
