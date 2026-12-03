import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCanonicalBrandKey, parseEpisodeTitle, planCanonicalBrands } from './canonicalBrand';

// Real EPG titles from production (tv_program_brands, 3 Dec 2026) → expected programme title.
const SPLITS: Array<[string, string]> = [
  ['Aída T6 E92 · Héroe por delincuente', 'Aída'],
  ['Brooklyn Nine-Nine T5 E10 · El fugitivo, parte 1', 'Brooklyn Nine-Nine'],
  ['El mentalista T3 E1 · Sangre nuestra, sangre ajena', 'El mentalista'],
  ['Los Simpson T35 E4', 'Los Simpson'],
  ['Bluey T2 E12 · Hotel', 'Bluey'],
  ['Mañaneros 360 T2 E141', 'Mañaneros 360'],
  ['Soko leipzig T17 E26 · Nuevo jefe - Parte 2', 'Soko leipzig'],
  ['Pocoyo T5 E49 · La gran Bea - parte 2', 'Pocoyo'],
  ['Peppa Pig T7 E12 · La casa del árbol', 'Peppa Pig'],
  ['Ley y orden: unidad de víctimas especiales T24 E3 · Muerte de un sueño', 'Ley y orden: unidad de víctimas especiales'],
  ['Cuéntame cómo pasó T22 E8 · Tiempos de cambio', 'Cuéntame cómo pasó'],
  ['Ridiculousness T30 E12', 'Ridiculousness'],
  ['Friends S05E14', 'Friends'],
  ['Expediente X 4x03', 'Expediente X'],
  ['Atrápame si puedes · Capítulo 114', 'Atrápame si puedes'],
  ['Vaya semanita · Capítulo 7', 'Vaya semanita'],
  ['Amar es para siempre Episodio 770', 'Amar es para siempre'],
  ['La que se avecina T12 E5', 'La que se avecina'],
  ['NCIS: Los Ángeles : Volver a empezar, parte 2', 'NCIS: Los Ángeles'],
  ['Pippi Calzaslargas : Pippi y los piratas (Parte 1)', 'Pippi Calzaslargas'],
];

const NO_SPLIT = [
  'La hora de La 1: La hora de la actualidad',
  'Telediario 2',
  'Saber y ganar',
  'Saber y ganar: especial',
  'La 1: Noticias',
  'Agatha Christie: Poirot',
  'Grandes viajes en tren: Dinamarca Parte 2',
  'El cambio climático - Los hechos',
  'Criaturas indefensas · (The dog lover)',
  'Aquí la Tierra',
  'T2 Trainspotting',
  '4x4 Motor',
];

for (const [title, series] of SPLITS) {
  test(`parseEpisodeTitle takes "${series}" as the programme of "${title}"`, () => {
    assert.equal(parseEpisodeTitle(title).seriesTitle, series);
  });
}

for (const title of NO_SPLIT) {
  test(`parseEpisodeTitle keeps "${title}" whole`, () => {
    assert.equal(parseEpisodeTitle(title).seriesTitle, title);
  });
}

test('parseEpisodeTitle keeps the installment as data', () => {
  assert.deepEqual(parseEpisodeTitle('Aída T6 E92 · Héroe por delincuente'), {
    seriesTitle: 'Aída', season: 6, episode: 92, episodeTitle: 'Héroe por delincuente',
  });
});

test('parseEpisodeTitle reads "(T26/27)" as a sports season, not season 26', () => {
  assert.deepEqual(parseEpisodeTitle('Liga F (T26/27): Atlético de Madrid - Badalona Women'), {
    seriesTitle: 'Liga F', episodeTitle: 'Atlético de Madrid - Badalona Women',
  });
  assert.deepEqual(parseEpisodeTitle('Manchester City TV (T26/27)'), { seriesTitle: 'Manchester City TV' });
});

test('buildCanonicalBrandKey gives every episode of a series the same key', () => {
  assert.equal(buildCanonicalBrandKey('Aída T6 E92 · Héroe por delincuente'), 'aida');
  assert.equal(buildCanonicalBrandKey('Aída T3 E1 · Otro capítulo'), 'aida');
  assert.equal(buildCanonicalBrandKey('Mañaneros 360'), 'mananeros_360');
});

test('planCanonicalBrands merges episode brands into the existing programme brand', () => {
  const plans = planCanonicalBrands([
    { brandKey: 'aida', title: 'Aída', tmdbId: 1553 },
    { brandKey: 'aida_heroe_por_delincuente', title: 'Aída T6 E92 · Héroe por delincuente' },
    { brandKey: 'aida_otro', title: 'Aída T3 E1 · Otro' },
    { brandKey: 'telediario_2', title: 'Telediario 2' },
  ]);

  assert.equal(plans.length, 1);
  const [plan] = plans;
  assert.equal(plan.canonicalKey, 'aida');
  assert.equal(plan.base.brandKey, 'aida');
  assert.equal(plan.tmdbId, 1553);
  assert.equal(plan.droppedTmdbIds, undefined);
});

test('planCanonicalBrands merges brands with different tmdbIds and keeps none of them', () => {
  const plans = planCanonicalBrands([
    { brandKey: 'fbi_a', title: 'FBI T1 E1 · Piloto', tmdbId: 80748 },
    { brandKey: 'fbi_b', title: 'FBI T2 E3 · Otro', tmdbId: 94372 },
  ]);

  assert.deepEqual(plans.map((p) => [p.canonicalKey, p.tmdbId, p.droppedTmdbIds]), [['fbi', undefined, [80748, 94372]]]);
});
