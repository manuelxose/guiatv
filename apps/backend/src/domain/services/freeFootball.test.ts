import test from 'node:test';
import assert from 'node:assert/strict';
import { freeFootballMatches, parseMatchTitle, type FootballAiring } from './freeFootball';

// Titles as the guides wrote them in November and December 2026. Winter time: Madrid is UTC+1.
const airing = (channel: string, from: string, minutes: number, title: string, description = '', scope: 'national' | 'regional' = 'national'): FootballAiring => {
  const start = new Date(`2026-12-${from.replace(' ', 'T')}:00+01:00`);
  return { channel: { id: channel, name: channel, path: `/canales/${channel}`, scope }, title, description, start: start.toISOString(), end: new Date(start.getTime() + minutes * 60_000).toISOString() };
};
const names = (airings: FootballAiring[]) => freeFootballMatches(airings).map((m) => `${m.home} - ${m.away}`);

test('reads the three title formats of the guides', () => {
  const read = (title: string) => { const m = parseMatchTitle(title)!; return [m.home, m.away, m.competition, m.round, m.season, m.live]; };
  assert.deepEqual(read('Liga F T26/27 · Jornada 13: Barcelona - Espanyol'), ['Barcelona', 'Espanyol', 'Liga F', 'Jornada 13', '26/27', false]);
  assert.deepEqual(read('LALIGA HYPERMOTION (T26/27): UD Las Palmas - RC Celta B'), ['UD Las Palmas', 'RC Celta B', 'LaLiga Hypermotion', undefined, '26/27', false]);
  assert.deepEqual(read('DIRECTO Jornada 5: Chequia - España T26/27 · UEFA Nations League'), ['Chequia', 'España', 'Nations League', 'Jornada 5', '26/27', true]);
  assert.equal(parseMatchTitle('Barcelona - At. Madrid. Copa del Rey'), null);
});

test('leaves out other sports, summaries, old matches and club recordings', () => {
  assert.deepEqual(names([
    airing('teledeporte', '05 14:25', 110, 'Liga Prime Futsal T26/27 · Noia - Manzanares'),
    airing('esport_3', '04 20:25', 108, 'Liga de Campeones de fútbol sala T26/27 · Octavos de final: Barcelona - Olmissum'),
    airing('tvg_2', '02 20:10', 110, 'Eurocopa femenina de la FIBA (T26/27): Baxi Ferrol - Sleza Wroclaw'),
    airing('gol', '12 12:15', 135, 'Resúmenes LALIGA HyperMotion (T26/27): UD Almería - Albacete BP'),
    airing('gol', '11 12:00', 120, 'Copa del Rey (T14/15): At. Madrid - Barcelona'),
    airing('gol', '11 14:00', 120, 'Copa del Rey: At. Madrid - Barcelona'),
    airing('gol', '04 13:15', 120, 'Liga BBVA: Real Madrid - Granada'),
    airing('real_madrid_tv', '07 12:35', 115, 'LALIGA EA SPORTS T26/27 · Jornada 23: Real Sociedad - Real Madrid'),
  ]), []);
  assert.deepEqual(names([airing('ib3', '02 21:00', 115, 'Copa del Rey Mapfre: Rayo Majadahonda - Mallorca')]), ['Rayo Majadahonda - Mallorca']);
});

test('lists a match once: simulcasts together, repeats out, reserve teams apart', () => {
  const list = freeFootballMatches([
    airing('ib3', '06 13:55', 120, 'LALIGA HYPERMOTION: RC Celta B - RCD Mallorca', '', 'regional'),
    airing('gol', '06 14:00', 120, 'LALIGA HYPERMOTION: Celta B - Mallorca'),
    airing('gol', '07 18:00', 120, 'LALIGA HYPERMOTION: RC Celta B - RCD Mallorca'),
    airing('gol', '08 18:00', 120, 'LALIGA HYPERMOTION: RC Celta - RCD Mallorca'),
    airing('teledeporte', '10 09:45', 120, 'Liga F (T26/27): Sevilla - Granada'),
    airing('teledeporte', '10 16:35', 85, 'Mundial Sub-17 M : Francia - Italia'),
  ]);
  assert.deepEqual(list.map((m) => [m.home, m.channels.map((c) => c.id)]), [['RC Celta B', ['gol', 'ib3']], ['RC Celta', ['gol']]]);
});

test('a national channel corrects the time of a regional guide', () => {
  const [match, ...rest] = freeFootballMatches([
    airing('tv_canaria', '01 19:55', 120, 'Copa del Rey Mapfre T26/27 · Segunda ronda: Extremadura - Betis', '', 'regional'),
    airing('teledeporte', '01 20:50', 130, 'Copa del Rey Mapfre T26/27 · Extremadura - Betis'),
  ]);
  assert.deepEqual([match.start, match.channels.map((c) => c.id), rest.length], ['2026-12-01T19:50:00.000Z', ['teledeporte'], 0]);
});

test('the French league is the women\'s one when its description says so', () => {
  const [match] = freeFootballMatches([airing('gol', '11 21:00', 120, 'Liga francesa: Paris FC - Marsella', 'Máxima categoría del fútbol femenino francés.')]);
  assert.equal(match.competition, 'Liga francesa femenina');
});

test('keeps matches that only look like a repeat', () => {
  assert.deepEqual(names([
    airing('teledeporte', '01 18:00', 120, 'Liga F T26/27 · Madrid CFF - Sevilla'),
    airing('teledeporte', '08 18:00', 120, 'Liga F T26/27 · Real Madrid - Sevilla'),
    airing('teledeporte', '10 18:00', 120, 'Copa de la Reina T26/27 · Ronda previa: Real Madrid - Sevilla'),
    airing('teledeporte', '11 18:00', 120, 'Liga F T26/27 · Deportivo - Betis'),
    airing('esport_3', '12 18:00', 120, 'Liga F T26/27 · Deportivo Abanca - Real Betis'),
  ]), ['Madrid CFF - Sevilla', 'Real Madrid - Sevilla', 'Real Madrid - Sevilla', 'Deportivo - Betis']);
});
