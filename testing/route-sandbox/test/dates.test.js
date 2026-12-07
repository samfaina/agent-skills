import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatDate, parseDate } from '../src/dates.js';

test('formatDate writes YYYY-MM-DD in UTC', () => {
  assert.equal(formatDate(new Date(Date.UTC(2026, 0, 31, 23, 59))), '2026-01-31');
});

test('parseDate reads YYYY-MM-DD as midnight UTC', () => {
  assert.equal(parseDate('2026-01-31').getTime(), Date.UTC(2026, 0, 31));
});
