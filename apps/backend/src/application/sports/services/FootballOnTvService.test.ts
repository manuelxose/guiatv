import test from 'node:test';
import assert from 'node:assert/strict';
import type { FreeMatch } from '@/domain/services/freeFootball';
import type { FootballMatch, FootballTeam } from '@/domain/sports/football/types';
import { FootballOnTvService, matchesOnTv } from './FootballOnTvService';

const team = (name: string) => ({ id: name, slug: name.toLowerCase().replace(/\W+/g, '-'), name, crest: `https://img/${name}` }) as unknown as FootballTeam;
const fixture = (slug: string, home: string, away: string, kickoffAt: string, extra: object = {}) =>
  ({ slug: `${home}-${away}`, competition: { slug, name: slug }, homeTeam: team(home), awayTeam: team(away), kickoffAt, status: 'scheduled', broadcasts: [], ...extra }) as unknown as FootballMatch;
const airing = (competition: string, home: string, away: string, start: string, channel = 'M+ LaLigaTV', scope = 'pay') =>
  ({ home, away, competition, start, live: false, channels: [{ id: channel, name: channel, path: `/${channel}`, scope }] }) as unknown as FreeMatch;
const names = (rows: Array<{ home: { name: string }; away: { name: string } }>) => rows.map((row) => `${row.home.name} - ${row.away.name}`);

test('a guide match takes its time, crest and page from the fixture, and keeps the Spanish names', () => {
  const [row, ...rest] = matchesOnTv(
    [airing('Europa League', 'Olympique de Marsella', 'Celta', '2026-12-10T17:30:00Z')],
    [fixture('europa-league', 'Olympique Marseille', 'RC Celta de Vigo', '2026-12-10T17:45:00Z')]
  );
  assert.equal(rest.length, 0);
  assert.equal(row.start, '2026-12-10T17:45:00Z');
  assert.equal(row.slug, 'Olympique Marseille-RC Celta de Vigo');
  assert.equal(row.home.crest, 'https://img/Olympique Marseille');
  assert.deepEqual(names([row]), ['Olympique de Marsella - Celta']);
  assert.deepEqual(row.channels, [{ name: 'M+ LaLigaTV', path: '/M+ LaLigaTV', free: false }]);
});

test('a guide match without a fixture at its time is a repeat, unless the providers do not cover its competition', () => {
  const rows = matchesOnTv(
    [airing('LaLiga EA Sports', 'Real Madrid', 'CA Osasuna', '2026-12-10T10:00:00Z'), airing('Liga F', 'Valencia', 'Barcelona', '2026-12-10T11:00:00Z', 'GOL', 'national')],
    [fixture('laliga', 'Real Madrid CF', 'CA Osasuna', '2026-12-13T20:00:00Z')]
  );
  assert.deepEqual(names(rows.filter((row) => row.channels.length)), ['Valencia - Barcelona']);
  assert.equal(rows[0].channels[0].free, true);
});

test('a name that fits two fixtures at the same time joins neither', () => {
  const at = '2026-12-10T20:00:00Z';
  const rows = matchesOnTv([airing('Europa League', 'Sporting', 'Otro', at)], [fixture('europa-league', 'Sporting Braga', 'Brann', at), fixture('europa-league', 'Sporting Gijon', 'Lugano', at)]);
  assert.deepEqual(rows, []);
});

test('orders by time; at the same time, matches with a channel first and then the main competitions', () => {
  const at = '2026-12-12T15:00:00Z';
  const rows = matchesOnTv(
    [airing('Liga F', 'Sevilla', 'Levante', at), airing('Premier League', 'Fulham', 'Brentford', at), airing('LaLiga EA Sports', 'Elche CF', 'Getafe CF', at), airing('Liga F', 'Alhama', 'Eibar', '2026-12-12T11:00:00Z')],
    [fixture('laliga', 'Villarreal CF', 'Rayo Vallecano', at), fixture('laliga', 'Elche CF', 'Getafe CF', at), fixture('premier-league', 'Fulham FC', 'Brentford F.C.', at)]
  );
  assert.deepEqual(names(rows), ['Alhama - Eibar', 'Elche CF - Getafe CF', 'Fulham - Brentford', 'Sevilla - Levante', 'Villarreal CF - Rayo Vallecano']);
});

test('drops impossible fixtures: a team outside the league table, no known time, or called off', () => {
  const tables = { laliga: ['Elche CF', 'CA Osasuna', 'Real Madrid CF', 'Sevilla FC'].map(team) };
  const rows = matchesOnTv([], [
    fixture('laliga', 'SC Cambuur', 'Elche CF', '2026-12-12T14:30:00Z'),
    fixture('laliga', 'CA Osasuna', 'Sevilla FC', '2026-12-12T00:00:00Z'),
    fixture('laliga', 'Sevilla FC', 'CA Osasuna', '2026-12-12T18:00:00Z', { status: 'postponed' }),
    fixture('laliga', 'Real Madrid CF', 'CA Osasuna', '2026-12-12T20:00:00Z'),
  ], [], tables);
  assert.deepEqual(names(rows), ['Real Madrid CF - CA Osasuna']);
});

test('without a channel only the main competitions are listed, with the name the guide used lately', () => {
  const rows = matchesOnTv([], [
    fixture('laliga', 'Club Atletico de Madrid', 'Real Madrid CF', '2026-12-13T13:00:00Z'),
    fixture('eredivisie', 'PSV', 'FC Twente', '2026-12-13T13:00:00Z'),
  ], [airing('LaLiga EA Sports', 'Atlético de Madrid', 'Getafe CF', '2026-12-01T20:00:00Z')]);
  assert.deepEqual(names(rows), ['Atlético de Madrid - Real Madrid CF']);
});

test('answers a whole week from today, grouped by Madrid day', async () => {
  const service = new FootballOnTvService(
    {
      getMatches: async (query: any) => {
        assert.deepEqual(query, { dateFrom: '2026-12-10', dateTo: '2026-12-16', limit: 500 });
        return { matches: [fixture('laliga', 'Elche CF', 'Sevilla FC', '2026-12-10T23:30:00Z')] };
      },
      getCompetition: async () => { throw new Error('no table'); },
    } as any,
    { footballInGuide: async () => ({ matches: [], recent: [] }) },
    () => new Date('2026-12-09T23:30:00Z') // already the 10th in Madrid
  );
  const { days } = await service.onTv();
  assert.equal(days.length, 7);
  assert.deepEqual(days.map((day) => day.matches.length), [0, 1, 0, 0, 0, 0, 0]);
});
