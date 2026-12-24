'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { findAllMatches, expandReplacement, replaceAllText } = require('../find-replace.js');

const spans = r => r.matches.map(m => [m.start, m.end]);

test('literal search is case-insensitive by default and escapes regex chars', () => {
  assert.deepEqual(spans(findAllMatches('a.b A.B axb', 'a.b')), [[0, 3], [4, 7]]);
});

test('match case option', () => {
  assert.deepEqual(spans(findAllMatches('Foo foo', 'foo', { caseSensitive: true })), [[4, 7]]);
});

test('whole word option', () => {
  assert.deepEqual(spans(findAllMatches('cat catalog cat', 'cat', { wholeWord: true })), [[0, 3], [12, 15]]);
});

test('regex mode, and invalid regexes report an error instead of throwing', () => {
  assert.deepEqual(spans(findAllMatches('a1 b22', '\\d+', { regex: true })), [[1, 2], [4, 6]]);
  assert.deepEqual(findAllMatches('x', '(', { regex: true }), { matches: [], error: 'Invalid regular expression' });
});

test('zero-width regex matches are skipped (no infinite loop)', () => {
  assert.deepEqual(findAllMatches('ab\ncd', '^', { regex: true }).matches, []);
});

test('empty query finds nothing', () => {
  assert.deepEqual(findAllMatches('abc', ''), { matches: [], error: null });
});

test('replacement templates expand $&, $n, $<name> and $$', () => {
  const m = /(?<k>\w+)=(\w+)/.exec('key=val');
  assert.equal(expandReplacement('$2:$1 [$&] $<k> $$ $9', m), 'val:key [key=val] key $ $9');
});

test('replaceAll in literal mode inserts the replacement verbatim', () => {
  assert.deepEqual(replaceAllText('a-a-a', 'a', '$1', {}), { text: '$1-$1-$1', count: 3, error: null });
});

test('replaceAll in regex mode uses capture groups', () => {
  assert.equal(replaceAllText('2024-01-31', '(\\d+)-(\\d+)-(\\d+)', '$3/$2/$1', { regex: true }).text, '31/01/2024');
});

test('replaceAll with no matches returns the text unchanged', () => {
  assert.deepEqual(replaceAllText('abc', 'z', 'y'), { text: 'abc', count: 0, error: null });
});
