import assert from 'node:assert/strict';
import test from 'node:test';
import { programmeCanonicalSlug, programmeDisposition, programmePolicyApplies, programmeSeo } from './ProgrammeSeoPolicy';

const ON = { PROGRAMME_SEO_POLICY: 'on' } as NodeJS.ProcessEnv;
const OFF = {} as NodeJS.ProcessEnv;
const LONG = 'Una historia de amistad y venganza en la Roma imperial, con batallas en el Coliseo y un general que lo pierde todo antes de volver.';

test('verified movie and series twins declare their work page; nothing else is merged', () => {
  assert.deepEqual(programmeSeo('gladiator', { title: 'Gladiator', tmdbId: 98, workPath: '/peliculas/gladiator' }, ON),
    { disposition: 'work', applied: true, canonicalPath: '/peliculas/gladiator' });
  assert.equal(programmeSeo('la-promesa', { title: 'La promesa', tmdbId: 7, workPath: '/series/la-promesa' }, ON).canonicalPath, '/series/la-promesa');
  // Same title, different work (remake, another year): only the verified workPath counts, never the title.
  assert.equal(programmeSeo('la-momia', { title: 'La momia', tmdbId: 564, workPath: '/peliculas/la-momia-1999' }, ON).canonicalPath, '/peliculas/la-momia-1999');
  // A TMDB id the M10 gate did not verify: isolated, no target guessed, and (M10-B) out of the index like an unproven work.
  assert.deepEqual(programmeSeo('furia', { title: 'Furia', tmdbId: 228150 }, ON), { disposition: 'ambiguous', applied: true, canonicalPath: '/programas/furia', robots: 'noindex, follow' });
});

test('invalid work metadata never becomes a canonical target', () => {
  for (const workPath of ['https://example.com/peliculas/x', '/peliculas/../admin', '/programas/x', '/peliculas/X', '/peliculas/']) {
    const seo = programmeSeo('x', { title: 'X', tmdbId: 1, workPath }, ON);
    assert.equal(seo.disposition, 'ambiguous', workPath);
    assert.equal(seo.canonicalPath, '/programas/x', workPath);
    assert.equal(seo.robots, 'noindex, follow', workPath);
  }
});

test('an episode airing is noindex at its own slug, but the work slug of the same airing is the series page', () => {
  const airing = { title: 'Fallen T1 E3', tmdbId: 5, workPath: '/series/fallen', synopsis: LONG };
  assert.deepEqual(programmeSeo('fallen-t1-e3', airing, ON), { disposition: 'episode', applied: true, canonicalPath: '/programas/fallen-t1-e3', robots: 'noindex, follow' });
  assert.equal(programmeSeo('fallen', airing, ON).canonicalPath, '/series/fallen');
  assert.equal(programmeDisposition('episodio-812', { title: 'Episodio 812', synopsis: LONG }), 'episode');
});

test('a programme without TMDB identity is standalone only with a description of its own', () => {
  assert.equal(programmeDisposition('desmontando-la-ciudad', { title: 'Desmontando la ciudad', synopsis: LONG }), 'standalone');
  assert.equal(programmeSeo('creadoras', { title: 'Creadoras', synopsis: 'sin descripción.' }, ON).robots, 'noindex, follow');
  assert.equal(programmeSeo('el-escenario', { title: 'El escenario', synopsis: 'Programación Alacantí TV.' }, ON).disposition, 'thin');
  assert.equal(programmeSeo('el-escenario', { title: 'El escenario' }, ON).disposition, 'thin');
});

test('accented titles: the legacy slug maps to the folded one; other slugs are already canonical', () => {
  assert.equal(programmeCanonicalSlug('el-ltimo-sol', 'El último sol'), 'el-ultimo-sol');
  assert.equal(programmeCanonicalSlug('el-ultimo-sol', 'El último sol'), 'el-ultimo-sol');
  assert.equal(programmeCanonicalSlug('espaa-directo', 'España directo'), 'espana-directo');
  assert.equal(programmeCanonicalSlug('com-si-fos-ahir', 'Com si fos ahir'), 'com-si-fos-ahir');
  assert.equal(programmeCanonicalSlug('aqu-non-hai-quen-viva', 'Aquí non hai quen viva'), 'aqui-non-hai-quen-viva');
  // Unicode: precomposed (NFC) and decomposed (NFD) spellings of one title give one canonical slug.
  assert.equal(programmeSeo('ms-all', { title: 'Más allá' }, OFF).canonicalPath, '/programas/mas-alla');
  assert.equal(programmeSeo('mas-alla', { title: 'Más allá' }, OFF).canonicalPath, '/programas/mas-alla');
  // Collision: "Papá" and "Papa" fold to one slug; the canonical is deterministic, the resolver picks the row.
  assert.equal(programmeCanonicalSlug('pap', 'Papá'), 'papa');
  assert.equal(programmeCanonicalSlug('papa', 'Papa'), 'papa');
});

test('off: only the folded canonical changes; no work canonical, no noindex', () => {
  assert.deepEqual(programmeSeo('gladiator', { title: 'Gladiator', tmdbId: 98, workPath: '/peliculas/gladiator' }, OFF),
    { disposition: 'work', applied: false, canonicalPath: '/programas/gladiator' });
  assert.equal(programmeSeo('fallen-t1-e3', { title: 'Fallen T1 E3' }, OFF).robots, undefined);
  assert.equal(programmeSeo('creadoras', { title: 'Creadoras' }, { PROGRAMME_SEO_POLICY: 'yes' } as NodeJS.ProcessEnv).applied, false);
});

test('canary: a stable cohort of slugs; an invalid percentage applies nowhere', () => {
  const slugs = Array.from({ length: 2000 }, (_, i) => `programa-${i}`);
  const at = (percent: string) => slugs.filter((s) => programmePolicyApplies(s, { PROGRAMME_SEO_POLICY: 'canary', PROGRAMME_SEO_CANARY_PERCENT: percent } as NodeJS.ProcessEnv));
  const ten = at('10');
  assert.ok(ten.length > 120 && ten.length < 280, `10% cohort size ${ten.length}`);
  assert.deepEqual(at('10'), ten, 'deterministic');
  assert.ok(ten.every((s) => at('25').includes(s)), 'a wider cohort contains the narrower one');
  assert.equal(at('100').length, slugs.length);
  for (const bad of ['0', '101', '5.5', '', 'x']) assert.equal(at(bad).length, 0, bad);
});

test('M10-B: an unverified TMDB identity never yields two indexable representations of one record', () => {
  // `/programas/modern-family` carries TMDB 1421 from a title search, without the stored link the M10 gate needs
  // (no `workPath`), while `/series/modern-family` is the indexable work page of 1421. No canonical is asserted between
  // them (identity unproven); the programme page leaves the index and keeps its schedule and links (`follow`).
  const seo = programmeSeo('modern-family', { title: 'Modern Family', tmdbId: 1421 }, ON);
  assert.deepEqual(seo, { disposition: 'ambiguous', applied: true, canonicalPath: '/programas/modern-family', robots: 'noindex, follow' });
  // The same airing once verified is a canonical twin, never noindex + canonical at once.
  assert.deepEqual(programmeSeo('modern-family', { title: 'Modern Family', tmdbId: 1421, workPath: '/series/modern-family', workIndexable: true }, ON),
    { disposition: 'work', applied: true, canonicalPath: '/series/modern-family' });
  // Indexed under its own URL <=> sitemap candidate (standalone): every other disposition is canonicalised or noindex.
  const cases = [
    { slug: 'modern-family', page: { title: 'Modern Family', tmdbId: 1421 } },
    { slug: 'fallen-t1-e3', page: { title: 'Fallen T1 E3', tmdbId: 5, workPath: '/series/fallen' } },
    { slug: 'creadoras', page: { title: 'Creadoras' } },
    { slug: 'desmontando-la-ciudad', page: { title: 'Desmontando la ciudad', synopsis: LONG } },
    { slug: 'gladiator', page: { title: 'Gladiator', tmdbId: 98, workPath: '/peliculas/gladiator', workIndexable: false } },
    { slug: 'gladiator', page: { title: 'Gladiator', tmdbId: 98, workPath: '/peliculas/gladiator', workIndexable: true } },
  ];
  for (const { slug, page } of cases) {
    const s = programmeSeo(slug, page, ON);
    const selfIndexed = !s.robots && s.canonicalPath === `/programas/${slug}`;
    assert.equal(selfIndexed, s.disposition === 'standalone', `${slug}: ${s.disposition}`);
  }
  // Policy off: pre-M09-B signals, nothing changes.
  assert.equal(programmeSeo('modern-family', { title: 'Modern Family', tmdbId: 1421 }, OFF).robots, undefined);
});

test('B3: a standalone page of a brand A8 stored as not indexable is noindex, follow at its own canonical; no flag = indexable', () => {
  const page = { title: 'Desmontando la ciudad', synopsis: LONG };
  assert.deepEqual(programmeSeo('desmontando-la-ciudad', { ...page, brandIndexable: false }, ON),
    { disposition: 'standalone', applied: true, canonicalPath: '/programas/desmontando-la-ciudad', robots: 'noindex, follow', indexable: false });
  assert.deepEqual(programmeSeo('desmontando-la-ciudad', { ...page, brandIndexable: true }, ON),
    { disposition: 'standalone', applied: true, canonicalPath: '/programas/desmontando-la-ciudad', indexable: true });
  assert.deepEqual(programmeSeo('desmontando-la-ciudad', page, ON), { disposition: 'standalone', applied: true, canonicalPath: '/programas/desmontando-la-ciudad' });
  // Policy off: the flag changes nothing; a work twin keeps its work canonical whatever the brand flag says.
  assert.equal(programmeSeo('desmontando-la-ciudad', { ...page, brandIndexable: false }, OFF).robots, undefined);
  assert.equal(programmeSeo('gladiator', { title: 'Gladiator', tmdbId: 98, workPath: '/peliculas/gladiator', brandIndexable: false }, ON).canonicalPath, '/peliculas/gladiator');
});
