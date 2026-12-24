// Minimal service worker — keeps the extension alive and handles icon badge.


chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get('theme', data => {
    if (!data.theme) chrome.storage.local.set({ theme: 'auto' });
  });
});

// Update the toolbar icon badge when a tab is a markdown file
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status !== 'complete') return;
  const url = (tab.url || '').toLowerCase();
  const MD_EXTS = ['.md', '.markdown', '.mdown', '.mkd', '.mkdn', '.mdwn', '.mdtext'];
  const isMarkdown = MD_EXTS.some(e => url.split('?')[0].endsWith(e));
  chrome.action.setBadgeText({ tabId, text: isMarkdown ? 'MD' : '' });
  chrome.action.setBadgeBackgroundColor({ tabId, color: isMarkdown ? '#0969da' : '#888' });
});

// Reads the requesting tab's own Markdown file for live reload. Content
// scripts can't fetch file:// URLs themselves; the service worker can when
// "Allow access to file URLs" is on. Only the sender's own page URL is ever
// read, and only Markdown extensions, so this can't be used to read other files.
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!msg || msg.type !== 'mv-read-file') return;
  const strip = u => (u || '').split('#')[0].split('?')[0];
  const url = strip(msg.url);
  const MD_EXTS = /\.(md|markdown|mdown|mkd|mkdn|mdwn|mdtext)$/i;
  if (sender.id !== chrome.runtime.id || !url.startsWith('file:///') ||
      url !== strip(sender.url) || !MD_EXTS.test(url)) {
    reply({ error: 'Not allowed' });
    return;
  }
  fetch(url, { cache: 'no-store' })
    .then(r => r.text())
    .then(text => reply({ text }), e => reply({ error: e.message }));
  return true; // async reply
});
