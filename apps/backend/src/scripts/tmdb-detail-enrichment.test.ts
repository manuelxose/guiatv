import assert from 'node:assert/strict';
import test from 'node:test';
import { isDetailDue } from './tmdb-detail-enrichment';

const now = Date.parse('2026-12-03T12:00:00Z');
const cutoff = now - 30 * 864e5;

test('a row enriched within 30 days is not due, unless it is a series written before A5', () => {
  const recent = new Date(now - 2 * 864e5);

  assert.equal(isDetailDue({ lastEnrichedAt: recent }, cutoff), false);
  assert.equal(isDetailDue({ lastEnrichedAt: recent, preA5Series: true }, cutoff), true);
});

test('a row never enriched or older than 30 days is due', () => {
  assert.equal(isDetailDue({ lastEnrichedAt: null }, cutoff), true);
  assert.equal(isDetailDue({ lastEnrichedAt: new Date(now - 31 * 864e5) }, cutoff), true);
});
