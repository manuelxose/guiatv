import assert from 'node:assert/strict';
import test from 'node:test';
import type { TMDBResult } from '@/infrastructure/external/TMDBService';
import { matchBrandToTmdb, regionalLanguage, verifyStoredTmdbId, type TmdbSearch } from './BrandTmdbMatcher';

test('a stored tmdbId links to its catalogue entry when the titles agree', () => {
  assert.deepEqual(verifyStoredTmdbId('Caso cerrado', [{ id: 'm1', tmdbId: 3957, title: 'Caso cerrado' }]), { entry: { id: 'm1', tmdbId: 3957, title: 'Caso cerrado' } });
  assert.deepEqual(verifyStoredTmdbId('Friends', [{ id: 'm2', tmdbId: 1668, title: 'Amigos', originalTitle: 'Friends' }]), { entry: { id: 'm2', tmdbId: 1668, title: 'Amigos', originalTitle: 'Friends' } });
});

test('a stored tmdbId whose catalogue title differs, or is not unique, stays unlinked', () => {
  assert.deepEqual(verifyStoredTmdbId('La revuelta', [{ id: 'm3', tmdbId: 1, title: 'La revuelta de los zombis' }]), { reason: 'title_mismatch' });
  assert.deepEqual(verifyStoredTmdbId('X', []), { reason: 'no_catalog_entry' });
  assert.deepEqual(verifyStoredTmdbId('X', [{ id: 'a', tmdbId: 1, title: 'X' }, { id: 'b', tmdbId: 1, title: 'X' }]), { reason: 'several_catalog_entries' });
});

const work = (id: number, title: string, extra: Partial<TMDBResult> = {}): TMDBResult => ({
  id, title, name: title, original_title: title, original_name: title, overview: '', poster_path: null, backdrop_path: null,
  vote_average: 7, vote_count: 100, popularity: 10, ...extra,
});

function stubTmdb(tv: TMDBResult[], movies: TMDBResult[] = [], byLanguage: Record<string, TMDBResult[]> = {}) {
  const calls: string[] = [];
  const tmdb: TmdbSearch = {
    searchTV: async (q, lang) => (calls.push(`tv:${q}${lang ? `@${lang}` : ''}`), lang ? byLanguage[lang] ?? [] : tv),
    searchMovies: async (q, lang) => (calls.push(`movie:${q}${lang ? `@${lang}` : ''}`), lang ? [] : movies),
  };
  return { tmdb, calls };
}

test('a regional brand matches in its own language when the Spanish title differs', async () => {
  const kratts = work(43138, 'Els germans Kratt', { original_name: 'Wild Kratts' });
  const { tmdb, calls } = stubTmdb([work(43138, 'Los Hermanos Kratt', { original_name: 'Wild Kratts' })], [], { 'ca-ES': [kratts] });
  const d = await matchBrandToTmdb({ brandKey: 'els_germans_kratt', title: 'Els germans Kratt', category: 'Infantil', language: 'ca-ES' }, tmdb);
  assert.deepEqual(d.status === 'matched' && [d.type, d.result.id], ['tv', 43138]);
  assert.deepEqual(calls, ['tv:Els germans Kratt', 'tv:Els germans Kratt@ca-ES']);
});

test('a brand with no regional channel is searched in Spanish only', async () => {
  const { tmdb, calls } = stubTmdb([]);
  await matchBrandToTmdb({ brandKey: 'x', title: 'Directo al grano', category: 'Otros' }, tmdb);
  assert.deepEqual(calls, ['tv:Directo al grano']);
});

test('regionalLanguage reads the channel region, or its id when the region is unknown', () => {
  assert.equal(regionalLanguage({ id: 'sx3_tv', region: 'Cataluña' }), 'ca-ES');
  assert.equal(regionalLanguage({ id: 'canal_33', region: 'unknown' }), 'ca-ES');
  assert.equal(regionalLanguage({ id: 'etb2_tv', region: 'País Vasco' }), 'eu-ES');
  assert.equal(regionalLanguage({ id: 'tvg_2' }), 'gl-ES');
  assert.equal(regionalLanguage({ id: 'telemadrid', region: 'Madrid' }), undefined);
});

test('a brand matches TMDB whatever its EPG image or category', async () => {
  const { tmdb } = stubTmdb([work(204095, 'Valle salvaje')]);
  const d = await matchBrandToTmdb({ brandKey: 'valle_salvaje', title: 'Valle salvaje', category: 'Otros' }, tmdb);
  assert.equal(d.status, 'matched');
  assert.deepEqual(d.status === 'matched' && [d.type, d.result.id], ['tv', 204095]);
});

test('a long "Cine" airing searches films first', async () => {
  const { tmdb, calls } = stubTmdb([], [work(9459, 'La cena de los idiotas', { release_date: '1998-04-15' })]);
  const d = await matchBrandToTmdb({ brandKey: 'la_cena_de_los_idiotas', title: 'La cena de los idiotas', category: 'Cine', durationMinutes: 95 }, tmdb);
  assert.deepEqual(calls, ['movie:La cena de los idiotas']);
  assert.deepEqual(d.status === 'matched' && [d.type, d.result.id], ['movie', 9459]);
});

test('news, sport and religion are never searched', async () => {
  for (const category of ['Noticias', 'Deportes', 'Religión']) {
    const { tmdb, calls } = stubTmdb([work(1, 'Telediario')]);
    const d = await matchBrandToTmdb({ brandKey: 'x', title: 'Telediario', category }, tmdb);
    assert.equal(d.status, 'skipped');
    assert.deepEqual(calls, []);
  }
});

test('two works with the same title and no year are rejected as ambiguous', async () => {
  const { tmdb } = stubTmdb([work(29452, 'Heidi', { first_air_date: '1974-01-06', popularity: 12 }), work(62475, 'Heidi', { first_air_date: '2015-08-26', popularity: 9 })]);
  const d = await matchBrandToTmdb({ brandKey: 'heidi', title: 'Heidi', category: 'Infantil' }, tmdb);
  assert.equal(d.status, 'ambiguous');
});

test('the year settles two works with the same title', async () => {
  const { tmdb } = stubTmdb([work(29452, 'Heidi', { first_air_date: '1974-01-06' }), work(62475, 'Heidi', { first_air_date: '2015-08-26' })]);
  const d = await matchBrandToTmdb({ brandKey: 'heidi', title: 'Heidi', year: 2015 }, tmdb);
  assert.deepEqual(d.status === 'matched' && d.result.id, 62475);
});

test('a clearly dominant work wins over an obscure homonym', async () => {
  const { tmdb } = stubTmdb([work(2190, 'El hormiguero', { popularity: 60, vote_count: 80 }), work(999, 'El hormiguero', { popularity: 1, vote_count: 0 })]);
  const d = await matchBrandToTmdb({ brandKey: 'el_hormiguero', title: 'El hormiguero' }, tmdb);
  assert.deepEqual(d.status === 'matched' && d.result.id, 2190);
});

test('a title that only contains the brand is not a match', async () => {
  const { tmdb } = stubTmdb([work(1, 'La revuelta de los zombis')], [work(2, 'La revuelta de las mujeres')]);
  const d = await matchBrandToTmdb({ brandKey: 'la_revuelta', title: 'La revuelta', category: 'Cine' }, tmdb);
  assert.equal(d.status, 'no_match');
});

test('a short programme is never matched to a film of the same title', async () => {
  const { tmdb, calls } = stubTmdb([], [work(11378, 'Tráfico', { release_date: '1971-04-14' })]);
  const d = await matchBrandToTmdb({ brandKey: 'trafico', title: 'Trafico', category: 'Otros', durationMinutes: 25 }, tmdb);
  assert.equal(d.status, 'no_match');
  assert.deepEqual(calls, ['tv:Trafico']);
});

test('a slot that airs daily is never matched to a film', async () => {
  const { tmdb } = stubTmdb([], [work(587219, 'Alienígenas', { release_date: '2017-01-01' })]);
  const d = await matchBrandToTmdb({ brandKey: 'alienigenas', title: 'Alienígenas', category: 'Documental', durationMinutes: 90, airings: 95 }, tmdb);
  assert.equal(d.status, 'no_match');
});

test('the original title also counts as exact', async () => {
  const { tmdb } = stubTmdb([work(82728, 'Bluey', { name: 'Bluey', original_name: 'Bluey' })]);
  const d = await matchBrandToTmdb({ brandKey: 'bluey', title: 'BLUEY' }, tmdb);
  assert.deepEqual(d.status === 'matched' && d.result.id, 82728);
});
