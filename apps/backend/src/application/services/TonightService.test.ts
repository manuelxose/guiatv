import test from 'node:test';
import assert from 'node:assert/strict';
import { MIN_FILMS, TonightService, mainProgramme, oneTimeline } from './TonightService';

// 2026-12-10 is winter time: 21:00 in Madrid is 20:00Z.
const NOW = new Date('2026-12-10T11:00:00.000Z');
const madrid = (hhmm: string, day = '2026-12-10') => new Date(`${day}T${hhmm}:00+01:00`).toISOString();

interface Over { scope?: string; group?: string; region?: string; source?: string; category?: string; workPath?: string; tmdbId?: number; day?: string; endDay?: string }
function airing(channel: string, from: string, to: string, title: string, over: Over = {}): any {
  const start = madrid(from, over.day);
  return {
    id: `${channel}_${start}_${title}`,
    channel: {
      id: channel, name: channel.toUpperCase(), normalizedName: channel, sortOrder: 1, group: over.group ?? 'tdt', region: over.region,
      sourceIds: [over.source ?? `${channel}.es`], market: { scope: over.scope ?? 'national_tdt' },
    },
    program: { title, normalizedTitle: title.toLowerCase(), editorialCategory: over.category ?? 'Entretenimiento', workPath: over.workPath, tmdbId: over.tmdbId },
    airing: { start, end: madrid(to, over.endDay ?? over.day) },
    assets: { poster: { url: 'https://img.test/p.jpg' } },
  };
}
const regional = (over: Over = {}): Over => ({ scope: 'regional', group: 'autonomico', region: 'Madrid', ...over });
const film = (n: number, over: Over = {}) => airing(`cine_${n}`, '16:00', '18:00', `Película ${n}`, { scope: 'spanish_pay', category: 'Cine', ...over });

function service(rows: any[], { catalog = [] as any[], eligibility = undefined as any } = {}) {
  return new TonightService(
    {
      getAiringsStarting: async (from: Date, to: Date, filter: { scopes: string[]; category?: string | string[]; title?: RegExp }) =>
        rows.filter((row) =>
          row.airing.start >= from.toISOString() && row.airing.start < to.toISOString() &&
          filter.scopes.includes(row.channel.market.scope) && (!filter.category || [filter.category].flat().includes(row.program.editorialCategory)) &&
          (!filter.title || filter.title.test(row.program.title))),
    } as any,
    { findManyByTmdbIds: async (type: string, ids: number[]) => catalog.filter((entry) => entry.type === type && ids.includes(entry.tmdbId)) } as any,
    { get: async () => null, set: async () => undefined },
    eligibility,
    () => NOW
  );
}

test('the main programme is the one that fills most of 21:30-24:00, not the longest of the evening', () => {
  const items = [
    airing('la_1', '20:30', '21:55', 'Telediario'),
    airing('la_1', '21:55', '23:00', 'La revuelta'),
    airing('la_1', '23:00', '02:00', 'Cine de madrugada', { endDay: '2026-12-11' }),
  ];

  assert.equal(mainProgramme(items, '20261210').program.title, 'La revuelta');
});

test('a second source of the same slot is dropped from the timeline; the next programme is kept', () => {
  const items = [
    airing('energy', '23:45', '23:59', 'El Chiringuito'),
    airing('energy', '22:45', '23:45', 'C.S.I.'),
    airing('energy', '22:50', '23:45', 'C.S.I. T11 E5'),
  ];

  assert.deepEqual(oneTimeline(items).map((item) => item.program.title), ['C.S.I.', 'El Chiringuito']);
});

test('tonight lists the national channels and one feed of each regional channel, without feed errors or fillers', async () => {
  const { date, channels } = await service([
    airing('la_1', '21:55', '23:00', 'La revuelta'),
    airing('la_1', '23:00', '23:50', '[object Object]'),
    airing('la_1', '12:00', '13:00', 'Por la mañana'),
    airing('telemadrid', '21:30', '23:00', 'El análisis', regional()),
    airing('telemadrid_bis', '21:35', '23:00', 'El análisis', regional()),
    airing('telemadrid_tv', '21:30', '23:00', 'Otra cosa', regional({ source: 'Telemadrid.TV' })),
    airing('tvg_europa', '21:30', '23:00', 'Land Rober', regional({ region: 'Galicia' })),
    airing('real_madrid_tv', '23:00', '23:50', 'Real_Madrid_TV'),
    airing('axn', '22:00', '23:30', 'De pago', { scope: 'spanish_pay' }),
  ]).tonight();

  assert.equal(date, '2026-12-10');
  assert.deepEqual(channels.map((c) => [c.name, c.scope, c.items.map((item) => item.title)]), [
    ['LA_1', 'national', ['La revuelta']],
    ['TELEMADRID', 'regional', ['El análisis']],
  ]);
});

test('an airing stored under both days is listed once, also when it starts after midnight', async () => {
  const late = airing('la_1', '00:10', '01:30', 'Noche de cine', { day: '2026-12-11' });

  const { channels } = await service([airing('la_1', '22:00', '23:59', 'La revuelta'), late, { ...late, id: 'copy' }]).tonight();

  assert.deepEqual(channels[0].items.map((item) => item.title), ['La revuelta', 'Noche de cine']);
});

test('an evening with no national channel is an outage, not an empty page', async () => {
  const empty = service([]);

  await assert.rejects(empty.tonight());
  await assert.rejects(empty.films());
  await assert.rejects(empty.films('2026-12-10'));
});

test('only a national channel with an evening has its own page', async () => {
  const tonight = service([
    airing('antena_3', '21:45', '23:00', 'El hormiguero'),
    airing('la_1', '21:55', '23:00', 'La revuelta'),
    airing('telemadrid', '21:30', '23:00', 'El análisis', regional()),
  ]);

  const page = await tonight.tonightChannel('antena-3');

  assert.equal(page?.channel.main.title, 'El hormiguero');
  assert.deepEqual(page?.others.map((other) => other.path), ['/canales/la-1']);
  assert.equal(await tonight.tonightChannel('telemadrid'), null);
  assert.equal(await tonight.tonightChannel('cuatro'), null);
});

test('TMDB facts need a verified work; a rating needs enough votes; an English synopsis is not shown', async () => {
  const entry = (tmdbId: number, over: object) => ({ type: 'movie', tmdbId, year: '2010', rating: 9.9, voteCount: 3, canonicalGenres: ['Acción'], directors: [], castSummary: [{ name: 'Adrien Brody' }], ...over });
  const { channels } = await service([
    airing('be_mad', '22:00', '23:50', 'Predators', { workPath: '/peliculas/predators', tmdbId: 1 }),
    airing('cuatro', '22:00', '23:50', 'Alien', { workPath: '/peliculas/alien', tmdbId: 2 }),
    airing('la_1', '22:00', '23:50', 'La revuelta', { tmdbId: 1 }),
  ], { catalog: [entry(1, { synopsis: 'In English', synopsisLanguage: 'en' }), entry(2, { voteCount: 5000, synopsis: 'En español' })] }).tonight();
  const [predators, alien, revuelta] = channels.map((c) => c.main);

  assert.deepEqual([predators.facts?.rating, predators.facts?.cast, predators.description], [undefined, ['Adrien Brody'], undefined]);
  assert.deepEqual([alien.facts?.rating, alien.description], [9.9, 'En español']);
  assert.equal(revuelta.facts, undefined);
});

test('a programme links to its permanent page when it has one', async () => {
  const eligibility = { current: () => ({ entries: new Map([['la-revuelta', { title: 'La revuelta', linkable: true }]]) }) };

  const { channels } = await service([airing('la_1', '21:55', '23:00', 'La revuelta')], { eligibility }).tonight();

  assert.equal(channels[0].main.path, '/programas/la-revuelta');
});

test('films of a day: one entry per film with all its airings, no short extras and no generic "Cine" slots', async () => {
  const same = { category: 'Cine', workPath: '/peliculas/venom', tmdbId: 7 };
  const list = await service([
    airing('la_1', '16:00', '18:00', 'Venom', same),
    airing('hollywood', '22:00', '23:50', 'Venom (2018)', { ...same, scope: 'spanish_pay' }),
    airing('amc', '22:00', '22:10', 'TikTak Cine', { scope: 'spanish_pay', category: 'Cine' }),
    airing('tvg', '22:00', '23:50', 'Cine', regional({ category: 'Cine' })),
    airing('la_1', '21:55', '23:00', 'La revuelta'),
    ...[1, 2, 3, 4, 5].map((n) => film(n)),
  ]).films('2026-12-10');

  assert.equal(list?.films.length, 6);
  const venom = list!.films.find((entry) => entry.path === '/peliculas/venom')!;
  assert.equal(venom.free, true);
  assert.deepEqual(venom.airings.map((a) => [a.channel, a.free]), [['LA_1', true], ['HOLLYWOOD', false]]);
});

test('a dated page exists from today on and only with enough films; tonight needs at least one', async () => {
  const days = (day: string, count: number) => Array.from({ length: count }, (_, i) => film(i, { day }));
  const films = service([
    airing('la_1', '21:55', '23:00', 'La revuelta'),
    ...days('2026-12-09', MIN_FILMS), ...days('2026-12-10', MIN_FILMS), ...days('2026-12-11', MIN_FILMS - 1),
    ...days('2026-12-17', MIN_FILMS), ...days('2026-12-18', MIN_FILMS),
  ]);

  assert.deepEqual(await films.filmDates(), ['2026-12-10', '2026-12-17']);
  assert.deepEqual((await films.films('2026-12-10'))?.dates, ['2026-12-10', '2026-12-17']);
  for (const date of ['2026-12-09', '2026-12-11', '2026-12-18', 'nope']) assert.equal(await films.films(date), null, date);
  assert.equal(await films.films(), null, 'every film of the sample airs in the afternoon');
});

test('free football lists today and two more days, also empty ones, and the channels that showed matches before', async () => {
  const match = (channel: string, title: string, over: Over = {}) => airing(channel, '18:00', '20:00', title, { category: 'Deportes', ...over });
  const { days, channels } = await service([
    match('teledeporte', 'Liga F T26/27 · Jornada 13: Deportivo - Real Sociedad', { day: '2026-12-09' }),
    match('teledeporte', 'Liga F T26/27 · Jornada 14: Sevilla - Granada'),
    match('esport_3', 'Primera Federación T26/27 · Jornada 16: Ibiza - Sabadell', regional({ group: 'deporte', region: 'Cataluña', day: '2026-12-12' })),
    match('melilla', 'Liga F T26/27 · Alhama - Levante', regional({ group: 'online' })),
    match('movistar', 'LALIGA EA SPORTS T26/27 · Betis - Getafe', { scope: 'spanish_pay' }),
  ]).freeFootball();

  assert.deepEqual(days.map((day) => [day.date, day.matches.map((m) => `${m.home} - ${m.away}`)]), [
    ['2026-12-10', ['Sevilla - Granada']], ['2026-12-11', []], ['2026-12-12', ['Ibiza - Sabadell']],
  ]);
  assert.deepEqual(channels.map((c) => [c.channel.id, c.matches, c.competitions]), [['teledeporte', 1, ['Liga F']]]);
  await assert.rejects(service([airing('la_1', '21:55', '23:00', 'La revuelta')]).freeFootball());
});
