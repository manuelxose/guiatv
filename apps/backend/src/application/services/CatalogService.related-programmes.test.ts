import assert from 'node:assert/strict';
import test from 'node:test';
import { CatalogService } from './CatalogService';
import { TVProgramBrandModel } from '@/infrastructure/database/models/TVProgramBrand.model';
import { MediaCatalogModel } from '@/infrastructure/database/models/MediaCatalogEntry.model';

// C3: "Programas parecidos" of a programme page, end to end over stubbed read model, brands and media.
const MEDIA = { hormiguero: '6a9b438c6c72f4cb009b3270', revuelta: '6a9b438c6c72f4cb009b3271', intermedio: '6a9b438c6c72f4cb009b3272', gh: '6a9b438c6c72f4cb009b3273', doraemon: '6a9b438c6c72f4cb009b3274' };

const row = (brandKey: string, title: string, start: string, channel: { id: string; sortOrder: number; scope: string }, category = 'Entretenimiento') => ({
  id: `${channel.id}-${brandKey}-${start}`,
  airing: { date: '20261203', start, end: start, durationMinutes: 60, liveNow: false },
  program: { brandKey, title, editorialCategory: category, genre: category, genreTags: [] },
  assets: { fallbackChain: [] },
  sourceProvenance: { schedule: [], metadata: [], assets: [] },
  timingContext: { liveNow: false },
  channel: { id: channel.id, name: channel.id, aliases: [], sourceIds: [], group: 'tdt', sortOrder: channel.sortOrder, market: { scope: channel.scope } },
});
const la1 = { id: 'la_1', sortOrder: 1, scope: 'national_tdt' };
const a3 = { id: 'antena_3', sortOrder: 2, scope: 'national_tdt' };
const t5 = { id: 'telecinco', sortOrder: 3, scope: 'national_tdt' };
const lasexta = { id: 'la_sexta', sortOrder: 6, scope: 'national_tdt' };
const copy = { id: 'canal_copia', sortOrder: 400, scope: 'foreign' };

const own = row('el_hormiguero', 'El hormiguero T21 · Mario Vaquerizo', '2026-12-03T20:45:00.000Z', a3);
const brands = [
  { brandKey: 'el_hormiguero', title: 'El hormiguero', editorialCategory: 'Entretenimiento', mediaId: MEDIA.hormiguero },
  { brandKey: 'la_revuelta', title: 'La revuelta', editorialCategory: 'Entretenimiento', mediaId: MEDIA.revuelta },
  { brandKey: 'el_intermedio', title: 'El intermedio', editorialCategory: 'Entretenimiento', mediaId: MEDIA.intermedio },
  { brandKey: 'gran_hermano', title: 'Gran hermano', editorialCategory: 'Entretenimiento', mediaId: MEDIA.gh },
  { brandKey: 'cifras_y_letras', title: 'Cifras y letras', editorialCategory: 'Entretenimiento' },
  { brandKey: 'joyas_tv', title: 'Joyas TV', editorialCategory: 'Compras' },
  { brandKey: 'first_dates', title: 'First dates', editorialCategory: 'Entretenimiento' },
  { brandKey: 'doraemon', title: 'Doraemon', editorialCategory: 'Infantil', mediaId: MEDIA.doraemon },
];
const media = [
  { _id: MEDIA.hormiguero, canonicalGenres: ['Comedia', 'Talk'] },
  { _id: MEDIA.revuelta, canonicalGenres: ['Talk'] },
  { _id: MEDIA.intermedio, canonicalGenres: ['Comedia', 'Talk'] },
  { _id: MEDIA.gh, canonicalGenres: ['Reality'] },
  { _id: MEDIA.doraemon, canonicalGenres: ['Animación', 'Comedia'] },
];

async function related(options: { window: any[]; indexable?: string[] | null; failIndexable?: boolean }) {
  const calls: any[] = [];
  const tvRead = {
    getItem: async () => ({ item: own, relatedChannelItems: [], meta: {} }),
    getAiringsAround: async (_start: string, _window: number, filter: any) => {
      calls.push(filter);
      return filter.brandKey ? [row('el_hormiguero', 'El hormiguero', '2026-12-03T20:45:00.000Z', a3)] : options.window.filter((r) => !filter.scope || r.channel.market.scope === filter.scope);
    },
  } as any;
  const indexableSlugs = options.failIndexable
    ? async () => { throw new Error('mongo down'); }
    : async () => (options.indexable === null ? null : new Set(options.indexable ?? brands.map((b) => b.title.toLowerCase().replace(/ /g, '-'))));
  const service = new CatalogService({} as any, {} as any, {} as any, { getTVProviders: async () => null } as any, {} as any, tvRead,
    undefined, undefined, undefined, undefined, indexableSlugs);
  const originals = [TVProgramBrandModel.find, MediaCatalogModel.find];
  (TVProgramBrandModel as any).find = () => ({ lean: async () => brands });
  (MediaCatalogModel as any).find = () => ({ lean: async () => media });
  try {
    return { related: (await service.getDetailEnrichment(`program:${own.id}`)).related, calls };
  } finally {
    [TVProgramBrandModel.find, MediaCatalogModel.find] = originals as any;
  }
}

const window = [
  row('el_hormiguero', 'El hormiguero', '2026-12-03T20:45:00.000Z', a3),
  row('gran_hermano', 'Gran hermano VIP', '2026-12-03T20:45:00.000Z', t5),
  row('la_revuelta', 'La revuelta', '2026-12-03T20:55:00.000Z', la1),
  row('el_intermedio', 'El intermedio', '2026-12-03T20:30:00.000Z', lasexta),
  row('cifras_y_letras', 'Cifras y letras', '2026-12-03T19:30:00.000Z', la1),
  row('first_dates', 'First dates', '2026-12-03T22:00:00.000Z', t5),
  row('joyas_tv', 'Joyas TV', '2026-12-03T20:45:00.000Z', copy, 'Compras'),
  row('doraemon', 'Doraemon', '2026-12-03T20:40:00.000Z', { id: 'boing', sortOrder: 20, scope: 'national_tdt' }, 'Infantil'),
];

test('C3: El hormiguero lists talk shows of its slot first, then entertainment, each on its programme page', async () => {
  const { related: tiles, calls } = await related({ window });
  assert.deepEqual(tiles.map((t) => [t.title, t.detailPath]), [
    ['El intermedio', '/programas/el-intermedio'],
    ['La revuelta', '/programas/la-revuelta'],
    ['Gran hermano', '/programas/gran-hermano'], // the brand's title, not the airing's ("Gran hermano VIP")
    ['Cifras y letras', '/programas/cifras-y-letras'], // same gap as First dates: La 1 before Telecinco
    ['First dates', '/programas/first-dates'],
  ]);
  assert.ok(tiles.every((t) => t.workPath === undefined));
  // The brand's own main-channel airing sets the audience; a copy on a foreign channel never enters.
  assert.deepEqual(calls, [{ brandKey: 'el_hormiguero' }, { scope: 'national_tdt' }]);
});

test('C3: only brands whose programme page is indexable are linked; fewer than 3 hides the rail', async () => {
  const { related: three } = await related({ window, indexable: ['el-intermedio', 'la-revuelta', 'cifras-y-letras'] });
  assert.deepEqual(three.map((t) => t.title), ['El intermedio', 'La revuelta', 'Cifras y letras']);
  const { related: two } = await related({ window, indexable: ['el-intermedio', 'la-revuelta'] });
  assert.deepEqual(two, []);
});

test('C3: before A8 ever ran every brand counts; a failed indexable read leaves the rail empty', async () => {
  assert.equal((await related({ window, indexable: null })).related.length, 5);
  assert.deepEqual((await related({ window, failIndexable: true })).related, []);
});
