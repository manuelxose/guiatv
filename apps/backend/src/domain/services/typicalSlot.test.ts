import assert from 'node:assert/strict';
import test from 'node:test';
import { computeTypicalSlot, type SlotAiring } from './typicalSlot';

// Madrid is UTC+1 in November–December 2026: 21:00 local = 20:00Z.
const at = (date: string, utc: string, durationMinutes: number, channelId = 'la_1'): SlotAiring => ({ start: `${date}T${utc}:00.000Z`, durationMinutes, channelId });
// 2 Nov 2026 is a Monday.
const days = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => new Date(Date.UTC(2026, 10, from + i)).toISOString().slice(0, 10));
const weekday = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();

test('a programme that airs every day at the same time', () => {
  const slot = computeTypicalSlot(days(2, 29).map((d) => at(d, '20:00', 40)));
  assert.equal(slot?.label, 'todos los días, 21:00–21:40');
});

test('a programme that airs Monday to Friday, with a few minutes of drift', () => {
  const airings = days(2, 29).filter((d) => weekday(d) >= 1 && weekday(d) <= 5).map((d, i) => at(d, i % 3 ? '20:00' : '20:05', 42));
  const slot = computeTypicalSlot(airings);
  assert.deepEqual(slot && [slot.days, slot.start, slot.durationMinutes], [[1, 2, 3, 4, 5], '21:00', 40]);
  assert.equal(slot?.label, 'lunes a viernes, 21:00–21:40');
});

test('a weekly programme', () => {
  const slot = computeTypicalSlot(days(2, 29).filter((d) => weekday(d) === 4).map((d) => at(d, '21:30', 90)));
  assert.equal(slot?.label, 'los jueves, 22:30–00:00');
});

test('an irregular schedule has no pattern', () => {
  const hours = ['08:00', '13:15', '17:40', '22:10', '03:00', '10:30', '19:50'];
  assert.equal(computeTypicalSlot(days(2, 15).map((d, i) => at(d, hours[i % hours.length], 30))), null);
});

test('hourly news has no single slot', () => {
  const airings = days(2, 8).flatMap((d) => ['06', '08', '10', '12', '14', '16', '18'].map((h) => at(d, `${h}:00`, 30, '24_horas')));
  assert.equal(computeTypicalSlot(airings), null);
});

test('the slot is read on the main channel; repeats elsewhere do not blur it', () => {
  const main = days(2, 29).map((d) => at(d, '20:00', 40));
  const repeats = days(2, 10).map((d) => at(d, '01:30', 40, '24_horas'));
  assert.equal(computeTypicalSlot([...main, ...repeats])?.channelId, 'la_1');
});

test('too few airings give no slot', () => {
  assert.equal(computeTypicalSlot([at('2026-11-02', '20:00', 40), at('2026-11-03', '20:00', 40)]), null);
});

test('an irregular busier feed yields to the next channel with a pattern', () => {
  const hours = ['08:00', '13:15', '17:40', '22:10', '03:00', '10:30', '19:50'];
  const simulcast = days(2, 29).flatMap((d, i) => [at(d, hours[i % 7], 30, 'tve_inter_tv'), at(d, hours[(i + 3) % 7], 30, 'tve_inter_tv')]);
  const main = days(2, 29).map((d) => at(d, '09:35', 260));
  const slot = computeTypicalSlot([...simulcast, ...main]);
  assert.equal(slot?.channelId, 'la_1');
  assert.equal(slot?.label, 'todos los días, 10:35–14:55');
});

test('a national channel is read before a busier regional simulcast', () => {
  const simulcast = days(2, 29).flatMap((d) => [at(d, '19:45', 50, '24h_can_tv'), at(d, '23:00', 50, '24h_can_tv')]).map((a) => ({ ...a, scope: 'regional' }));
  const main = days(2, 29).map((d) => ({ ...at(d, '20:00', 50), scope: 'national_tdt' }));
  assert.equal(computeTypicalSlot([...simulcast, ...main])?.label, 'todos los días, 21:00–21:50');
});

test('one early outlier does not move the slot start', () => {
  const airings = days(2, 29).map((d, i) => (i === 7 ? at(d, '19:45', 75) : at(d, '19:55', 55)));
  assert.equal(computeTypicalSlot(airings)?.label, 'todos los días, 20:55–21:50');
});

test('a national channel seen only a few times does not outrank a busier regional feed', () => {
  const regional = days(2, 29).filter((d) => weekday(d) >= 1 && weekday(d) <= 5).map((d) => ({ ...at(d, '06:50', 165, '24h_can_tv'), scope: 'regional' }));
  const national = ['2026-11-12', '2026-11-26'].map((d) => ({ ...at(d, '06:50', 165, '24_horas'), scope: 'national_tdt' }));
  assert.equal(computeTypicalSlot([...regional, ...national])?.label, 'lunes a viernes, 07:50–10:35');
});

test('hourly news with a few stray repeats elsewhere still has no slot', () => {
  const hourly = days(2, 15).flatMap((d) => ['06', '08', '10', '12', '14', '16', '18'].map((h) => at(d, `${h}:00`, 30, '24_horas')));
  const strays = ['2026-11-06', '2026-11-13', '2026-11-20', '2026-11-27'].map((d) => at(d, '21:00', 175, 'tve_internacional_asia'));
  assert.equal(computeTypicalSlot([...hourly, ...strays]), null);
});

test('back-to-back episodes count as one block', () => {
  const airings = days(2, 29).filter((d) => weekday(d) >= 1 && weekday(d) <= 5).flatMap((d) => [at(d, '20:30', 30), at(d, '21:00', 35)]);
  assert.equal(computeTypicalSlot(airings)?.label, 'lunes a viernes, 21:30–22:35');
});
