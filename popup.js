/* global chrome */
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
    if (isMarkdownUrl(tab?.url)) {
      dot.classList.add('active');
      text.textContent = 'Active on this page';
    } else {
      dot.classList.remove('active');
      text.textContent = 'Not a Markdown file';
    }
  }

  chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
    updateStatus(tab);
  });

  // ── Extension settings link ──────────────────────────────────────────────────
  document.getElementById('ext-settings').addEventListener('click', e => {
    e.preventDefault();
    chrome.tabs.create({ url: 'chrome://extensions/?id=' + chrome.runtime.id });
  });

})();
