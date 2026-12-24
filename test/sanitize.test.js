'use strict';

// Security regression tests: Markdown files are untrusted input, so nothing
// in them may produce script-capable HTML. See parser.js's sanitizeHtml().

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseMarkdown, sanitizeHtml, isSafeUrl } = require('../parser.js');

// True when any *real* tag in the output could execute something. Escaped
// payloads (`&lt;script&gt;…`) are inert visible text and are ignored.
function looksExecutable(html) {
  const tags = html.match(/<[a-z][^>]*>/gi) || [];
  return tags.some(t =>
    /^<(script|iframe|object|embed|style|form|meta|base|animate|set)\b/i.test(t) ||
    /\son[a-z]+\s*=|javascript:|vbscript:|(href|src)="data:(?!image\/)/i.test(t));
}

const ATTACKS = {
  'event handler on raw img': 'hello <img src=x onerror=alert(1)>',
  'raw script tag': '<script>alert(1)</script>',
  'script with attrs': '<script src="https://evil.example/x.js"></script>',
  'iframe': '<iframe src="https://evil.example"></iframe>',
  'svg onload': '<svg onload=alert(1)></svg>',
  'javascript: markdown link': '[x](javascript:alert(1))',
  'javascript: raw anchor': '<a href="javascript:alert(1)">x</a>',
  'entity-encoded scheme': '<a href="&#106;avascript:alert(1)">x</a>',
  'hex-entity scheme': '<a href="&#x6A;avascript&colon;alert(1)">x</a>',
  'tab inside scheme': '<a href="java\tscript:alert(1)">x</a>',
  'uppercase scheme': '[x](JAVASCRIPT:alert(1))',
  'data: html link': '[x](data:text/html,<script>alert(1)</script>)',
  'javascript: image': '![a](javascript:alert(1))',
  'quoted > inside attr': '<img alt="a>b" src=x onerror="alert(1)">',
  'unquoted attr breakout': '<a href=x onmouseover=alert(1)>x</a>',
  'style tag': '<style>body{display:none}</style>',
  'object/embed': '<object data="x.swf"></object><embed src="x.swf">',
  'form/button formaction': '<form action="javascript:alert(1)"><button formaction="javascript:alert(1)">x</button></form>',
  'meta refresh': '<meta http-equiv="refresh" content="0;url=javascript:alert(1)">',
  'base href': '<base href="javascript:alert(1)//">',
  'html comment hiding': '<!-- <img src=x onerror=alert(1)> -->ok',
  'details ontoggle': '<details open ontoggle=alert(1)><summary>s</summary></details>',
  'svg animate href': '<svg><a><animate attributeName="href" values="javascript:alert(1)"/><text>x</text></a></svg>',
};

for (const [name, md] of Object.entries(ATTACKS)) {
  test(`sanitizer neutralizes: ${name}`, () => {
    const html = parseMarkdown(md);
    assert.equal(looksExecutable(html), false, html);
  });
}

test('image download button never carries a javascript: data-src', () => {
  const html = parseMarkdown('![a](javascript:alert(1))');
  assert.doesNotMatch(html, /data-src="javascript/i);
});

test('non-checkbox raw inputs are escaped to text', () => {
  assert.match(sanitizeHtml('<input type="text">'), /^&lt;input/);
});

test('target=_blank always gets rel=noopener', () => {
  assert.equal(sanitizeHtml('<a href="https://x.test" target="_blank">x</a>'),
    '<a href="https://x.test" target="_blank" rel="noopener noreferrer">x</a>');
});

test('stray < in text is escaped, not parsed as a tag', () => {
  assert.equal(parseMarkdown('a <b'), '<p>a &lt;b</p>');
});

// ── Things that must keep working ────────────────────────────────────────────

test('safe inline HTML is preserved', () => {
  const html = parseMarkdown('<details><summary>More</summary>\n\nPress <kbd>Ctrl</kbd> H<sub>2</sub>O\n\n</details>');
  assert.match(html, /<details>/);
  assert.match(html, /<summary>More<\/summary>/);
  assert.match(html, /<kbd>Ctrl<\/kbd>/);
  assert.match(html, /<sub>2<\/sub>/);
});

test('centered README header with image survives', () => {
  const html = sanitizeHtml('<p align="center"><img src="logo.png" width="120" alt="Logo"></p>');
  assert.equal(html, '<p align="center"><img src="logo.png" width="120" alt="Logo"></p>');
});

test('http, mailto, relative, anchor and file links survive', () => {
  for (const href of ['https://example.com/a?b=1', 'mailto:a@b.test', './other.md', '#section', 'file:///C:/notes/a.md']) {
    assert.match(parseMarkdown(`[x](${href})`), /<a href="/, href);
  }
});

test('data:image URLs are allowed for images only', () => {
  assert.equal(isSafeUrl('data:image/png;base64,AAAA', true), true);
  assert.equal(isSafeUrl('data:image/png;base64,AAAA', false), false);
  assert.equal(isSafeUrl('data:text/html,x', true), false);
});

test('links with parentheses in the URL are kept whole', () => {
  const html = parseMarkdown('[Foo](https://en.wikipedia.org/wiki/Foo_(bar))');
  assert.match(html, /href="https:\/\/en\.wikipedia\.org\/wiki\/Foo_\(bar\)"/);
  assert.doesNotMatch(html, /<\/a>\)/);
});

test('ampersands in URLs are attribute-escaped once', () => {
  assert.match(parseMarkdown('[x](https://a.test/?a=1&b=2)'), /href="https:\/\/a\.test\/\?a=1&amp;b=2"/);
});

test('parser markup survives sanitizing: code, mermaid, math, tasks, tables', () => {
  const md = [
    '```js', 'if (a < b) alert("x");', '```', '',
    '```mermaid', 'graph TD; A-->B', '```', '',
    'Inline $x^2 < y$ math.', '',
    '- [x] done', '- [ ] todo', '',
    '| a | b |', '|:-:|--:|', '| 1 | 2 |', '',
    '![logo](logo.png)',
  ].join('\n');
  const html = parseMarkdown(md);
  assert.match(html, /<button class="cb-copy">Copy<\/button>/);
  assert.match(html, /a &lt; b/);
  assert.match(html, /class="mermaid-pending" data-diagram="graph TD; A--&gt;B"/);
  assert.match(html, /class="math-pending" data-tex="x\^2 &lt; y" data-display="false"/);
  assert.match(html, /<input type="checkbox" class="task-cb" disabled checked>/);
  assert.match(html, /<th style="text-align:center">/);
  assert.match(html, /<td style="text-align:right">/);
  assert.match(html, /<svg width="16" height="16" viewBox="0 0 24 24">/);
});

test('JS string literals highlight cleanly (no keyword match inside span markup)', () => {
  const html = parseMarkdown('```js\nif (a < b) alert("x");\n```');
  assert.match(html, /<span class="sh-str">&quot;x&quot;<\/span>/);
  assert.doesNotMatch(html, /sh-kw">class</);
});

test('angle-bracket autolinks render as links without the brackets', () => {
  assert.equal(parseMarkdown('See <https://example.com/a_b_c>.'),
    '<p>See <a href="https://example.com/a_b_c" target="_blank" rel="noopener noreferrer">https://example.com/a_b_c</a>.</p>');
});
