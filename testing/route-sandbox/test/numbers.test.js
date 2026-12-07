import { test } from 'node:test';
import assert from 'node:assert/strict';
import { average } from '../src/numbers.js';

test('average returns the mean', () => {
  assert.equal(average([1, 2, 3]), 2);
});

test('average of nothing throws a RangeError', () => {
  assert.throws(() => average([]), RangeError);
});
