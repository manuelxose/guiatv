import assert from 'node:assert/strict';
import test from 'node:test';
import { csvRow, sample } from './brand-indexability';

test('CSV cells are quoted and inner quotes doubled', () => {
  assert.equal(csvRow(['a', 'say "hi", ok', 3, undefined]), '"a","say ""hi"", ok","3",""');
});

test('the sample takes n distinct items, or all of them when there are fewer', () => {
  const picked = sample([1, 2, 3, 4, 5, 6], 3);
  assert.equal(new Set(picked).size, 3);
  assert.ok(picked.every((n) => n >= 1 && n <= 6));
  assert.deepEqual(sample([1, 2], 5).sort(), [1, 2]);
});
