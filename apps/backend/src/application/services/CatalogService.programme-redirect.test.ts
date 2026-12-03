import assert from 'node:assert/strict';
import test from 'node:test';
import { CatalogService } from './CatalogService';
import { TVProgramBrandModel } from '@/infrastructure/database/models/TVProgramBrand.model';

// B2: `/programas/<old episode slug>` → the brand A2 merged it into (legacyBrandKeys), or straight to its work page.
const airing = (title: string, extra: Record<string, unknown> = {}) => ({
  id: 'airing-1',
  program: { title, editorialCategory: 'Series', genre: 'Series', ...extra },
  airing: { start: '2026-12-03T20:00:00.000Z', end: '2026-12-03T21:00:00.000Z', durationMinutes: 60, liveNow: false },
  assets: { fallbackChain: [] },
  sourceProvenance: { schedule: [], metadata: [], assets: [] },
  timingContext: { liveNow: false },
  channel: { id: 'la_1', name: 'La 1', aliases: [], sourceIds: [], group: 'tdt' },
});

async function withBrands<T>(brands: Record<string, string>, run: () => Promise<T>): Promise<T> {
  const original = TVProgramBrandModel.findOne;
  (TVProgramBrandModel as any).findOne = (filter: { legacyBrandKeys: string }) => ({
    lean: async () => (brands[filter.legacyBrandKeys] ? { title: brands[filter.legacyBrandKeys] } : null),
  });
  try {
    return await run();
  } finally {
    TVProgramBrandModel.findOne = original;
  }
}

function catalogWith(pages: Record<string, ReturnType<typeof airing>>, workIndexable?: boolean) {
  const catalog = new CatalogService({} as any, {} as any, {} as any, {} as any, {} as any, {} as any) as any;
  catalog.programmeSlugItem = async (_text: string, slug: string) => pages[slug] ?? null;
  catalog.workPathIndexable = async () => workIndexable;
  return catalog as CatalogService;
}

test('an old episode slug redirects to its brand page', async () => {
  const catalog = catalogWith({ aida: airing('Aída') });
  const target = await withBrands({ aida_heroe_por_delincuente: 'Aída' }, () => catalog.programmeRedirect('aida-heroe-por-delincuente'));
  assert.equal(target, '/programas/aida');
});

test('an old episode slug goes straight to the work page its brand canonicalises to', async () => {
  const previous = process.env.PROGRAMME_SEO_POLICY;
  process.env.PROGRAMME_SEO_POLICY = 'on';
  try {
    const catalog = catalogWith({ fbi: airing('FBI', { tmdbId: 80748, workPath: '/series/fbi' }) }, true);
    const target = await withBrands({ fbi_piloto: 'FBI' }, () => catalog.programmeRedirect('fbi-piloto'));
    assert.equal(target, '/series/fbi');
  } finally {
    if (previous === undefined) delete process.env.PROGRAMME_SEO_POLICY;
    else process.env.PROGRAMME_SEO_POLICY = previous;
  }
});

test('no redirect when no brand merged the slug or the brand page would not load', async () => {
  const catalog = catalogWith({});
  await withBrands({ aida_otro: 'Aída' }, async () => {
    assert.equal(await catalog.programmeRedirect('nada-que-ver'), null);
    assert.equal(await catalog.programmeRedirect('aida-otro'), null);
  });
});

test('a malformed slug never reaches the database', async () => {
  const catalog = catalogWith({});
  await withBrands({}, async () => {
    (TVProgramBrandModel as any).findOne = () => assert.fail('queried');
    assert.equal(await catalog.programmeRedirect('../x'), null);
  });
});
