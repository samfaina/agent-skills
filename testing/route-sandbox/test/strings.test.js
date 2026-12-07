import { test } from 'node:test';
import assert from 'node:assert/strict';
import { capitalize, wordCount } from '../src/strings.js';

test('capitalize upper-cases the first character', () => {
  assert.equal(capitalize('hello world'), 'Hello world');
});

test('capitalize leaves an empty string empty', () => {
  assert.equal(capitalize(''), '');
});

test('wordCount counts runs of non-whitespace', () => {
  assert.equal(wordCount('  one  two\nthree '), 3);
  assert.equal(wordCount(''), 0);
});
