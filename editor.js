/* global chrome */
// Editor UI: table of contents, live preview, search, word count, save/
// download, the format toolbar, keyboard shortcuts, split-mode scroll sync,
// and view/edit/split mode switching. Depends on parser.js (parseMarkdown,
// slugify) and diagram-math.js (renderMermaidBlocks, renderMathBlocks)
// having already loaded — see manifest.json's content_scripts order. Reads
// and writes the shared `rawContent` / `currentMode` / `previewTimer` state
// declared in content.js; safe because those functions are only ever
// invoked after all content-script files have finished loading (see
// content.js's init()), by which point every file's top-level declarations
// already exist in the shared isolated-world global scope.
'use strict';

// ── TOC ──────────────────────────────────────────────────────────────────────

function buildTOC(container) {
  const hs = [...container.querySelectorAll('h1,h2,h3,h4,h5,h6')];
  if (hs.length < 3) return null;

  const nav = document.createElement('nav');
  nav.id = 'md-toc';
  nav.innerHTML = '<div class="toc-title">Contents</div>';

  // Build tree from flat heading list
  const minLevel = Math.min(...hs.map(h => +h.tagName[1]));
  const root = { level: minLevel - 1, children: [] };
  const stack = [root];
  hs.forEach(h => {
    const node = { level: +h.tagName[1], h, children: [] };
    while (stack.length > 1 && stack[stack.length - 1].level >= node.level) stack.pop();
    stack[stack.length - 1].children.push(node);
    stack.push(node);
  });

  const CHEVRON = `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>`;

  function renderList(nodes) {
    if (!nodes.length) return null;
    const ul = document.createElement('ul');
    nodes.forEach(node => {
      const li = document.createElement('li');
      const hasChildren = node.children.length > 0;
      const row = document.createElement('div');
      row.className = 'toc-row';

      if (hasChildren) {
        li.classList.add('toc-open');
        const btn = document.createElement('button');
        btn.className = 'toc-toggle';
        btn.setAttribute('aria-label', 'Toggle section');
        btn.setAttribute('aria-expanded', 'true');
        btn.innerHTML = CHEVRON;
        btn.addEventListener('click', e => {
          e.stopPropagation();
          const open = li.classList.toggle('toc-open');
          btn.setAttribute('aria-expanded', String(open));
        });
        row.appendChild(btn);
      } else {
        const leaf = document.createElement('span');
        leaf.className = 'toc-leaf';
        row.appendChild(leaf);
      }

      const a = document.createElement('a');
      a.href = '#' + node.h.id;
      // Label from the heading text minus footnote markers ("Intro¹" → "Intro").
      const label = node.h.cloneNode(true);
      label.querySelectorAll('.fn-ref, .heading-anchor').forEach(el => el.remove());
      a.textContent = label.textContent.trim();
      row.appendChild(a);
      li.appendChild(row);

      if (hasChildren) {
        const childUl = renderList(node.children);
        if (childUl) li.appendChild(childUl);
      }
      ul.appendChild(li);
    });
    return ul;
  }

  const list = renderList(root.children);
  if (list) nav.appendChild(list);
  return nav;
}

// ── Copy / Download Buttons ──────────────────────────────────────────────────

function attachCopyButtons(container) {
  container.querySelectorAll('.cb-copy').forEach(btn => {
    btn.addEventListener('click', () => {
      const code = btn.closest('.cb-wrap').querySelector('code').textContent;
      navigator.clipboard.writeText(code).then(() => {
        btn.textContent = 'Copied!';
        btn.classList.add('copied');
        setTimeout(() => { btn.textContent = 'Copy'; btn.classList.remove('copied'); }, 2000);
      }).catch(() => {});
    });
  });
}

// Hover "copy link" button on each heading. Icon-only (no text nodes) so it
// stays out of the TOC labels, search matches and DOCX export.
const ANCHOR_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>';

function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text);
  }
  return new Promise((resolve, reject) => {
    const ta = Object.assign(document.createElement('textarea'), { value: text });
    ta.style.cssText = 'position:fixed;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    ok ? resolve() : reject(new Error('copy failed'));
  });
}

function attachHeadingAnchors(container) {
  container.querySelectorAll('h1[id], h2[id], h3[id], h4[id], h5[id], h6[id]').forEach(h => {
    if (h.querySelector('.heading-anchor')) return;
    const btn = document.createElement('button');
    btn.className = 'heading-anchor';
    btn.type = 'button';
    btn.title = 'Copy link to this section';
    btn.setAttribute('aria-label', 'Copy link to this section');
    btn.innerHTML = ANCHOR_ICON;
    btn.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      const url = location.href.split('#')[0] + '#' + encodeURIComponent(h.id);
      copyText(url).then(() => showToast('Link copied'), () => showToast('Could not copy link'));
    });
    h.appendChild(btn);
  });
}

function attachImageDownloadButtons(container) {
  container.querySelectorAll('.img-download-btn').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();

      const src = btn.dataset.src;
      const alt = btn.dataset.alt || 'image';
      const img = btn.closest('.img-wrap').querySelector('img');

      if (!src) return;

      try {
        // Try to fetch the image
        const response = await fetch(src);
        const blob = await response.blob();

        // Create download link
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;

        // Extract filename from URL or use alt text
        let filename = alt;
        try {
          const urlObj = new URL(src, location.href);
          const pathname = urlObj.pathname;
          const match = pathname.match(/\/([^\/]+\.(png|jpg|jpeg|gif|webp|svg|bmp|ico))$/i);
          if (match) filename = match[1];
        } catch {}

        // Ensure filename has extension
        if (!filename.match(/\.(png|jpg|jpeg|gif|webp|svg|bmp|ico)$/i)) {
          filename += '.png';
        }

        link.download = filename;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);

        // Clean up object URL
        setTimeout(() => URL.revokeObjectURL(url), 100);

        // Show feedback
        const originalHTML = btn.innerHTML;
        btn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>';
        btn.classList.add('downloaded');
        setTimeout(() => {
          btn.innerHTML = originalHTML;
          btn.classList.remove('downloaded');
        }, 2000);

      } catch (error) {
        console.error('Failed to download image:', error);
        // Fallback: open in new tab — only for plain web/file URLs, never
        // javascript:/data: or anything else a Markdown file could smuggle in.
        try {
          const u = new URL(src, location.href);
          if (['http:', 'https:', 'file:'].includes(u.protocol)) window.open(u.href, '_blank', 'noopener');
        } catch {}
      }
    });
  });
}

function showToast(msg) {
  const toast = document.getElementById('md-toast');
  if (!toast) return;
  toast.textContent = msg;
  toast.classList.add('visible');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => toast.classList.remove('visible'), 2200);
}

// ── Live Preview ─────────────────────────────────────────────────────────────

function schedulePreviewUpdate() {
  onDocumentEdited();
  clearTimeout(previewTimer);
  previewTimer = setTimeout(flushPreview, 220);
}

function attachImageErrorHandlers(container) {
  container.querySelectorAll('img').forEach(img => {
    if (img.complete && img.naturalWidth === 0 && img.src) markImageBroken(img);
    else img.addEventListener('error', () => markImageBroken(img), { once: true });
  });
}

function markImageBroken(img) {
  const span = document.createElement('span');
  span.className = 'img-broken';
  span.textContent = '⚠ Image not found: ' + (img.alt || img.getAttribute('src') || 'unknown');
  img.replaceWith(span);
}

// Wires up everything a freshly rendered preview needs. Used by the initial
// render, flushPreview (editing) and live reload.
function decoratePreview(container) {
  if (viewerSettings.mermaid) renderMermaidBlocks(container);
  else showDiagramSources(container);
  attachCopyButtons(container);
  if (viewerSettings.math) renderMathBlocks(container);
  attachImageErrorHandlers(container);
  attachImageDownloadButtons(container);
  attachHeadingAnchors(container);
  attachTaskToggles(container);
  makeZoomablesFocusable(container);
}

// Mermaid turned off in settings: show each diagram's source as a code block
// instead of a "Loading diagram…" placeholder.
function showDiagramSources(container) {
  container.querySelectorAll('.mermaid-pending').forEach(el => {
    const tpl = document.createElement('template');
    tpl.innerHTML = sanitizeHtml(codeBlockHtml('mermaid', el.dataset.diagram || ''));
    el.replaceWith(tpl.content);
  });
}

// "4 min read" next to the filename, from the current Markdown source.
function updateReadingTime(src) {
  const el = document.getElementById('md-readtime');
  if (!el) return;
  const { words, minutes } = wordStats(src);
  el.textContent = words ? `${minutes} min read` : '';
  el.title = words ? `${words.toLocaleString()} words` : '';
}

function renderPreview(src) {
  const preview = document.getElementById('md-content');
  if (!preview) return;
  preview.innerHTML = parseMarkdown(src);
  decoratePreview(preview);
  updateReadingTime(src);
  scheduleHeadingConnectorUpdate();
}

function flushPreview() {
  const ta = document.getElementById('md-editor');
  if (!ta) return;
  rawContent = ta.value;
  renderPreview(rawContent);
}

// ── Search Functionality ───────────────────────────────────────────────────────

let searchState = {
  query: '',
  matches: [],
  currentMatch: -1,
  highlights: []
};

function clearHighlights() {
  searchState.highlights.forEach(el => {
    const parent = el.parentNode;
    if (parent) {
      parent.replaceChild(document.createTextNode(el.textContent), el);
      parent.normalize();
    }
  });
  searchState.highlights = [];
  searchState.matches = [];
  searchState.currentMatch = -1;
}

function highlightSearchMatches(query, container) {
  clearHighlights();

  if (!query.trim()) {
    updateSearchUI();
    return;
  }

  const regex = new RegExp(`(${escapeRegex(query)})`, 'gi');
  const textNodes = [];

  // Find all text nodes in the content
  const walker = document.createTreeWalker(
    container,
    NodeFilter.SHOW_TEXT,
    {
      acceptNode: (node) => {
        if (node.parentElement.closest('code, pre, .no-search, .cb-wrap, .mermaid-wrap')) {
          return NodeFilter.FILTER_REJECT;
        }
        return node.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
      }
    }
  );

  let node;
  while (node = walker.nextNode()) {
    if (regex.test(node.textContent)) {
      textNodes.push(node);
    }
  }

  // Apply highlighting
  textNodes.forEach(node => {
    const parent = node.parentNode;
    const fragment = document.createDocumentFragment();
    const parts = node.textContent.split(regex);

    parts.forEach(part => {
      if (regex.test(part)) {
        const mark = document.createElement('mark');
        mark.className = 'search-highlight';
        mark.textContent = part;
        searchState.matches.push(mark);
        fragment.appendChild(mark);
        searchState.highlights.push(mark);
      } else {
        fragment.appendChild(document.createTextNode(part));
      }
    });

    parent.replaceChild(fragment, node);
  });

  searchState.query = query;
  if (searchState.matches.length > 0) {
    searchState.currentMatch = 0;
    scrollToMatch(0);
  }
  updateSearchUI();
}

function escapeRegex(string) {
  return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function scrollToMatch(index) {
  if (index < 0 || index >= searchState.matches.length) return;

  // Remove previous current match highlight
  searchState.matches.forEach(m => m.classList.remove('search-highlight-current'));

  // Add current match highlight
  const current = searchState.matches[index];
  current.classList.add('search-highlight-current');

  // Scroll into view
  current.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function updateSearchUI() {
  const count = document.getElementById('search-count');
  const input = document.getElementById('search-input');

  if (count) {
    if (searchState.matches.length === 0) {
      count.textContent = 'No results';
      count.className = 'search-count search-no-results';
    } else {
      count.textContent = `${searchState.currentMatch + 1} of ${searchState.matches.length}`;
      count.className = 'search-count';
    }
  }
}

function nextMatch() {
  if (searchState.matches.length === 0) return;
  searchState.currentMatch = (searchState.currentMatch + 1) % searchState.matches.length;
  scrollToMatch(searchState.currentMatch);
  updateSearchUI();
}

function prevMatch() {
  if (searchState.matches.length === 0) return;
  searchState.currentMatch = (searchState.currentMatch - 1 + searchState.matches.length) % searchState.matches.length;
  scrollToMatch(searchState.currentMatch);
  updateSearchUI();
}

function closeSearch() {
  const searchContainer = document.getElementById('search-container');
  if (searchContainer) {
    searchContainer.classList.add('search-hidden');
  }
  clearHighlights();
}

function openSearch() {
  const searchContainer = document.getElementById('search-container');
  const searchInput = document.getElementById('search-input');
  if (searchContainer) {
    searchContainer.classList.remove('search-hidden');
    searchInput.focus();
  }
}

// ── Word Count ───────────────────────────────────────────────────────────────

function updateWordCount() {
  const ta = document.getElementById('md-editor');
  const wc = document.getElementById('md-wc');
  if (!ta || !wc) return;
  const { words, minutes } = wordStats(ta.value);
  wc.textContent = `${words.toLocaleString()} words · ${minutes} min · ${ta.value.length.toLocaleString()} chars`;
}

// ── Save / Download ──────────────────────────────────────────────────────────

async function saveFile() {
  // currentText(), not the textarea: the editor is empty until first opened.
  const content = currentText();
  if (typeof window.showSaveFilePicker === 'function') {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: getFilename(),
        types: [{ description: 'Markdown', accept: { 'text/markdown': ['.md', '.markdown'] } }]
      });
      const writable = await handle.createWritable();
      await writable.write(content);
      await writable.close();
      showToast('File saved');
      afterSave();
      return;
    } catch (e) {
      if (e.name === 'AbortError') return;
    }
  }
  downloadFile(content);
}

function downloadFile(content) {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  Object.assign(document.createElement('a'), { href: url, download: getFilename() }).click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  showToast('Downloaded');
}

// ── Format Apply ─────────────────────────────────────────────────────────────

function applyFormat(type) {
  const ta = document.getElementById('md-editor');
  if (!ta) return;

  const ss = ta.selectionStart;
  const se = ta.selectionEnd;
  const val = ta.value;
  const sel = val.slice(ss, se);
  const lineStart = val.lastIndexOf('\n', ss - 1) + 1;
  const lineEndRaw = val.indexOf('\n', se);
  const lineEnd = lineEndRaw === -1 ? val.length : lineEndRaw;
  const currentLine = val.slice(lineStart, lineEnd);

  let newVal, newSS, newSE;

  const wrap = (before, placeholder, after = before) => {
    const text = sel || placeholder;
    newVal = val.slice(0, ss) + before + text + after + val.slice(se);
    newSS = ss + before.length;
    newSE = newSS + text.length;
  };

  const wrapLines = (prefix, placeholder) => {
    const lines = (sel || placeholder).split('\n');
    const ins = lines.map((l, i) =>
      typeof prefix === 'function' ? prefix(l, i) : prefix + l
    ).join('\n');
    newVal = val.slice(0, ss) + ins + val.slice(se);
    newSS = ss; newSE = ss + ins.length;
  };

  switch (type) {
    case 'bold':   wrap('**', 'bold text');   break;
    case 'italic': wrap('*',  'italic text'); break;
    case 'strike': wrap('~~', 'text');        break;
    case 'code':   wrap('`',  'code');        break;

    case 'link': {
      const label = sel || 'link text';
      const ins = `[${label}](url)`;
      newVal = val.slice(0, ss) + ins + val.slice(se);
      newSS = ss + label.length + 3; newSE = newSS + 3; // select "url"
      break;
    }
    case 'image': {
      const alt = sel || 'alt text';
      const ins = `![${alt}](url)`;
      newVal = val.slice(0, ss) + ins + val.slice(se);
      newSS = ss + alt.length + 4; newSE = newSS + 3;
      break;
    }

    case 'h1': case 'h2': case 'h3': case 'h4': {
      const lvl = { h1: '#', h2: '##', h3: '###', h4: '####' }[type];
      const stripped = currentLine.replace(/^#{1,6}\s/, '');
      const existing = currentLine.match(/^(#{1,6})\s/);
      const newLine = (existing && existing[1] === lvl) ? stripped : `${lvl} ${stripped}`;
      newVal = val.slice(0, lineStart) + newLine + val.slice(lineEnd);
      newSS = lineStart + newLine.length; newSE = newSS;
      break;
    }

    case 'ul':    wrapLines('- ',    'List item');  break;
    case 'ol':    wrapLines((l, i) => `${i + 1}. ${l}`, 'List item'); break;
    case 'task':  wrapLines('- [ ] ', 'Task item'); break;
    case 'quote': wrapLines('> ',    'Quoted text'); break;

    case 'codeblock': {
      const code = sel || 'code here';
      const ins = `\`\`\`\n${code}\n\`\`\``;
      newVal = val.slice(0, ss) + ins + val.slice(se);
      newSS = ss + 4; newSE = newSS + code.length;
      break;
    }

    case 'mathinline': wrap('$', 'x^2'); break;

    case 'mathblock': {
      // Delimiters go on their own lines — required for a multi-line LaTeX
      // formula, and just as valid for a short one — so this template is the
      // one shape that always works, without the user needing to know the
      // convention themselves.
      const formula = sel || 'x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}';
      const ins = `$$\n${formula}\n$$`;
      newVal = val.slice(0, ss) + ins + val.slice(se);
      newSS = ss + 3; newSE = newSS + formula.length;
      break;
    }
    case 'hr': {
      const prefix = ss > 0 && val[ss - 1] !== '\n' ? '\n' : '';
      const ins = `${prefix}\n---\n\n`;
      newVal = val.slice(0, ss) + ins + val.slice(se);
      newSS = newSE = ss + ins.length;
      break;
    }
    case 'table': {
      const ins = '\n| Header 1 | Header 2 | Header 3 |\n| :--- | :--- | :--- |\n| Cell | Cell | Cell |\n';
      newVal = val.slice(0, ss) + ins + val.slice(se);
      newSS = newSE = ss + ins.length;
      break;
    }
    default: return;
  }

  ta.value = newVal;
  ta.selectionStart = newSS;
  ta.selectionEnd = newSE;
  ta.focus();
  schedulePreviewUpdate();
  updateWordCount();
}

// ── Editor Keyboard Handler ───────────────────────────────────────────────────

function handleEditorKeydown(e) {
  const ta = e.currentTarget;

  // Ctrl / Cmd shortcuts
  if (e.ctrlKey || e.metaKey) {
    const map = { b: 'bold', i: 'italic', k: 'link', e: 'code' };
    if (map[e.key.toLowerCase()]) { e.preventDefault(); applyFormat(map[e.key.toLowerCase()]); return; }
    if (e.key.toLowerCase() === 's') { e.preventDefault(); saveFile(); return; }
  }

  // Tab → indent / unindent
  if (e.key === 'Tab') {
    e.preventDefault();
    const ss = ta.selectionStart;
    const se = ta.selectionEnd;
    const val = ta.value;
    if (e.shiftKey) {
      const ls = val.lastIndexOf('\n', ss - 1) + 1;
      if (val.slice(ls, ls + 2) === '  ') {
        ta.value = val.slice(0, ls) + val.slice(ls + 2);
        ta.selectionStart = Math.max(ls, ss - 2);
        ta.selectionEnd   = Math.max(ls, se - 2);
      }
    } else {
      ta.value = val.slice(0, ss) + '  ' + val.slice(se);
      ta.selectionStart = ta.selectionEnd = ss + 2;
    }
    schedulePreviewUpdate();
    return;
  }

  // Enter → continue list items automatically
  if (e.key === 'Enter') {
    const ss = ta.selectionStart;
    const val = ta.value;
    const ls = val.lastIndexOf('\n', ss - 1) + 1;
    const line = val.slice(ls, ss);

    const ul = line.match(/^(\s*)([-*+])\s(?:\[[ xX]\]\s)?(.*)$/);
    if (ul) {
      e.preventDefault();
      if (!ul[3].trim()) {
        // Empty item → exit list
        ta.value = val.slice(0, ls) + '\n' + val.slice(ss);
        ta.selectionStart = ta.selectionEnd = ls + 1;
      } else {
        const prefix = `${ul[1]}${ul[2]} `;
        ta.value = val.slice(0, ss) + '\n' + prefix + val.slice(ss);
        ta.selectionStart = ta.selectionEnd = ss + 1 + prefix.length;
      }
      schedulePreviewUpdate(); return;
    }

    const ol = line.match(/^(\s*)(\d+)\.\s(.*)$/);
    if (ol) {
      e.preventDefault();
      if (!ol[3].trim()) {
        ta.value = val.slice(0, ls) + '\n' + val.slice(ss);
        ta.selectionStart = ta.selectionEnd = ls + 1;
      } else {
        const prefix = `${ol[1]}${+ol[2] + 1}. `;
        ta.value = val.slice(0, ss) + '\n' + prefix + val.slice(ss);
        ta.selectionStart = ta.selectionEnd = ss + 1 + prefix.length;
      }
      schedulePreviewUpdate(); return;
    }
  }
}

// ── Scroll Sync (split mode) ──────────────────────────────────────────────────

function setupScrollSync() {
  const editor  = document.getElementById('md-editor');
  const preview = document.getElementById('md-content');
  if (!editor || !preview) return;
  let lock = false;
  editor.addEventListener('scroll', () => {
    if (lock) return; lock = true;
    const r = editor.scrollTop / Math.max(1, editor.scrollHeight - editor.clientHeight);
    preview.scrollTop = r * (preview.scrollHeight - preview.clientHeight);
    scheduleHeadingConnectorUpdate();
    requestAnimationFrame(() => { lock = false; });
  });
  preview.addEventListener('scroll', () => {
    if (lock) return; lock = true;
    const r = preview.scrollTop / Math.max(1, preview.scrollHeight - preview.clientHeight);
    editor.scrollTop = r * (editor.scrollHeight - editor.clientHeight);
    scheduleHeadingConnectorUpdate();
    requestAnimationFrame(() => { lock = false; });
  });
}

// ── Mode Sync Helpers ─────────────────────────────────────────────────────────

// Returns a stateful function that generates deduplicated heading IDs —
// mirrors the counter logic in parseBlocks so editor-text scanning stays in sync.
function makeIdCounter() {
  const map = new Map();
  return text => {
    const base = slugify(text);
    const n = map.get(base) || 0;
    map.set(base, n + 1);
    return n === 0 ? base : `${base}-${n}`;
  };
}

// Returns the ID of the heading currently visible near the top of the preview.
function getActiveHeadingId() {
  const active = document.querySelector('#md-toc a.active');
  if (active) return active.getAttribute('href').slice(1);
  const content = document.getElementById('md-content');
  if (!content) return null;
  const top = content.getBoundingClientRect().top;
  for (const h of content.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
    const r = h.getBoundingClientRect();
    if (r.top >= top && r.top < top + content.clientHeight * 0.6) return h.id;
  }
  return null;
}

// Returns the 0-based line index of the heading with the given id (ATX or
// setext), using the same dedup-id scheme parseBlocks uses to assign ids, or
// -1 if not found. Shared by syncEditorToHeading and the heading connector.
function findHeadingLineIndex(lines, id) {
  const nextId = makeIdCounter();
  for (let i = 0; i < lines.length; i++) {
    const atx = lines[i].match(/^(#{1,6})\s+(.*?)\s*(?:\s+#+)?\s*$/);
    if (atx) {
      if (nextId(atx[2]) === id) return i;
      continue;
    }
    if (i + 1 < lines.length && lines[i].trim()) {
      const nxt = lines[i + 1].trim();
      if (/^=+$/.test(nxt) || (/^-+$/.test(nxt) && !/^[-*+]\s/.test(lines[i]))) {
        if (nextId(lines[i].trim()) === id) return i;
      }
    }
  }
  return -1;
}

// Scrolls the editor textarea so that the heading with `id` is near the top.
function syncEditorToHeading(id) {
  const editor = document.getElementById('md-editor');
  if (!editor || !id) return;
  const lineIndex = findHeadingLineIndex(editor.value.split('\n'), id);
  if (lineIndex === -1) return;
  const lh = parseFloat(getComputedStyle(editor).lineHeight) || 22;
  editor.scrollTop = Math.max(0, lineIndex * lh - editor.clientHeight * 0.1);
}

// ── Heading Connector (split mode) ────────────────────────────────────────────
// Draws a curved line from the active heading in the preview to its matching
// line in the editor, so it's visually obvious which section the two panes
// are lined up on — useful because scroll sync is ratio-based and can drift
// when a rendered block (a diagram, a math box) takes very different
// vertical space than its raw source lines.

let _connectorRaf = null;

function scheduleHeadingConnectorUpdate() {
  if (_connectorRaf) return;
  _connectorRaf = requestAnimationFrame(() => {
    _connectorRaf = null;
    updateHeadingConnector();
  });
}

// Finds the heading whose section the preview's current scroll position is
// within — the last heading (in document order) that has scrolled up to or
// past the container's own top edge, defaulting to the first heading if
// none has yet. Deliberately not getActiveHeadingId(): that one only marks a
// heading "active" once the scroll-spy IntersectionObserver has fired with
// it inside a narrow band near the top, which can lag or never trigger
// right after switching into split mode — this always returns something as
// soon as there's at least one heading.
function getCurrentPreviewHeadingId(container) {
  const headings = container.querySelectorAll('h1,h2,h3,h4,h5,h6');
  if (!headings.length) return null;
  const containerTop = container.getBoundingClientRect().top;
  let current = headings[0];
  for (const h of headings) {
    if (h.getBoundingClientRect().top <= containerTop + 1) current = h;
    else break;
  }
  return current.id;
}

function updateHeadingConnector() {
  const svg = document.getElementById('md-heading-connector');
  if (!svg) return;

  if (currentMode !== 'split') {
    svg.classList.remove('visible');
    return;
  }

  const preview = document.getElementById('md-content');
  const editor  = document.getElementById('md-editor');
  if (!preview || !editor) {
    svg.classList.remove('visible');
    return;
  }

  const id = getCurrentPreviewHeadingId(preview);
  const headingEl = id && document.getElementById(id);
  if (!headingEl) {
    svg.classList.remove('visible');
    return;
  }

  const lineIndex = findHeadingLineIndex(editor.value.split('\n'), id);
  if (lineIndex === -1) {
    svg.classList.remove('visible');
    return;
  }

  const previewRect = preview.getBoundingClientRect();
  const editorRect  = editor.getBoundingClientRect();
  const headingRect = headingEl.getBoundingClientRect();

  const style = getComputedStyle(editor);
  const lh = parseFloat(style.lineHeight) || 22;
  const paddingTop = parseFloat(style.paddingTop) || 0;

  // Clamp each end to stay within its own pane's visible bounds — rather
  // than hiding the line — so the connector still shows *direction* even
  // when the two panes have drifted apart (ratio-based scroll sync doesn't
  // keep them pixel-aligned when a block renders at very different heights
  // in each pane, which is exactly when this is most useful to see).
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const edgeMargin = 6;

  const startX = previewRect.right;
  const startY = clamp(
    headingRect.top + headingRect.height / 2,
    previewRect.top + edgeMargin, previewRect.bottom - edgeMargin
  );
  const endX = editorRect.left;
  const rawEndY = editorRect.top + paddingTop + (lineIndex + 0.5) * lh - editor.scrollTop;
  const endY = clamp(rawEndY, editorRect.top + edgeMargin, editorRect.bottom - edgeMargin);

  const midX = (startX + endX) / 2;
  svg.querySelector('path').setAttribute(
    'd', `M ${startX} ${startY} C ${midX} ${startY}, ${midX} ${endY}, ${endX} ${endY}`
  );
  svg.classList.add('visible');
}

window.addEventListener('resize', scheduleHeadingConnectorUpdate);


// ── Mode Management ───────────────────────────────────────────────────────────

function setMode(mode) {
  const prevMode = currentMode;
  currentMode = mode;
  const layout   = document.getElementById('md-layout');
  const tocWrap  = document.getElementById('md-toc-wrap');
  const editor   = document.getElementById('md-editor');

  if (!layout) return;

  // ── Capture scroll anchors BEFORE layout change (elements still visible) ──
  // View → Edit/Split: remember which heading is on screen in the preview
  const viewHeadingId = (mode !== 'view' && prevMode === 'view')
    ? getActiveHeadingId() : null;

  // Edit/Split → View: read editor position while editor is still displayed
  let editHeadingId = null;
  let editScrollRatio = null;
  if (mode === 'view' && (prevMode === 'edit' || prevMode === 'split')) {
    if (editor) {
      const lh = parseFloat(getComputedStyle(editor).lineHeight) || 22;
      const topLine = Math.floor(editor.scrollTop / lh);
      const lines = editor.value.split('\n');
      const nextId = makeIdCounter();
      // Scan forward so the dedup counter matches parseBlocks order.
      // Record every heading at or above topLine+1; last one found is nearest.
      for (let i = 0; i <= Math.min(topLine + 1, lines.length - 1); i++) {
        const atx = lines[i].match(/^(#{1,6})\s+(.*?)\s*(?:\s+#+)?\s*$/);
        if (atx) { editHeadingId = nextId(atx[2]); continue; }
        if (i + 1 < lines.length && lines[i].trim()) {
          const nxt = lines[i + 1].trim();
          if (/^=+$/.test(nxt) || (/^-+$/.test(nxt) && !/^[-*+]\s/.test(lines[i]))) {
            editHeadingId = nextId(lines[i].trim());
          }
        }
      }
      editScrollRatio = editor.scrollTop / Math.max(1, editor.scrollHeight - editor.clientHeight);
    }
  }

  // Update mode button states
  document.querySelectorAll('.mode-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.mode === mode);
    b.setAttribute('aria-pressed', String(b.dataset.mode === mode));
  });

  layout.dataset.mode = mode;

  if (mode === 'view') {
    // Apply captured editor position to the now-visible preview
    if (prevMode === 'edit' || prevMode === 'split') {
      requestAnimationFrame(() => {
        const content = document.getElementById('md-content');
        if (!content) return;
        if (editHeadingId) {
          const el = content.querySelector('#' + CSS.escape(editHeadingId));
          if (el) { el.scrollIntoView({ block: 'start', behavior: 'instant' }); return; }
        }
        content.scrollTop = editScrollRatio * (content.scrollHeight - content.clientHeight);
      });
    }
  }

  if (mode === 'edit' || mode === 'split') {
    // Seed editor with current rawContent on first use
    if (editor && !editor.dataset.seeded) {
      editor.value = rawContent;
      editor.dataset.seeded = '1';
      updateWordCount();
    }
    if (mode === 'split') {
      flushPreview();
      setupScrollSync();
    }
    editor && editor.focus();
    // Scroll editor to the section that was visible in the preview
    if (viewHeadingId) requestAnimationFrame(() => syncEditorToHeading(viewHeadingId));
  }

  // Registered after any scroll-position rAFs above, so it runs once they've
  // landed (rAF callbacks run in registration order within the same frame);
  // also handles hiding the connector when leaving split mode.
  scheduleHeadingConnectorUpdate();
}

// ── Format Bar HTML ───────────────────────────────────────────────────────────

function buildFmtBarHTML() {
  const btn = (fmt, label, title) =>
    `<button class="fmt-btn" data-fmt="${fmt}" title="${title}">${label}</button>`;
  const sep = '<span class="fmt-sep"></span>';

  return `
    <div class="fmt-group">
      ${btn('h1','H1','Heading 1')}${btn('h2','H2','Heading 2')}${btn('h3','H3','Heading 3')}
    </div>${sep}
    <div class="fmt-group">
      ${btn('bold',  '<b>B</b>',    'Bold (Ctrl+B)')}
      ${btn('italic','<i>I</i>',    'Italic (Ctrl+I)')}
      ${btn('strike','<s>S</s>',    'Strikethrough')}
    </div>${sep}
    <div class="fmt-group">
      ${btn('link',  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg> Link', 'Link (Ctrl+K)')}
      ${btn('image', '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg> Image', 'Image')}
    </div>${sep}
    <div class="fmt-group">
      ${btn('code',      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>', 'Inline code (Ctrl+E)')}
      ${btn('codeblock', '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="2" y="3" width="20" height="18" rx="2"/><line x1="2" y1="9" x2="22" y2="9"/><line x1="8" y1="15" x2="10" y2="15"/><line x1="14" y1="15" x2="16" y2="15"/></svg>', 'Code block')}
    </div>${sep}
    <div class="fmt-group">
      ${btn('mathinline', '<i>x</i>', 'Inline math ($x$)')}
      ${btn('mathblock',  '∑', 'Block math — for longer formulas ($$ on its own line before and after)')}
    </div>${sep}
    <div class="fmt-group">
      ${btn('ul',   '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="9" y1="6" x2="20" y2="6"/><line x1="9" y1="12" x2="20" y2="12"/><line x1="9" y1="18" x2="20" y2="18"/><circle cx="4" cy="6" r="1.5" fill="currentColor"/><circle cx="4" cy="12" r="1.5" fill="currentColor"/><circle cx="4" cy="18" r="1.5" fill="currentColor"/></svg>', 'Bullet list')}
      ${btn('ol',   '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="10" y1="6" x2="21" y2="6"/><line x1="10" y1="12" x2="21" y2="12"/><line x1="10" y1="18" x2="21" y2="18"/><path d="M4 6h1v4"/><path d="M4 10h2"/><path d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"/></svg>', 'Numbered list')}
      ${btn('task', '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="3" y="5" width="6" height="6" rx="1"/><polyline points="5 8 7 10 9 6"/><line x1="13" y1="8" x2="21" y2="8"/><rect x="3" y="13" width="6" height="6" rx="1"/><line x1="13" y1="16" x2="21" y2="16"/></svg>', 'Task list')}
    </div>${sep}
    <div class="fmt-group">
      ${btn('quote', '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M3 21c3 0 7-1 7-8V5c0-1.25-.756-2.017-2-2H4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2 1 0 1 0 1 1v1c0 1-1 2-2 2s-1 .008-1 1.031V20c0 1 0 1 1 1zm12 0c3 0 7-1 7-8V5c0-1.25-.757-2.017-2-2h-4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2h.75c0 2.25.25 4-2.75 4v3c0 1 0 1 1 1z"/></svg>', 'Blockquote')}
      ${btn('hr',    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="5" y1="12" x2="19" y2="12"/></svg>', 'Horizontal rule')}
      ${btn('table', '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/><line x1="12" y1="3" x2="12" y2="21"/></svg>', 'Insert table')}
    </div>
    <span class="fmt-spacer"></span>
    <span id="md-wc" class="wc-label"></span>
    <button id="btn-save" class="fmt-action" title="Save file (Ctrl+S)">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg> Save
    </button>
    <button id="btn-dl" class="fmt-action" title="Download as .md">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg> Download
    </button>`;
}

// ── Scroll Spy ───────────────────────────────────────────────────────────────

let _scrollSpy = null;

function setupScrollSpy() {
  const toc = document.getElementById('md-toc');
  if (!toc) return;
  const headings = [...document.querySelectorAll('#md-content h1,#md-content h2,#md-content h3,#md-content h4')];
  if (!headings.length) return;
  if (_scrollSpy) _scrollSpy.disconnect(); // re-run after live reload
  const obs = _scrollSpy = new IntersectionObserver(entries => {
    entries.forEach(e => {
      const link = toc.querySelector(`a[href="#${e.target.id}"]`);
      if (!link) return;
      if (e.isIntersecting) {
        toc.querySelectorAll('a.active').forEach(a => a.classList.remove('active'));
        link.classList.add('active');
        // auto-expand any collapsed ancestor sections
        let el = link.parentElement;
        while (el && el !== toc) {
          if (el.tagName === 'LI' && !el.classList.contains('toc-open')) {
            el.classList.add('toc-open');
            const btn = el.querySelector('.toc-toggle');
            if (btn) btn.setAttribute('aria-expanded', 'true');
          }
          el = el.parentElement;
        }
      }
    });
  }, { rootMargin: '-10% 0px -80% 0px' });
  headings.forEach(h => obs.observe(h));
}
