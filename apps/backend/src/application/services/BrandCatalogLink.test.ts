import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyBrandLinksToDay, decideBrandLink, decideBrandLinks, type CatalogCandidate } from './BrandCatalogLink';

const work = (id: string, tmdbId: number, contentType: 'movie' | 'series', normalizedTitle: string, year?: string): CatalogCandidate =>
  ({ id, tmdbId, contentType, title: normalizedTitle, normalizedTitle, year });
const index = (...rows: CatalogCandidate[]) => {
  const m = new Map<string, CatalogCandidate[]>();
  for (const r of rows) m.set(r.normalizedTitle, [...(m.get(r.normalizedTitle) || []), r]);
  return m;
};

test('decideBrandLink links a series brand whose title has exactly one catalogue work', () => {
  const decision = decideBrandLink(
    { brandKey: 'valle_salvaje', title: 'Valle salvaje', normalizedTitle: 'valle salvaje', editorialCategory: 'Otros', maxDurationMinutes: 45 },
    index(work('m1', 245891, 'series', 'valle salvaje'))
  );

  assert.equal(decision.outcome, 'linked');
  assert.equal(decision.outcome === 'linked' && decision.candidate.tmdbId, 245891);
});

test('decideBrandLink refuses a title shared by two works of the expected kind', () => {
  const decision = decideBrandLink(
    { brandKey: 'mujercitas', title: 'Mujercitas', normalizedTitle: 'mujercitas', editorialCategory: 'Cine', maxDurationMinutes: 120 },
    index(work('m1', 9587, 'movie', 'mujercitas', '1994'), work('m2', 331482, 'movie', 'mujercitas', '2019'))
  );

  assert.equal(decision.outcome, 'ambiguous');
});

test('decideBrandLink refuses a short non-cinema brand whose only work is a movie', () => {
  const decision = decideBrandLink(
    { brandKey: 'el_hormiguero', title: 'El hormiguero', normalizedTitle: 'el hormiguero', editorialCategory: 'Entretenimiento', maxDurationMinutes: 50 },
    index(work('m1', 1111, 'movie', 'el hormiguero'))
  );

  assert.equal(decision.outcome, 'type_mismatch');
});

test('decideBrandLink matches through a title alias when the normalized title has no work', () => {
  const decision = decideBrandLink(
    { brandKey: 'cine_el_padrino', title: 'Cine: El padrino', normalizedTitle: 'cine el padrino', titleAliases: ['el padrino'], editorialCategory: 'Cine' },
    index(work('m1', 238, 'movie', 'el padrino'))
  );

  assert.equal(decision.outcome === 'linked' && decision.candidate.id, 'm1');
});

test('decideBrandLinks reads the catalogue once for every brand title and alias', async () => {
  const asked: string[][] = [];
  const decisions = await decideBrandLinks(
    [
      { brandKey: 'a', title: 'A', normalizedTitle: 'a', titleAliases: ['a2'] },
      { brandKey: 'b', title: 'B', normalizedTitle: 'b' },
    ],
    async (titles) => { asked.push(titles); return [work('m1', 1, 'series', 'a2')]; }
  );

  assert.deepEqual(asked, [['a', 'a2', 'b']]);
  assert.deepEqual(decisions.map((d) => d.outcome), ['linked', 'no_match']);
});

test('applyBrandLinksToDay links every airing of a brand that one airing gave a tmdbId without a mediaId', async () => {
  const { TVProgramBrandModel } = await import('@/infrastructure/database/models/TVProgramBrand.model');
  const original = TVProgramBrandModel.find;
  (TVProgramBrandModel as any).find = () => ({ lean: async () => [
    { brandKey: 'aida', tmdbId: 1032, mediaId: 'm-aida' },
    { brandKey: 'fbi', tmdbId: 32390, mediaId: 'm-fbi' },
  ] });
  try {
    const brands = new Map<string, any>([
      ['aida', { brandKey: 'aida', title: 'Aída', tmdbId: 1032 }],
      ['fbi', { brandKey: 'fbi', title: 'FBI', tmdbId: 80748 }],
    ]);
    const airings = [
      { program: { brandKey: 'aida', tmdbId: 1032 } },
      { program: { brandKey: 'aida' } },
      { program: { brandKey: 'fbi' } },
    ];
    await applyBrandLinksToDay(brands, airings);

    assert.deepEqual(airings.map((a: any) => [a.program.tmdbId, a.program.mediaId]), [[1032, undefined], [1032, 'm-aida'], [undefined, undefined]]);
  } finally {
    TVProgramBrandModel.find = original;
  }
});
