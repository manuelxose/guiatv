import assert from 'node:assert/strict';
import test from 'node:test';
import { MediaCatalogEntry, type MediaCatalogEntryProps } from '@/domain/entities/MediaCatalogEntry';
import type { MediaCatalogUpsertInput } from '@/domain/repositories/IMediaCatalogRepository';
import type { TMDBDetailResult } from '@/infrastructure/external/TMDBService';
import { enrichCatalogDetails, tmdbPresenters, type TmdbDetailSource } from './TmdbDetailEnrichment';

const entry = (over: Partial<MediaCatalogEntryProps> = {}) => MediaCatalogEntry.create({
  id: 'row-1', tmdbId: 6809, tmdbType: 'tv', contentType: 'series', title: 'El hormiguero', normalizedTitle: 'el hormiguero',
  normalizedIdentity: 'series:el hormiguero:', canonicalGenres: [], tmdbGenres: [], castSummary: [], directors: [], metadataSource: 'epg', ...over,
});

const hormiguero: TMDBDetailResult = {
  id: 6809, title: '', name: 'El hormiguero', original_title: '', overview: 'Programa de entretenimiento presentado por Pablo Motos.',
  poster_path: '/p.jpg', backdrop_path: '/b.jpg', vote_average: 6.1, first_air_date: '2006-09-24',
  genres: [{ id: 10767, name: 'Talk' }], number_of_seasons: 20, networks: [{ name: 'Antena 3' }, { name: 'Cuatro' }],
  created_by: [{ name: 'Pablo Motos' }, { name: 'Jorge Salvador' }],
  credits: { cast: [{ name: 'Pablo Motos', character: 'Self - Host' }, { name: 'Juan Ibáñez', character: 'Trancas' }] },
};

/** Stubbed TMDB: answers from a table keyed by `type:id:language`, recording every call. */
function stubTmdb(table: Record<string, TMDBDetailResult | null>): TmdbDetailSource & { calls: string[] } {
  const calls: string[] = [];
  const answer = (type: string) => async (id: number, language = 'es-ES') => {
    calls.push(`${type}:${id}:${language}`);
    return table[`${type}:${id}:${language}`] ?? null;
  };
  return { calls, getTVById: answer('tv'), getMovieById: answer('movie') };
}

const noSleep = async () => undefined;

test('a dry run reports the change and writes nothing', async () => {
  const tmdb = stubTmdb({ 'tv:6809:es-ES': hormiguero });

  const report = await enrichCatalogDetails([entry()], { tmdb, delayMs: 0, sleep: noSleep });

  assert.equal(report.changed, 1);
  assert.deepEqual(report.gainedCastIds, ['row-1']);
  assert.deepEqual(report.examples[0].before, { cast: 0, creators: '', seasons: undefined, networks: '', synopsis: '', poster: false, backdrop: false });
  assert.deepEqual(report.examples[0].after, {
    cast: 2, creators: 'Pablo Motos, Jorge Salvador', seasons: 20, networks: 'Antena 3, Cuatro', synopsis: '55', poster: true, backdrop: true,
  });
});

test('a real run writes the credits, seasons and networks and stamps the row as enriched', async () => {
  const written: MediaCatalogUpsertInput[] = [];

  await enrichCatalogDetails([entry()], { tmdb: stubTmdb({ 'tv:6809:es-ES': hormiguero }), delayMs: 0, sleep: noSleep, upsert: async (input) => written.push(input) });

  assert.equal(written.length, 1);
  assert.equal(written[0].markEnrichedNow, true);
  assert.deepEqual(written[0].creators, ['Pablo Motos', 'Jorge Salvador']);
  assert.equal(written[0].numberOfSeasons, 20);
  assert.equal(written[0].castSummary?.[0].character, 'Self - Host');
});

test('without a Spanish overview the English one is stored and flagged', async () => {
  const tmdb = stubTmdb({ 'tv:6809:es-ES': { ...hormiguero, overview: '' }, 'tv:6809:en-US': { ...hormiguero, overview: 'Talk show.' } });
  const written: MediaCatalogUpsertInput[] = [];

  const report = await enrichCatalogDetails([entry()], { tmdb, delayMs: 0, sleep: noSleep, upsert: async (input) => written.push(input) });

  assert.equal(written[0].synopsis, 'Talk show.');
  assert.equal(written[0].synopsisLanguage, 'en');
  assert.equal(report.englishSynopsis, 1);
});

test('a stored Spanish synopsis is kept rather than replaced by an English overview', async () => {
  const tmdb = stubTmdb({ 'tv:6809:es-ES': { ...hormiguero, overview: '' }, 'tv:6809:en-US': { ...hormiguero, overview: 'Talk show.' } });
  const written: MediaCatalogUpsertInput[] = [];

  await enrichCatalogDetails([entry({ synopsis: 'Sinopsis de la EPG.' })], { tmdb, delayMs: 0, sleep: noSleep, upsert: async (input) => written.push(input) });

  assert.equal(written[0].synopsis, undefined);
  assert.equal(written[0].synopsisLanguage, undefined);
});

test('a work TMDB no longer has is counted and the batch goes on', async () => {
  const tmdb = stubTmdb({ 'movie:2:es-ES': { ...hormiguero, id: 2, title: 'Película', name: undefined } });
  const written: MediaCatalogUpsertInput[] = [];

  const report = await enrichCatalogDetails(
    [entry({ id: 'gone', tmdbId: 1 }), entry({ id: 'film', tmdbId: 2, tmdbType: 'movie', contentType: 'movie' })],
    { tmdb, delayMs: 0, sleep: noSleep, upsert: async (input) => written.push(input) }
  );

  assert.equal(report.notFound, 1);
  assert.equal(report.fetched, 1);
  assert.equal(written[0].creators, undefined, 'films get no series fields');
});

test('every TMDB call is followed by the rate-limit pause', async () => {
  const pauses: number[] = [];
  const tmdb = stubTmdb({ 'tv:6809:es-ES': { ...hormiguero, overview: '' } });

  await enrichCatalogDetails([entry()], { tmdb, delayMs: 250, sleep: async (ms) => { pauses.push(ms); } });

  assert.deepEqual(tmdb.calls, ['tv:6809:es-ES', 'tv:6809:en-US']);
  assert.deepEqual(pauses, [250, 250]);
});

test('presenters are the series credits whose role names a host, never inferred from billing', () => {
  assert.deepEqual(tmdbPresenters(hormiguero), ['Pablo Motos']);
  assert.deepEqual(tmdbPresenters({ ...hormiguero, credits: { cast: [{ name: 'Actor', character: 'Ana' }] } }), []);
  assert.deepEqual(tmdbPresenters({ ...hormiguero, name: undefined, title: 'Film' }), []);
});
