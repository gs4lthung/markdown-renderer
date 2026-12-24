'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { normalizeSettings, SETTINGS_DEFAULTS, CONTENT_WIDTHS } = require('../settings.js');
const { wordStats } = require('../parser.js');

test('missing settings fall back to defaults', () => {
  assert.deepEqual(normalizeSettings(undefined), { ...SETTINGS_DEFAULTS });
  assert.deepEqual(normalizeSettings({}), { ...SETTINGS_DEFAULTS });
});

test('invalid values are replaced, valid ones kept', () => {
  const s = normalizeSettings({ theme: 'neon', fontSize: 'big', contentWidth: 'huge', mermaid: 0, math: false, liveReload: 'yes' });
  assert.equal(s.theme, 'auto');
  assert.equal(s.fontSize, 16);
  assert.equal(s.contentWidth, 'normal');
  assert.equal(s.mermaid, true);   // only an explicit false turns a feature off
  assert.equal(s.math, false);
  assert.equal(s.liveReload, true);
});

test('font size is rounded and clamped', () => {
  assert.equal(normalizeSettings({ fontSize: 5 }).fontSize, 13);
  assert.equal(normalizeSettings({ fontSize: 99 }).fontSize, 22);
  assert.equal(normalizeSettings({ fontSize: '17.6' }).fontSize, 18);
});

test('content width keys map to CSS widths; prototype keys are rejected', () => {
  assert.equal(CONTENT_WIDTHS[normalizeSettings({ contentWidth: 'wide' }).contentWidth], '1200px');
  assert.equal(normalizeSettings({ contentWidth: 'toString' }).contentWidth, 'normal');
});

test('wordStats counts prose only', () => {
  const src = '---\ntitle: a b c\n---\n# Hello world\n\nSome **bold** text, a [link](https://x.y/z) and `code`.\n\n```js\nnot counted at all\n```\nViệt Nam 2024.';
  assert.deepEqual(wordStats(src), { words: 11, minutes: 1 });
});

test('wordStats reading time rounds at 230 wpm, empty doc is 0', () => {
  assert.deepEqual(wordStats(''), { words: 0, minutes: 0 });
  assert.equal(wordStats('word '.repeat(700)).minutes, 3);
});
