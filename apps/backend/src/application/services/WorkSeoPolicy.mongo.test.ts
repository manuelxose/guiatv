/**
 * M09-C: the sitemap's work paths and the page's own verdict read the same rows the same way. Runs only with
 * TEST_MONGO_URI (throwaway database, dropped afterwards).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MediaCatalogModel } from '@/infrastructure/database/models/MediaCatalogEntry.model';
import { TVReadAiringModel } from '@/infrastructure/database/models/TVReadAiring.model';
import { indexableWorks, readWorkRows, readWorkSeo, sitemapWorks, workSeo } from './WorkSeoPolicy';

const mongoUri = process.env.TEST_MONGO_URI;
const SYNOPSIS = 'Una joven huérfana vive con su madrastra y sus dos hermanastras, que la tratan como a una criada. '.repeat(4);
const work = (tmdbId: number, tmdbType: 'movie' | 'tv', title: string, over: Record<string, unknown> = {}) => ({
  tmdbId, tmdbType, contentType: tmdbType === 'movie' ? 'movie' : 'series', title,
  normalizedTitle: title.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(),
  normalizedIdentity: `${tmdbType}:${tmdbId}`, synopsis: SYNOPSIS, year: '2015', runtimeMinutes: 100, posterPath: '/abc12.jpg',
  tmdbGenres: [{ id: 1, name: 'Drama' }], directors: ['Alguien'], castSummary: [], lastEnrichedAt: new Date('2026-10-01'), ...over,
});
const aired = (id: string, tmdbId: number, category: 'Cine' | 'Series', date = '20260410') => ({ id, date, program: { title: id, tmdbId, editorialCategory: category } });

test('M09-C: sitemap work paths = indexable, aired at least once (any date), in the cohort; same verdict as the page', { skip: !mongoUri }, async () => {
  await mongoose.connect(mongoUri as string, { dbName: `guiatv_test_m09c_${process.pid}` });
  try {
    await MediaCatalogModel.collection.insertMany([
      work(1, 'movie', 'Cenicienta'),
      work(2, 'tv', 'La promesa', { year: undefined, runtimeMinutes: undefined }),
      work(3, 'movie', 'La huella'), work(4, 'movie', 'La huella', { year: '1972' }),   // namesakes: never merged
      work(5, 'movie', 'Corta', { synopsis: 'Breve.' }),                                    // thin
      work(6, 'movie', 'Nunca emitida'),                                                    // no GuíaTV broadcast
      work(7, 'tv', 'Cenicienta'),                                                          // other kind, same title
      work(8, 'movie', 'Corta emitida', { synopsis: SYNOPSIS.slice(0, 200) }),              // M09-D short tier, aired
      work(9, 'tv', 'Corta inedita', { synopsis: SYNOPSIS.slice(0, 200) }),                 // M09-D short tier, never aired
    ]);
    // Old broadcasts only (March/April): the broadcast ended long ago and still counts. tmdb 7 aired as a film
    // category would not make the series eligible: the category decides the kind.
    await TVReadAiringModel.collection.insertMany([aired('a1', 1, 'Cine'), aired('a2', 2, 'Series'), aired('a3', 3, 'Cine'), aired('a4', 5, 'Cine'), aired('a5', 7, 'Cine', '20260320'),
      aired('a6', 8, 'Cine'), aired('a7', 9, 'Cine')]);   // tmdb 9 never aired as a series

    const on = (await sitemapWorks({ WORK_SEO_POLICY: 'on' } as NodeJS.ProcessEnv)).map((w) => w.path);
    assert.deepEqual(on, ['/peliculas/corta-emitida', '/peliculas/cenicienta', '/series/la-promesa'].sort());
    assert.deepEqual(await sitemapWorks({} as NodeJS.ProcessEnv), [], 'off: nothing');
    // M10-B: the related-works rail reads the same set, with each work's own identity and genres.
    const works = await indexableWorks({ WORK_SEO_POLICY: 'on' } as NodeJS.ProcessEnv);
    assert.deepEqual(works.map((w) => w.path), on);
    assert.deepEqual(works.find((w) => w.path === '/peliculas/cenicienta'),
      { kind: 'movie', tmdbId: 1, path: '/peliculas/cenicienta', title: 'Cenicienta', genreIds: [1], posterPath: '/abc12.jpg', year: '2015', rating: undefined });
    assert.deepEqual(await sitemapWorks({ WORK_SEO_POLICY: 'canary', WORK_SEO_CANARY_PERCENT: 'x' } as NodeJS.ProcessEnv), [], 'invalid canary: nothing');

    // The page's verdict on the same rows agrees with the sitemap.
    assert.equal(workSeo('movie', 'cenicienta', 1, await readWorkRows('cenicienta')).disposition, 'indexable');
    assert.equal(workSeo('movie', 'la-huella', 3, await readWorkRows('la-huella')).disposition, 'ambiguous');
    assert.equal(workSeo('movie', 'nunca-emitida', 6, await readWorkRows('nunca-emitida')).disposition, 'indexable', 'indexable page, just not a sitemap entry');

    // M09-D: the page reads the same broadcast record as the sitemap, with no current airing.
    assert.equal((await readWorkSeo('movie', 'corta-emitida', 8)).disposition, 'indexable');
    assert.equal((await readWorkSeo('series', 'corta-inedita', 9)).robots, 'noindex, follow');
    assert.equal((await readWorkSeo('movie', 'corta', 5)).robots, 'noindex, follow', 'aired but thin');
    assert.equal((await readWorkSeo('movie', 'la-huella', 3)).disposition, 'ambiguous', 'aired but ambiguous');
    // A failed broadcast read throws (the page answers 503), never a cacheable noindex; a complete work never reads it.
    const exists = TVReadAiringModel.exists;
    TVReadAiringModel.exists = (() => { throw new Error('db down'); }) as unknown as typeof exists;
    try {
      await assert.rejects(readWorkSeo('movie', 'corta-emitida', 8), /db down/);
      assert.equal((await readWorkSeo('movie', 'cenicienta', 1)).disposition, 'indexable');
    } finally { TVReadAiringModel.exists = exists; }
    // Every sitemap entry answers indexable on its page.
    for (const p of on) {
      const [, dir, slug] = p.split('/');
      const id = { 'corta-emitida': 8, cenicienta: 1, 'la-promesa': 2 }[slug]!;
      assert.equal((await readWorkSeo(dir === 'peliculas' ? 'movie' : 'series', slug, id)).disposition, 'indexable', p);
    }
  } finally {
    await mongoose.connection.dropDatabase().catch(() => undefined);
    await mongoose.disconnect();
  }
});

test('F3: a work changed when it was last enriched or last went on air, whichever is later; a future airing is not a change', { skip: !mongoUri }, async () => {
  await mongoose.connect(mongoUri as string, { dbName: `guiatv_test_f3_${process.pid}` });
  try {
    await MediaCatalogModel.collection.insertMany([
      work(1, 'movie', 'Emitida despues'), work(2, 'movie', 'Enriquecida despues'), work(3, 'movie', 'Solo futura'),
      work(1, 'tv', 'Mismo id', { lastEnrichedAt: new Date('2026-09-15') }),
    ]);
    const at = (id: string, tmdbId: number, start: string, category: 'Cine' | 'Series' = 'Cine') => ({ ...aired(id, tmdbId, category), airing: { start } });
    await TVReadAiringModel.collection.insertMany([
      at('a', 1, '2026-11-01T20:00:00.000Z'), at('b', 1, '2026-11-20T20:00:00.000Z'), at('c', 1, '2026-12-12T20:00:00.000Z'),
      at('d', 2, '2026-04-10T20:00:00.000Z'), at('e', 3, '2026-12-12T20:00:00.000Z'), at('f', 1, '2026-08-01T20:00:00.000Z', 'Series'),
    ]);

    const works = await sitemapWorks({ WORK_SEO_POLICY: 'on' } as NodeJS.ProcessEnv, new Date('2026-12-10T12:00:00Z'));

    assert.deepEqual(Object.fromEntries(works.map((w) => [w.path, w.lastChanged.toISOString().slice(0, 10)])), {
      '/peliculas/emitida-despues': '2026-11-20',
      '/peliculas/enriquecida-despues': '2026-10-01',
      '/peliculas/solo-futura': '2026-10-01',
      '/series/mismo-id': '2026-09-15',
    });
  } finally {
    await mongoose.connection.dropDatabase().catch(() => undefined);
    await mongoose.disconnect();
  }
});
