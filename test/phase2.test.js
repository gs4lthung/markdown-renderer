'use strict';

// Phase 2 Markdown coverage: front matter, footnotes, GitHub alerts,
// definition lists.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseMarkdown, getDocTitle, extractFrontMatter } = require('../parser.js');

// ── Front matter ─────────────────────────────────────────────────────────────

const FM_DOC = '---\ntitle: "My Notes"\ntags: [a, b]\nauthors:\n  - Ann\n  - Bo\n---\n\nBody';

test('front matter renders as a collapsible table, not an hr + heading', () => {
  const html = parseMarkdown(FM_DOC);
  assert.match(html, /^<details class="md-frontmatter"><summary>Front matter<\/summary>/);
  assert.match(html, /<th>title<\/th><td>My Notes<\/td>/);
  assert.match(html, /<th>tags<\/th><td>a, b<\/td>/);
  assert.match(html, /<th>authors<\/th><td>Ann, Bo<\/td>/);
  assert.doesNotMatch(html, /<hr>|<h2/);
  assert.match(html, /<p>Body<\/p>/);
});

test('a document that merely opens with --- is not treated as front matter', () => {
  const html = parseMarkdown('---\n\nJust text\n\n---\n');
  assert.doesNotMatch(html, /md-frontmatter/);
  assert.match(html, /<p>Just text<\/p>/);
});

test('front matter values are escaped', () => {
  const html = parseMarkdown('---\ntitle: <img src=x onerror=alert(1)>\n---\n');
  assert.match(html, /<td>&lt;img src=x onerror=alert\(1\)&gt;<\/td>/);
});

test('getDocTitle prefers the H1, then front matter title, then fallback', () => {
  assert.equal(getDocTitle('---\ntitle: FM\n---\n# Heading\n', 'f.md'), 'Heading');
  assert.equal(getDocTitle(FM_DOC, 'f.md'), 'My Notes');
  assert.equal(getDocTitle('---\nauthor: x\n---\nbody', 'f.md'), 'f.md');
});

test('extractFrontMatter ignores comment lines and keeps the rest of the doc', () => {
  const { fields, rest } = extractFrontMatter('---\n# comment\nk: v\n---\nrest');
  assert.deepEqual(fields.map(f => f.key), ['k']);
  assert.equal(rest, 'rest');
});

// ── Footnotes ────────────────────────────────────────────────────────────────

test('footnotes are numbered by first reference and listed at the end', () => {
  const html = parseMarkdown('A[^b] B[^a]\n\n[^a]: Note A\n[^b]: Note B\n');
  assert.match(html, /A<sup class="fn-ref"><a href="#fn-b" id="fnref-b">1<\/a><\/sup>/);
  assert.match(html, /B<sup class="fn-ref"><a href="#fn-a" id="fnref-a">2<\/a><\/sup>/);
  assert.match(html, /<div class="footnotes"><hr><ol><li id="fn-b">Note B .*<\/li><li id="fn-a">Note A /);
});

test('repeated references get unique ids and one back-link each', () => {
  const html = parseMarkdown('x[^n] y[^n]\n\n[^n]: Note\n');
  assert.match(html, /id="fnref-n">1</);
  assert.match(html, /id="fnref-n-2">1</);
  assert.match(html, /href="#fnref-n" class="fn-back"/);
  assert.match(html, /href="#fnref-n-2" class="fn-back"/);
});

test('indented continuation lines belong to the footnote', () => {
  const html = parseMarkdown('x[^l]\n\n[^l]: First\n    second **bold**\n');
  assert.match(html, /<li id="fn-l">First second <strong>bold<\/strong> /);
});

test('undefined references stay literal; unreferenced definitions are omitted', () => {
  const html = parseMarkdown('x[^missing]\n\n[^unused]: never used\n');
  assert.match(html, /x\[\^missing\]/);
  assert.doesNotMatch(html, /footnotes|never used/);
});

test('footnote syntax inside code is left alone', () => {
  const html = parseMarkdown('```\n[^a]: not a note\n```\n\n`[^a]`\n');
  assert.match(html, /\[\^a\]: not a note/);
  assert.doesNotMatch(html, /footnotes/);
});

test('a footnote in a heading does not leak into its id', () => {
  assert.match(parseMarkdown('## Intro[^n]\n\n[^n]: x\n'), /<h2 id="intro">/);
});

// ── GitHub alerts ────────────────────────────────────────────────────────────

for (const kind of ['note', 'tip', 'important', 'warning', 'caution']) {
  test(`> [!${kind.toUpperCase()}] renders a ${kind} alert`, () => {
    const html = parseMarkdown(`> [!${kind.toUpperCase()}]\n> Body **text**`);
    assert.match(html, new RegExp(`^<div class="md-alert md-alert-${kind}"><p class="md-alert-title"><svg class="md-alert-icon"`));
    assert.match(html, new RegExp(`</svg>${kind[0].toUpperCase()}${kind.slice(1)}</p><p>Body <strong>text</strong></p></div>$`));
  });
}

test('alert marker is case-insensitive and allows text on the same line', () => {
  assert.match(parseMarkdown('> [!tip] Inline body'), /md-alert-tip.*<p>Inline body<\/p>/);
});

test('unknown alert types and plain quotes stay blockquotes', () => {
  assert.match(parseMarkdown('> [!FOO]\n> x'), /^<blockquote>/);
  assert.match(parseMarkdown('> quote'), /^<blockquote><p>quote<\/p><\/blockquote>$/);
});

// ── Definition lists ─────────────────────────────────────────────────────────

test('definition lists with multiple terms and definitions', () => {
  const html = parseMarkdown('Apple\n: A fruit\n: A company\n\nCarrot\n: A *vegetable*\n');
  assert.equal(html, '<dl><dt>Apple</dt><dd>A fruit</dd><dd>A company</dd><dt>Carrot</dt><dd>A <em>vegetable</em></dd></dl>');
});

test('a paragraph directly above a term stays a paragraph', () => {
  const html = parseMarkdown('Intro line\nTerm\n: Def\n');
  assert.equal(html, '<p>Intro line</p>\n<dl><dt>Term</dt><dd>Def</dd></dl>');
});

test('a colon in ordinary prose does not create a definition list', () => {
  assert.equal(parseMarkdown('Note: this is prose\nmore prose'), '<p>Note: this is prose more prose</p>');
});

// ── Heading ids ──────────────────────────────────────────────────────────────

test('headings with inline code slug from the code text (GitHub-compatible)', () => {
  assert.match(parseMarkdown('## Use `npm test` now'), /<h2 id="use-npm-test-now">/);
});

// ── Task toggling (Phase 3) ──────────────────────────────────────────────────

const { toggleTaskInSource } = require('../parser.js');

test('toggleTaskInSource flips the n-th task in rendered order', () => {
  const src = '- [ ] one\n- [x] two\n1. [ ] three\n';
  assert.equal(toggleTaskInSource(src, 0), '- [x] one\n- [x] two\n1. [ ] three\n');
  assert.equal(toggleTaskInSource(src, 1), '- [ ] one\n- [ ] two\n1. [ ] three\n');
  assert.equal(toggleTaskInSource(src, 2), '- [ ] one\n- [x] two\n1. [x] three\n');
  assert.equal(toggleTaskInSource(src, 3), null);
});

test('toggleTaskInSource skips fenced code and front matter, handles quotes', () => {
  const src = '---\ntitle: x\n- [ ] fm\n---\n```\n- [ ] code\n```\n> - [X] quoted\n';
  assert.equal(toggleTaskInSource(src, 0), '---\ntitle: x\n- [ ] fm\n---\n```\n- [ ] code\n```\n> - [ ] quoted\n');
  assert.equal(toggleTaskInSource(src, 1), null);
});

test('task count from toggleTaskInSource matches rendered checkboxes', () => {
  const src = '- [ ] a\n  - [x] nested\n\n> - [ ] q\n\n~~~\n- [ ] no\n~~~\n\n* [x] b\n';
  const rendered = (parseMarkdown(src).match(/class="task-cb"/g) || []).length;
  let n = 0;
  while (toggleTaskInSource(src, n) !== null) n++;
  assert.equal(n, rendered);
  assert.equal(rendered, 4);
});
