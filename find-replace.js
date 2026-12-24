/* global module */
// Editor find & replace. The matching / replacement core is DOM-free (tested
// from Node via test/find-replace.test.js); the bar UI below it only runs in
// the page. Loaded as a plain content script, so its top-level declarations
// share the isolated-world global scope with editor.js / content.js.
'use strict';

// ── Core ─────────────────────────────────────────────────────────────────────

// Returns a global RegExp for `query`, or throws on an invalid user regex.
function buildFindRegex(query, opts) {
  const o = opts || {};
  let source = o.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (o.wholeWord) source = `\\b(?:${source})\\b`;
  return new RegExp(source, 'g' + (o.caseSensitive ? '' : 'i'));
}

// All non-empty matches of `query` in `text`.
// → { matches: [{ start, end, match }], error: string|null }
function findAllMatches(text, query, opts) {
  if (!query) return { matches: [], error: null };
  let re;
  try { re = buildFindRegex(query, opts); }
  catch (e) { return { matches: [], error: 'Invalid regular expression' }; }
  const matches = [];
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m[0] === '') { re.lastIndex++; continue; } // skip zero-width matches (^, \b, …)
    matches.push({ start: m.index, end: m.index + m[0].length, match: m });
    if (matches.length >= 100000) break; // runaway guard for huge files
  }
  return { matches, error: null };
}

// Expands $&, $1…$99, $<name> and $$ in a regex-mode replacement template.
function expandReplacement(template, m) {
  return template.replace(/\$(\$|&|\d{1,2}|<([^>]+)>)/g, (tok, what, name) => {
    if (what === '$') return '$';
    if (what === '&') return m[0];
    if (name !== undefined) return (m.groups && m.groups[name]) || '';
    const n = +what;
    return n > 0 && n < m.length ? (m[n] || '') : tok;
  });
}

function replacementFor(m, replacement, opts) {
  return opts && opts.regex ? expandReplacement(replacement, m.match) : replacement;
}

// Replaces every match. → { text, count, error }
function replaceAllText(text, query, replacement, opts) {
  const { matches, error } = findAllMatches(text, query, opts);
  if (error || !matches.length) return { text, count: 0, error };
  let out = '';
  let last = 0;
  for (const m of matches) {
    out += text.slice(last, m.start) + replacementFor(m, replacement, opts);
    last = m.end;
  }
  return { text: out + text.slice(last), count: matches.length, error: null };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { buildFindRegex, findAllMatches, expandReplacement, replaceAllText };
}

// ── Bar UI (page only) ───────────────────────────────────────────────────────

const frState = { open: false, current: -1, matches: [], opts: { caseSensitive: false, regex: false, wholeWord: false } };

function buildFindBarHTML() {
  return `
    <div id="md-find-bar" hidden role="search" aria-label="Find and replace in editor">
      <div class="fr-row">
        <input type="text" id="fr-find" placeholder="Find" autocomplete="off" spellcheck="false" aria-label="Find">
        <button class="fr-opt" data-opt="caseSensitive" title="Match case" aria-pressed="false">Aa</button>
        <button class="fr-opt" data-opt="wholeWord" title="Whole word" aria-pressed="false"><u>ab</u></button>
        <button class="fr-opt" data-opt="regex" title="Regular expression" aria-pressed="false">.*</button>
        <span id="fr-count" class="fr-count" aria-live="polite"></span>
        <button id="fr-prev" title="Previous match (Shift+Enter)" aria-label="Previous match">↑</button>
        <button id="fr-next" title="Next match (Enter)" aria-label="Next match">↓</button>
        <button id="fr-close" title="Close (Esc)" aria-label="Close find and replace">✕</button>
      </div>
      <div class="fr-row">
        <input type="text" id="fr-replace" placeholder="Replace" autocomplete="off" spellcheck="false" aria-label="Replace with">
        <button id="fr-replace-one" title="Replace (Enter)">Replace</button>
        <button id="fr-replace-all" title="Replace all (Ctrl+Alt+Enter)">All</button>
      </div>
    </div>`;
}

function frEls() {
  return {
    bar: document.getElementById('md-find-bar'),
    find: document.getElementById('fr-find'),
    replace: document.getElementById('fr-replace'),
    count: document.getElementById('fr-count'),
    ta: document.getElementById('md-editor'),
  };
}

// Recomputes matches; keeps the current match nearest to `fromPos`.
function frRefresh(fromPos) {
  const { find, count, ta } = frEls();
  if (!frState.open || !find || !ta) return;
  const { matches, error } = findAllMatches(ta.value, find.value, frState.opts);
  frState.matches = matches;
  find.classList.toggle('fr-invalid', !!error || (!!find.value && !matches.length));
  if (error) { count.textContent = error; frState.current = -1; return; }
  if (!matches.length) { count.textContent = find.value ? 'No results' : ''; frState.current = -1; return; }
  const pos = fromPos === undefined ? ta.selectionStart : fromPos;
  const idx = matches.findIndex(m => m.start >= pos);
  frState.current = idx === -1 ? 0 : idx;
  frUpdateCount();
}

function frUpdateCount() {
  const { count } = frEls();
  if (count && frState.matches.length) count.textContent = `${frState.current + 1} of ${frState.matches.length}`;
}

// Selects the current match in the textarea and scrolls it into view,
// then hands focus back to `returnFocus` without scrolling the page.
function frReveal(returnFocus) {
  const { ta } = frEls();
  const m = frState.matches[frState.current];
  if (!ta || !m) return;
  ta.focus({ preventScroll: true });
  ta.setSelectionRange(m.start, m.end);
  // Focusing after setting the selection scrolls the caret into view.
  ta.blur();
  ta.focus();
  if (returnFocus) returnFocus.focus({ preventScroll: true });
  frUpdateCount();
}

function frStep(dir, returnFocus) {
  if (!frState.matches.length) return;
  const { ta } = frEls();
  const n = frState.matches.length;
  const cur = frState.matches[frState.current];
  // If the current match isn't selected yet (e.g. right after typing the
  // query), the first press reveals it instead of skipping past it.
  const selected = cur && ta && ta.selectionStart === cur.start && ta.selectionEnd === cur.end;
  if (selected || dir < 0) frState.current = (frState.current + dir + n) % n;
  frReveal(returnFocus);
}

// Replaces text through execCommand so the edit lands on the textarea's
// native undo stack (Ctrl+Z works). Falls back to direct assignment.
function frInsert(ta, start, end, text) {
  ta.focus({ preventScroll: true });
  ta.setSelectionRange(start, end);
  const ok = document.execCommand && document.execCommand('insertText', false, text);
  if (!ok) {
    ta.setRangeText(text, start, end, 'end');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

function frReplaceOne() {
  const { replace, ta } = frEls();
  const m = frState.matches[frState.current];
  if (!m || !ta) return;
  // Only replace when the match is what's actually selected; otherwise the
  // first press just reveals it (same as most editors).
  if (ta.selectionStart !== m.start || ta.selectionEnd !== m.end) { frReveal(replace); return; }
  const rep = replacementFor(m, replace.value, frState.opts);
  frInsert(ta, m.start, m.end, rep);
  frRefresh(m.start + rep.length);
  if (frState.matches.length) frReveal(replace);
  else replace.focus({ preventScroll: true });
}

function frReplaceAll() {
  const { find, replace, ta } = frEls();
  if (!ta) return;
  const res = replaceAllText(ta.value, find.value, replace.value, frState.opts);
  if (!res.count) return;
  frInsert(ta, 0, ta.value.length, res.text);
  frRefresh(0);
  replace.focus({ preventScroll: true });
  if (typeof showToast === 'function') showToast(`Replaced ${res.count} match${res.count === 1 ? '' : 'es'}`);
}

function openFindReplace(focusReplace) {
  const { bar, find, replace, ta } = frEls();
  if (!bar || !ta) return;
  bar.hidden = false;
  frState.open = true;
  const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd);
  if (sel && !sel.includes('\n')) find.value = sel;
  frRefresh(ta.selectionStart);
  const target = focusReplace ? replace : find;
  target.focus();
  target.select();
}

function closeFindReplace() {
  const { bar, ta } = frEls();
  if (!bar || bar.hidden) return;
  bar.hidden = true;
  frState.open = false;
  frState.matches = [];
  if (ta) ta.focus();
}

function setupFindReplace() {
  const { bar, find, replace } = frEls();
  if (!bar) return;
  let t;
  find.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => frRefresh(), 120); });
  find.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); frStep(e.shiftKey ? -1 : 1, find); }
    else if (e.key === 'Escape') { e.preventDefault(); closeFindReplace(); }
  });
  replace.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && e.altKey) { e.preventDefault(); frReplaceAll(); }
    else if (e.key === 'Enter') { e.preventDefault(); frReplaceOne(); }
    else if (e.key === 'Escape') { e.preventDefault(); closeFindReplace(); }
  });
  bar.querySelectorAll('.fr-opt').forEach(btn => btn.addEventListener('click', () => {
    const k = btn.dataset.opt;
    frState.opts[k] = !frState.opts[k];
    btn.setAttribute('aria-pressed', String(frState.opts[k]));
    btn.classList.toggle('active', frState.opts[k]);
    frRefresh();
    find.focus();
  }));
  document.getElementById('fr-next').addEventListener('click', () => frStep(1, find));
  document.getElementById('fr-prev').addEventListener('click', () => frStep(-1, find));
  document.getElementById('fr-close').addEventListener('click', closeFindReplace);
  document.getElementById('fr-replace-one').addEventListener('click', frReplaceOne);
  document.getElementById('fr-replace-all').addEventListener('click', frReplaceAll);
}
