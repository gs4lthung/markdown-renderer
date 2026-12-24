/* global chrome */
// Mermaid diagrams and KaTeX math both need a library that runs in the page's
// MAIN world — an isolated content script can never see globals a
// <script src> tag defines (window.mermaid / window.katex). bridge.js is that
// main-world relay; this file loads it once and talks to it over a small
// CustomEvent protocol, for both diagram rendering and math rendering.
//
// Depends on parser.js having already loaded (uses nothing from it directly,
// but renderMathBlocks/renderMermaidBlocks are called by editor.js/content.js
// against the `.math-pending` / `.mermaid-pending` placeholders parser.js
// emits) — see manifest.json's content_scripts order.
'use strict';

// ── Shared bridge loader ─────────────────────────────────────────────────────

let _bridgeReady = null; // singleton Promise — bridge.js loaded once, shared with KaTeX

// Loads bridge.js as a <script src> tag — no inline/eval, no scripting permission.
// Both Mermaid and KaTeX relay their rendering through this same main-world script.
function ensureBridge() {
  if (_bridgeReady) return _bridgeReady;
  _bridgeReady = new Promise((resolve, reject) => {
    const bridge = document.createElement('script');
    bridge.charset = 'utf-8';
    bridge.src = chrome.runtime.getURL('bridge.js');
    bridge.onload  = resolve;
    bridge.onerror = () => { _bridgeReady = null; reject(new Error('Failed to load bridge.js')); };
    document.head.appendChild(bridge);
  });
  return _bridgeReady;
}

// ── Mermaid ───────────────────────────────────────────────────────────────────
// Mermaid is loaded lazily as a <script> tag (main world) so no eval or
// scripting permission is needed. A tiny CustomEvent bridge lets isolated-world
// content.js send diagram code to main world and receive rendered SVG back.

let _mermaidReady     = null; // singleton Promise — only load once per page
let _resListenerAdded = false;
let _diagramSeq       = 0;
const _pending        = new Map(); // id → {resolve, reject}

function _mermaidTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'default';
}

function ensureMermaid() {
  if (_mermaidReady) return _mermaidReady;

  // Listen for render results dispatched by the bridge (registered once).
  if (!_resListenerAdded) {
    _resListenerAdded = true;
    document.addEventListener('_mv_res', function (e) {
      const { id, svg, error } = e.detail;
      const p = _pending.get(id);
      if (!p) return;
      _pending.delete(id);
      if (error) p.reject(new Error(error));
      else p.resolve(svg);
    });
  }

  _mermaidReady = Promise.all([
    ensureBridge(),
    new Promise((resolve, reject) => {
      const s = document.createElement('script');
      // The page is a plain-text file, often decoded as windows-1252; without
      // an explicit charset the injected script inherits that encoding and
      // mermaid.min.js's UTF-8 bytes turn into a syntax error.
      s.charset = 'utf-8';
      s.src = chrome.runtime.getURL('mermaid.min.js');
      s.onload  = resolve;
      s.onerror = () => reject(new Error('Failed to load mermaid.min.js'));
      document.head.appendChild(s);
    }),
  ]).then(() => {}).catch(e => { _mermaidReady = null; throw e; });
  return _mermaidReady;
}

async function _renderOneDiagram(block) {
  const code = block.dataset.diagram;
  try {
    await ensureMermaid();
    const id = `md-diagram-${++_diagramSeq}`;
    const svg = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        _pending.delete(id);
        reject(new Error('Render timeout'));
      }, 15000);
      _pending.set(id, {
        resolve: v => { clearTimeout(timer); resolve(v); },
        reject:  e => { clearTimeout(timer); reject(e); },
      });
      document.dispatchEvent(new CustomEvent('_mv_req', {
        detail: { id, code, theme: _mermaidTheme() },
      }));
    });
    block.className       = 'mermaid-wrap';
    block.innerHTML       = svg;
    block.dataset.diagram = code; // keep for theme re-render
  } catch (e) {
    block.className   = 'mermaid-error';
    block.textContent = 'Diagram error: ' + e.message;
  }
}

function renderMermaidBlocks(container) {
  const blocks = [...container.querySelectorAll('.mermaid-pending')];
  if (!blocks.length) return;
  // Single observer for all blocks — fires as each enters the viewport.
  // 300px rootMargin gives enough lead time to finish rendering before scroll.
  const obs = new IntersectionObserver((entries, observer) => {
    entries.forEach(entry => {
      if (!entry.isIntersecting) return;
      observer.unobserve(entry.target);
      _renderOneDiagram(entry.target);
    });
  }, { rootMargin: '300px' });
  blocks.forEach(b => obs.observe(b));
}

// Re-render already-rendered diagrams when the user toggles dark/light mode.
async function refreshMermaidTheme() {
  const rendered = [...document.querySelectorAll('.mermaid-wrap[data-diagram]')];
  if (!rendered.length) return;
  // Tell the bridge to re-initialize mermaid with the new theme on next render.
  document.dispatchEvent(new CustomEvent('_mv_reset_theme'));
  for (const block of rendered) await _renderOneDiagram(block);
}

// ── Math (KaTeX) ─────────────────────────────────────────────────────────────
// KaTeX (like Mermaid) is loaded as a <script src> tag, which runs in the page's
// main world — an isolated content script can never see the `katex` global it
// defines. So actual rendering happens in bridge.js (main world) and results
// come back over the same CustomEvent bridge Mermaid uses. parser.js's
// parseMath() only builds the `.math-pending` placeholders this fills in.

let _katexReady = null;

function ensureKatex() {
  if (_katexReady) return _katexReady;
  _katexReady = Promise.all([
    ensureBridge(),
    new Promise(resolve => {
      const cssLink = document.createElement('link');
      cssLink.rel = 'stylesheet';
      cssLink.href = chrome.runtime.getURL('katex/katex.min.css');
      cssLink.onload = resolve;
      cssLink.onerror = resolve; // non-fatal — math still renders without styling
      document.head.appendChild(cssLink);
    }),
    new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.charset = 'utf-8';
      script.src = chrome.runtime.getURL('katex/katex.min.js');
      script.onload = resolve;
      script.onerror = () => reject(new Error('Failed to load katex.min.js'));
      document.head.appendChild(script);
    }),
  ]).then(() => {}).catch(e => { _katexReady = null; throw e; });
  return _katexReady;
}

let _mathResListenerAdded = false;
let _mathSeq = 0;
const _mathPending = new Map();

function requestMathRender(tex, displayMode) {
  if (!_mathResListenerAdded) {
    _mathResListenerAdded = true;
    document.addEventListener('_mv_math_res', function (e) {
      const { id, html, error } = e.detail;
      const p = _mathPending.get(id);
      if (!p) return;
      _mathPending.delete(id);
      if (error) p.reject(new Error(error));
      else p.resolve(html);
    });
  }
  const id = `md-math-${++_mathSeq}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      _mathPending.delete(id);
      reject(new Error('Math render timeout'));
    }, 5000);
    _mathPending.set(id, {
      resolve: v => { clearTimeout(timer); resolve(v); },
      reject:  e => { clearTimeout(timer); reject(e); },
    });
    document.dispatchEvent(new CustomEvent('_mv_math_req', { detail: { id, tex, displayMode } }));
  });
}

async function _renderOneMath(el) {
  const tex = el.dataset.tex;
  const displayMode = el.dataset.display === 'true';
  try {
    await ensureKatex();
    const html = await requestMathRender(tex, displayMode);
    el.className = displayMode ? 'math-block' : 'math-inline';
    el.innerHTML = html;
  } catch (e) {
    el.className = 'math-error';
    el.textContent = 'Math error: ' + e.message;
  }
}

function renderMathBlocks(container) {
  container.querySelectorAll('.math-pending').forEach(el => { _renderOneMath(el); });
}
