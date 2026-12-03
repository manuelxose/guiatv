import assert from 'node:assert/strict';
import test from 'node:test';
import { buildProgrammeEditorial, curatedWithSource, watchOnlineFor } from './programmeEditorial';

test('watchOnline links each platform home once, and nothing for a channel without one', () => {
  assert.deepEqual(watchOnlineFor(['la_1', '24_horas', 'antena_3', 'gol']), [
    { platform: 'RTVE Play', url: 'https://www.rtve.es/play/' },
    { platform: 'Atresplayer', url: 'https://www.atresplayer.com/' },
  ]);
});

test('curated fields without a source are dropped', () => {
  assert.deepEqual(curatedWithSource({ presenters: ['Alguien'], summary: 'Texto' }), {});
  assert.deepEqual(curatedWithSource({ presenters: ['', ' '], format: '', summary: '', source: '' }), {});
});

test('curated fields with a source are kept, empty ones left out', () => {
  assert.deepEqual(curatedWithSource({ presenters: ['Ana Blanco', ''], format: '', summary: 'Informativo', source: 'https://www.rtve.es/' }), {
    presenters: ['Ana Blanco'], summary: 'Informativo', source: 'https://www.rtve.es/',
  });
});

test('the editorial record lists channels by airings and the slot of the main one', () => {
  const daily = Array.from({ length: 21 }, (_, i) => ({ start: new Date(Date.UTC(2026, 10, 2 + i, 20)).toISOString(), durationMinutes: 40, channelId: 'la_1', channelName: 'La 1' }));
  const e = buildProgrammeEditorial([...daily, { start: '2026-11-05T01:00:00.000Z', durationMinutes: 40, channelId: '24_horas', channelName: '24 Horas' }]);
  assert.deepEqual(e.channels.map((c) => [c.id, c.airings]), [['la_1', 21], ['24_horas', 1]]);
  assert.equal(e.typicalSlot?.label, 'todos los días, 21:00–21:40');
  assert.deepEqual(e.watchOnline.map((w) => w.platform), ['RTVE Play']);
});
