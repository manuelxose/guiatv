import test from 'node:test';
import assert from 'node:assert/strict';
import { attachStandaloneProgrammePaths, consolidateChannelTimelines, dropFillerTimelines, dropPlaceholderTitles, scopeResolvedProgramsToCoreSources, TvReadModelBuilder } from './TvReadModelBuilder';
import { getConfiguredEpgSourceUrls, PRIMARY_EPG_SOURCE_URL, SECONDARY_EPG_SOURCE_URL, TDTCHANNELS_EPG_SOURCE_URL } from '@/shared/config/epgSources';

const builder = new TvReadModelBuilder({} as any, {} as any);

test('fallback EPG programmes cannot introduce secondary-only channels', () => {
  const entries = [
    { program: { id: 'primary', sourceFeed: PRIMARY_EPG_SOURCE_URL }, resolvedChannelId: 'la_1' },
    { program: { id: 'tdt', sourceFeed: TDTCHANNELS_EPG_SOURCE_URL }, resolvedChannelId: 'tv3' },
    { program: { id: 'secondary-merge', sourceFeed: SECONDARY_EPG_SOURCE_URL }, resolvedChannelId: 'la_1' },
    { program: { id: 'secondary-only', sourceFeed: SECONDARY_EPG_SOURCE_URL }, resolvedChannelId: 'foreign_only' },
  ];

  assert.deepEqual(
    scopeResolvedProgramsToCoreSources(entries, PRIMARY_EPG_SOURCE_URL).map((entry) => entry.program.id),
    ['primary', 'tdt', 'secondary-merge']
  );
});

test('one channel keeps a single non-overlapping timeline, primary feed first', () => {
  const airing = (id: string, channelId: string, start: string, end: string, sources: string[]) => ({
    id,
    channel: { id: channelId },
    airing: { start: new Date(start).toISOString(), end: new Date(end).toISOString() },
    sourceProvenance: { schedule: sources },
  });
  const consolidated = consolidateChannelTimelines(
    [
      // The same broadcast carried by two feeds, five minutes apart.
      airing('primary-trivial', 'la_2', '2026-11-10T20:40:00.000Z', '2026-11-10T21:25:00.000Z', [PRIMARY_EPG_SOURCE_URL]),
      airing('tdt-trivial', 'la_2', '2026-11-10T20:45:00.000Z', '2026-11-10T21:30:00.000Z', [TDTCHANNELS_EPG_SOURCE_URL]),
      // Only the fallback feed has this slot, so it fills the gap instead of being dropped.
      airing('tdt-gap', 'la_2', '2026-11-10T23:00:00.000Z', '2026-11-10T23:30:00.000Z', [TDTCHANNELS_EPG_SOURCE_URL]),
      // Another channel is its own timeline.
      airing('other-channel', 'la_1', '2026-11-10T20:45:00.000Z', '2026-11-10T21:30:00.000Z', [TDTCHANNELS_EPG_SOURCE_URL]),
      airing('other-channel-side', 'la_1', '2026-11-10T20:41:00.000Z', '2026-11-10T21:26:00.000Z', [PRIMARY_EPG_SOURCE_URL]),
    ],
    getConfiguredEpgSourceUrls()
  );

  assert.deepEqual(
    consolidated.map((item) => item.id),
    ['primary-trivial', 'tdt-gap', 'other-channel-side']
  );
});

test('a hidden generic block never takes the slot from another feed, and edge drift is trimmed (Neox, 2026-12-01)', () => {
  const SECONDARY = 'https://raw.githubusercontent.com/davidmuma/EPG_dobleM/master/guiatv_sincolor.xml.gz';
  const airing = (id: string, start: string, end: string, source: string, hidden = false) => ({
    id,
    channel: { id: 'neox' },
    airing: { start: new Date(start).toISOString(), end: new Date(end).toISOString() },
    sourceProvenance: { schedule: [source] },
    trustDecision: { consumerSuppressed: hidden },
  });
  const consolidated = consolidateChannelTimelines(
    [
      airing('bigbang', '2026-12-01T20:41:00Z', '2026-12-01T21:05:00Z', PRIMARY_EPG_SOURCE_URL),
      airing('cine', '2026-12-01T21:05:00Z', '2026-12-01T23:20:00Z', PRIMARY_EPG_SOURCE_URL, true),
      airing('chicago-1', '2026-12-01T20:15:00Z', '2026-12-01T21:03:00Z', SECONDARY),
      airing('chicago-2', '2026-12-01T21:03:00Z', '2026-12-01T21:51:00Z', SECONDARY),
      airing('chicago-3', '2026-12-01T21:51:00Z', '2026-12-01T22:40:00Z', SECONDARY),
    ],
    getConfiguredEpgSourceUrls()
  );

  assert.deepEqual(
    consolidated.map((item) => [item.id, item.airing.start, item.airing.end]),
    [
      ['bigbang', '2026-12-01T20:41:00.000Z', '2026-12-01T21:05:00.000Z'],
      // Starts two minutes before Big Bang ends in the other feed: trimmed to follow it.
      ['chicago-2', '2026-12-01T21:05:00.000Z', '2026-12-01T21:51:00.000Z'],
      ['chicago-3', '2026-12-01T21:51:00.000Z', '2026-12-01T22:40:00.000Z'],
    ]
  );
});

test('a standalone programme links its own /programas page instead of the airing id', () => {
  const synopsis =
    'Egoitz Txurruka presenta esta versión televisiva del popular juego de mesa, que consta de tres rondas y una gran final entre los mejores concursantes de cada programa.';
  const airing = (title: string, program: Record<string, unknown> = {}): any => ({
    channel: { id: 'la_2' },
    airing: { start: '2026-11-10T20:40:00.000Z', end: '2026-11-10T21:25:00.000Z' },
    program: { title, description: synopsis, ...program },
  });
  const airings = [
    airing('Trivial Pursuit'),
    airing('Saber y ganar'),
    airing('Corto', { description: 'Apenas dos palabras' }),
    airing('Con ficha TMDB', { tmdbId: 1234 }),
    airing('Malas lenguas T3 E496'),
    airing('Aída'),
    airing('AIDA'),
    airing('Aruser@s'),
  ];

  attachStandaloneProgrammePaths(airings);

  assert.deepEqual(
    airings.map((item) => [item.program.title, item.program.programmePath] as const),
    [
      ['Trivial Pursuit', '/programas/trivial-pursuit'],
      ['Saber y ganar', '/programas/saber-y-ganar'],
      ['Corto', undefined],
      ['Con ficha TMDB', undefined],
      ['Malas lenguas T3 E496', undefined],
      ['Aída', undefined],
      ['AIDA', undefined],
      // "arusers" never resolves: the lookup indexes the title as aruser + s.
      ['Aruser@s', undefined],
    ]
  );
});

test('TvReadModelBuilder resolves Discovery Max aliases to canonical DMAX channel', () => {
  const channels = [
    {
      id: 'discovery_max',
      name: 'Discovery Max',
      type: 'Cable',
      order: 400,
      aliases: ['discovery_max'],
      sourceIds: ['DiscoveryMax.es'],
      country: 'España',
      countryCode: 'ES',
    },
    {
      id: 'dmax',
      name: 'DMAX',
      type: 'TDT',
      order: 10,
      aliases: ['dmax'],
      sourceIds: ['DMAX'],
      country: 'España',
      countryCode: 'ES',
    },
  ];

  const { canonicalChannelById, channelByAlias } = (builder as any).buildCanonicalChannelMaps(channels);
  const channelById = new Map(channels.map((channel) => [channel.id, channel] as const));
  const resolved = (builder as any).resolveChannelDocument(
    ['DiscoveryMax.es', 'discovery_max'],
    canonicalChannelById,
    channelByAlias,
    channelById
  );

  assert.equal(resolved?.id, 'dmax');
  assert.equal(resolved?.order, 10);
});

test('TvReadModelBuilder upgrades unresolved TMDB movie airings to Cine', () => {
  const category = (builder as any).resolveEditorialCategory({
    title: 'Le llamaban Calamidad',
    description:
      'Después de haber robado una cantidad de dinero que transportaba un tren...',
    duration: 95,
    tmdbId: 95998,
    trustFlags: { tmdbKind: 'movie' },
  });

  assert.equal(category, 'Cine');
});

test('TvReadModelBuilder suppresses generic TDT movie blocks when TDTChannels provides a specific title', () => {
  const map = (builder as any).buildTitleResolutionMap([
    {
      program: {
        id: 'primary-generic',
        title: 'Cine',
        genre: 'Cine',
        description: 'Película del oeste',
        sourceFeed: PRIMARY_EPG_SOURCE_URL,
        startTime: new Date('2026-03-27T10:05:00.000Z'),
        endTime: new Date('2026-03-27T11:30:00.000Z'),
        duration: 85,
      },
      resolvedChannelId: 'la_2',
      channelGroup: 'tdt',
      channelDoc: { id: 'la_2' },
    },
    {
      program: {
        id: 'tdtchannels-specific',
        title: 'Repoker de bribones',
        genre: 'Cine',
        description: 'Western',
        sourceFeed: TDTCHANNELS_EPG_SOURCE_URL,
        startTime: new Date('2026-03-27T10:07:00.000Z'),
        endTime: new Date('2026-03-27T11:31:00.000Z'),
        duration: 84,
      },
      resolvedChannelId: 'la_2',
      channelGroup: 'tdt',
      channelDoc: { id: 'la_2' },
    },
  ]);

  assert.deepEqual(map.get('primary-generic'), {
    state: 'generic_suppressed',
    isResolvedTitle: false,
    consumerSuppressed: true,
    suppressionReason: 'generic_replaced_by_specific_source',
    winnerProgramId: 'tdtchannels-specific',
    winnerSourceFeed: TDTCHANNELS_EPG_SOURCE_URL,
  });
  assert.deepEqual(map.get('tdtchannels-specific'), {
    state: 'specific_source_title',
    isResolvedTitle: true,
    consumerSuppressed: false,
  });
});

test('TvReadModelBuilder suppresses unresolved generic TDT movie blocks from consumer surfaces', () => {
  const map = (builder as any).buildTitleResolutionMap([
    {
      program: {
        id: 'primary-generic',
        title: 'Cine',
        genre: 'Cine',
        sourceFeed: PRIMARY_EPG_SOURCE_URL,
        startTime: new Date('2026-03-28T21:45:00.000Z'),
        endTime: new Date('2026-03-28T23:30:00.000Z'),
        duration: 105,
      },
      resolvedChannelId: 'cuatro',
      channelGroup: 'tdt',
      channelDoc: { id: 'cuatro' },
    },
  ]);

  assert.deepEqual(map.get('primary-generic'), {
    state: 'generic_unresolved',
    isResolvedTitle: false,
    consumerSuppressed: true,
    suppressionReason: 'generic_unresolved',
  });
});

test('a schedule the feed copies onto many unrelated channels is dropped; real and regional timelines stay', () => {
  // iptv-epg, 2026-12-05: one stale La 1 day on Toros, Ubeat, Playboy TV and ~50 more; La 1 itself airs it at 17:55.
  const at = (hour: number, minute: number) => new Date(Date.UTC(2026, 11, 5, hour, minute));
  const day = (channelId: string, sourceFeed: string, slots: Array<[number, number, string]>) =>
    slots.map(([hour, minute, title]) => ({ id: `${channelId}-${hour}${minute}`, channelId, sourceFeed, title, startTime: at(hour, minute) }));
  const filler: Array<[number, number, string]> = [[16, 54, 'Valle Salvaje'], [19, 55, 'Telediario 2']];
  const fillerChannels = Array.from({ length: 25 }, (_, index) => `pay_${index}`);
  const regional = Array.from({ length: 10 }, (_, index) => `la_7_${index}`);
  const programs = [
    ...fillerChannels.flatMap((channelId) => day(channelId, PRIMARY_EPG_SOURCE_URL, filler)),
    ...day('la_1', PRIMARY_EPG_SOURCE_URL, [[17, 55, 'Valle Salvaje'], [19, 58, 'Telediario 2']]),
    // dobleM's regional splits share one whole day legitimately (La 7 Burgos, La 7 León...).
    ...regional.flatMap((channelId) => day(channelId, SECONDARY_EPG_SOURCE_URL, [[12, 0, 'Noticias CyL']])),
  ];

  const kept = new Set(dropFillerTimelines(programs).map((program) => program.channelId));

  assert.deepEqual([...kept].sort(), ['la_1', ...regional].sort());
});

test('a channel carrying the copied day next to its own programmes keeps only its own; a real channel sharing one slot stays whole', () => {
  // M+ Liga de Campeones, 2026-12-03: 13 of its 21 programmes were the filler day, the rest its own.
  const at = (hour: number, minute: number) => new Date(Date.UTC(2026, 11, 3, hour, minute));
  const day = (channelId: string, slots: Array<[number, number, string]>) =>
    slots.map(([hour, minute, title]) => ({ id: `${channelId}-${hour}${minute}`, channelId, sourceFeed: PRIMARY_EPG_SOURCE_URL, title, startTime: at(hour, minute) }));
  const filler: Array<[number, number, string]> = [[1, 20, 'Noticias 24H'], [16, 54, 'Valle Salvaje'], [19, 55, 'Telediario 2']];
  const programs = [
    ...Array.from({ length: 20 }, (_, index) => day(`pay_${index}`, filler)).flat(),
    ...day('m_liga_de_campeones', [...filler, [20, 0, 'Liga de Campeones: Real Madrid - Inter']]),
    ...day('la_1', [[1, 20, 'Noticias 24H'], [6, 0, 'Telediario Matinal'], [15, 0, 'Telediario 1'], [17, 55, 'Valle Salvaje'], [19, 58, 'Telediario 2']]),
  ];

  const kept = dropFillerTimelines(programs).map((program) => `${program.channelId} ${program.title}`);

  assert.deepEqual(kept, [
    'm_liga_de_campeones Liga de Campeones: Real Madrid - Inter',
    'la_1 Noticias 24H', 'la_1 Telediario Matinal', 'la_1 Telediario 1', 'la_1 Valle Salvaje', 'la_1 Telediario 2',
  ]);
});

test('a feed\'s "No Data" marker never becomes a programme; a real title that contains the words stays (AMC 21:00, 2026-12-07; DAZN "No game today")', () => {
  const titles = ['No Data', ' no data ', 'Sin datos', 'N/A', 'No game today', 'Starship Troopers', 'No data, no party', 'Datos'];
  const kept = dropPlaceholderTitles(titles.map((title) => ({ title }))).map((program) => program.title);
  assert.deepEqual(kept, ['Starship Troopers', 'No data, no party', 'Datos']);
});
