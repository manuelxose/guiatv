import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aggregateByTemplate, template } from './seo-weekly.mjs';

const row = (page, clicks, impressions, position) => ({ keys: [`https://guiaprogramaciontv.com${page}`], clicks, impressions, position });

test('template groups paths like gsc-loss.js', () => {
  assert.equal(template('https://guiaprogramaciontv.com/'), 'home');
  assert.equal(template('https://guiaprogramaciontv.com/programas/aida'), 'programas');
  assert.equal(template('https://guiaprogramaciontv.com/contenido/program:x'), 'contenido/program');
  assert.equal(template('https://guiaprogramaciontv.com/deportes/futbol/hoy'), 'deportes/futbol');
});

test('aggregateByTemplate counts distinct pages and weights position by impressions', () => {
  const result = aggregateByTemplate([
    row('/programas/a', 2, 100, 10),
    row('/programas/a', 0, 100, 30),
    row('/programas/b', 1, 200, 50),
    row('/canales/la-1', 0, 0, 5),
  ]);

  assert.deepEqual(result.programas, { pages: 2, clicks: 3, impressions: 400, position: 35 });
  assert.deepEqual(result.canales, { pages: 1, clicks: 0, impressions: 0, position: null });
});
