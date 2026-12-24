'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  esc, slugify, highlight, parseEmojis, parseMath,
  parseInline, parseList, parseTable, parseBlocks,
  parseMarkdown, getDocTitle,
} = require('../parser.js');

// ── esc ──────────────────────────────────────────────────────────────────────

test('esc escapes HTML special characters', () => {
  assert.equal(esc('<b>&"\''), '&lt;b&gt;&amp;&quot;&#39;');
});

test('esc stringifies non-string input', () => {
  assert.equal(esc(42), '42');
});

// ── slugify ──────────────────────────────────────────────────────────────────

test('slugify lowercases and hyphenates', () => {
  assert.equal(slugify('Hello World'), 'hello-world');
});

test('slugify strips HTML tags and punctuation', () => {
  assert.equal(slugify('<em>Foo</em>, Bar!'), 'foo-bar');
});

// ── highlight ────────────────────────────────────────────────────────────────

test('highlight wraps keywords in spans', () => {
  // Uses Go rather than JS/TS/Java/PHP/Python: those languages' keyword list
  // includes "class", which collides with the literal `class="sh-str"` /
  // `class="sh-kw"` attribute text a *prior* pass (strings) already wrote
  // into the result — a separate, pre-existing self-rescan quirk of this
  // sequential-regex-pass highlighter that's out of scope to fix here.
  const out = highlight('const x = 1', 'go');
  assert.match(out, /<span class="sh-kw">const<\/span>/);
});

test('highlight wraps an escaped double-quoted string in a span', () => {
  // highlight() always receives already-escaped code (parseMarkdown calls
  // esc() first), so a literal `"` delimiter has already become the entity
  // &quot; by the time this function runs — it must recognize that form.
  const out = highlight('x = &quot;hi&quot;', 'go');
  assert.match(out, /<span class="sh-str">&quot;hi&quot;<\/span>/);
});

test('highlight resolves language aliases (ts -> typescript)', () => {
  const out = highlight('interface X {}', 'ts');
  assert.match(out, /<span class="sh-kw">interface<\/span>/);
});

test('highlight returns code unchanged for an unknown language', () => {
  const code = 'whatever this is';
  assert.equal(highlight(code, 'brainfuck'), code);
});

// ── parseEmojis ──────────────────────────────────────────────────────────────

test('parseEmojis replaces known shortcodes', () => {
  assert.equal(parseEmojis('nice :rocket: :fire:'), 'nice 🚀 🔥');
});

test('parseEmojis leaves unknown shortcodes untouched', () => {
  assert.equal(parseEmojis('what :not_an_emoji:'), 'what :not_an_emoji:');
});

// ── parseMath ────────────────────────────────────────────────────────────────

test('parseMath wraps block math ($$...$$) in a math-pending div', () => {
  const out = parseMath('$$a^2 + b^2 = c^2$$');
  assert.match(out, /^<div class="math-pending" data-tex="a\^2 \+ b\^2 = c\^2" data-display="true">/);
});

test('parseMath wraps inline math ($...$) in a math-pending span', () => {
  const out = parseMath('price is $x+1$ today');
  assert.match(out, /<span class="math-pending" data-tex="x\+1" data-display="false">/);
});

test('parseMath does not re-match its own placeholder fallback text', () => {
  // Regression test: an earlier two-pass implementation (block regex, then a
  // separate inline regex over the SAME already-substituted string) re-matched
  // the literal "$$...$$" fallback text embedded in the block placeholder,
  // producing a nested/duplicated <span class="math-pending"> inside the
  // <div class="math-pending">. A single combined-alternation pass fixes it.
  const out = parseMath('$$a^2 + b^2 = c^2$$');
  const pendingCount = (out.match(/class="math-pending"/g) || []).length;
  assert.equal(pendingCount, 1, `expected exactly one math-pending element, got: ${out}`);
});

test('parseMath treats an unmatched single "$" as plain text', () => {
  const out = parseMath('a price of $5 only');
  assert.equal(out, 'a price of $5 only');
});

// ── parseInline ──────────────────────────────────────────────────────────────

test('parseInline handles bold, italic, and bold+italic', () => {
  assert.equal(parseInline('**bold**'), '<strong>bold</strong>');
  assert.equal(parseInline('*italic*'), '<em>italic</em>');
  assert.equal(parseInline('***both***'), '<strong><em>both</em></strong>');
});

test('parseInline handles strikethrough, mark, and superscript', () => {
  assert.equal(parseInline('~~gone~~'), '<del>gone</del>');
  assert.equal(parseInline('==highlighted=='), '<mark>highlighted</mark>');
  assert.equal(parseInline('x^2^'), 'x<sup>2</sup>');
});

test('parseInline converts a markdown link', () => {
  assert.equal(
    parseInline('[Claude](https://claude.ai)'),
    '<a href="https://claude.ai" target="_blank" rel="noopener noreferrer">Claude</a>'
  );
});

test('parseInline auto-links bare URLs but not URLs already inside href', () => {
  const out = parseInline('see https://example.com for more');
  assert.equal(
    out,
    'see <a href="https://example.com" target="_blank" rel="noopener noreferrer">https://example.com</a> for more'
  );
});

test('parseInline converts an image to a figure with a download button', () => {
  const out = parseInline('![alt text](img.png)');
  assert.match(out, /<img src="img\.png" alt="alt text"/);
  assert.match(out, /class="img-download-btn"/);
});

// ── parseList ────────────────────────────────────────────────────────────────

test('parseList builds a simple unordered list', () => {
  const { html, next } = parseList(['- one', '- two'], 0);
  assert.equal(html, '<ul><li>one</li><li>two</li></ul>');
  assert.equal(next, 2);
});

test('parseList builds an ordered list', () => {
  const { html } = parseList(['1. first', '2. second'], 0);
  assert.equal(html, '<ol><li>first</li><li>second</li></ol>');
});

test('parseList renders a task-list checkbox item as checked/unchecked', () => {
  const { html } = parseList(['- [x] done', '- [ ] todo'], 0);
  assert.match(html, /<input type="checkbox" class="task-cb" disabled checked> done/);
  assert.match(html, /<input type="checkbox" class="task-cb" disabled> todo/);
});

test('parseList nests a sub-list under its parent item', () => {
  const { html } = parseList(['- parent', '  - child'], 0);
  assert.match(html, /<li>parent<ul><li>child<\/li><\/ul><\/li>/);
});

// ── parseTable ───────────────────────────────────────────────────────────────

test('parseTable builds a table with column alignment', () => {
  const html = parseTable(['| A | B |', '| :--- | ---: |', '| 1 | 2 |']);
  assert.match(html, /<th style="text-align:left">A<\/th>/);
  assert.match(html, /<th style="text-align:right">B<\/th>/);
  assert.match(html, /<td style="text-align:left">1<\/td>/);
});

// ── parseBlocks ──────────────────────────────────────────────────────────────

test('parseBlocks renders ATX headings with deduplicated ids', () => {
  const html = parseBlocks('# Title\n\n# Title');
  assert.match(html, /<h1 id="title">Title<\/h1>/);
  assert.match(html, /<h1 id="title-1">Title<\/h1>/);
});

test('parseBlocks renders a setext H1 and H2', () => {
  const html = parseBlocks('Big\n===\n\nSmall\n---');
  assert.match(html, /<h1 id="big">Big<\/h1>/);
  assert.match(html, /<h2 id="small">Small<\/h2>/);
});

test('parseBlocks renders a horizontal rule', () => {
  assert.equal(parseBlocks('---'), '<hr>');
});

test('parseBlocks renders a blockquote', () => {
  const html = parseBlocks('> quoted text');
  assert.match(html, /<blockquote><p>quoted text<\/p><\/blockquote>/);
});

test('parseBlocks stops a paragraph at a following heading', () => {
  const html = parseBlocks('para text\n# Heading');
  assert.match(html, /<p>para text<\/p>/);
  assert.match(html, /<h1 id="heading">Heading<\/h1>/);
});

// ── parseMarkdown (full pipeline) ────────────────────────────────────────────

test('parseMarkdown highlights a fenced code block by language', () => {
  const html = parseMarkdown('```js\nconst x = 1;\n```');
  assert.match(html, /<span class="cb-lang">js<\/span>/);
  assert.match(html, /<span class="sh-kw">const<\/span>/);
});

test('parseMarkdown escapes inline code content', () => {
  const html = parseMarkdown('Use `<script>` carefully');
  assert.match(html, /<code class="ic">&lt;script&gt;<\/code>/);
});

test('parseMarkdown emits a mermaid-pending placeholder for a mermaid fence', () => {
  const html = parseMarkdown('```mermaid\ngraph TD; A-->B;\n```');
  assert.match(html, /class="mermaid-pending" data-diagram="graph TD; A--&gt;B;"/);
});

test('parseMarkdown renders $$ on its own line as a standalone block, not nested in <p>', () => {
  // Regression: previously the placeholder was only ever built inside
  // parseInline/paragraph handling, producing an invalid <div> nested inside
  // a <p> — the browser would silently split the paragraph there, so text
  // right before the formula ended up in a separate block from it.
  const html = parseMarkdown('Formula:\n$$\nx = 1\n$$');
  assert.equal(
    html,
    '<p>Formula:</p>\n<div class="math-pending" data-tex="x = 1" data-display="true">$$x = 1$$</div>'
  );
});

test('parseMarkdown matches display math across a blank line inside the formula', () => {
  // Regression: paragraph-gathering stops at the first blank line, so a
  // multi-equation $$ block with a blank line for spacing used to get cut
  // into two halves, each missing its other "$$" and left as raw text.
  const html = parseMarkdown('$$\nx = 1\n\ny = 2\n$$');
  assert.match(html, /^<div class="math-pending" data-tex="x = 1\n\ny = 2" data-display="true">/);
});

test('parseMarkdown still treats $$formula$$ on a single line as inline-flowed math', () => {
  const html = parseMarkdown('Result: $$x=1$$ done.');
  assert.match(html, /^<p>Result: <div class="math-pending"[^>]*>\$\$x=1\$\$<\/div> done\.<\/p>$/);
});

test('parseMarkdown round-trips block math end to end', () => {
  const html = parseMarkdown('The formula: $$E = mc^2$$');
  assert.match(html, /<div class="math-pending" data-tex="E = mc\^2" data-display="true">/);
});

// ── getDocTitle ──────────────────────────────────────────────────────────────

test('getDocTitle uses the first H1 when present', () => {
  assert.equal(getDocTitle('# My Doc\n\nbody', 'fallback.md'), 'My Doc');
});

test('getDocTitle strips markdown emphasis markers from the H1', () => {
  assert.equal(getDocTitle('# **Bold** Title', 'fallback.md'), 'Bold Title');
});

test('getDocTitle falls back to the given filename when there is no H1', () => {
  assert.equal(getDocTitle('just a paragraph', 'notes.md'), 'notes.md');
});
