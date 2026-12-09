import assert from 'node:assert/strict';
import test from 'node:test';
import { rankRelatedProgrammes, RelatedCandidate } from './relatedProgrammes';

const HOUR = 3_600_000;
const own = { brandKey: 'el_hormiguero', title: 'El hormiguero', genres: ['Comedia', 'Talk'], category: 'Entretenimiento' };
const c = (title: string, over: Partial<RelatedCandidate> = {}): RelatedCandidate => ({
  brandKey: title.toLowerCase().replace(/\W+/g, '_'), title, genres: [], category: 'Entretenimiento', gapMs: HOUR, sortOrder: 5, ...over,
});

test('C3 related: same editorial category required; shared TMDB genres rank first, then the closest slot, then the main channel', () => {
  const ranked = rankRelatedProgrammes(own, [
    c('Doraemon', { genres: ['Comedia', 'Animación'], category: 'Infantil', gapMs: 0 }), // shares "Comedia", but a cartoon
    c('First dates', { genres: ['Reality'], gapMs: 0 }),
    c('Late Xou', { genres: ['Talk'], gapMs: 2 * HOUR }),
    c('El intermedio', { genres: ['Comedia', 'Talk'], gapMs: HOUR }),
    c('La revuelta', { genres: ['Talk'], gapMs: HOUR, sortOrder: 1 }),
    c('Cifras y letras', { gapMs: 0 }),
    c('La casa de los retos', { gapMs: HOUR / 2, sortOrder: 9 }),
    c('Charla sin categoría', { category: undefined, genres: ['Talk'], gapMs: 3 * HOUR }), // no category: a shared genre
    c('Teletienda sin categoría', { category: undefined, gapMs: 0 }),
  ]);
  assert.deepEqual(ranked.map((r) => r.title), ['El intermedio', 'La revuelta', 'Late Xou', 'Charla sin categoría', 'First dates', 'Cifras y letras', 'La casa de los retos']);
});

test('C3 related: without TMDB genres a candidate needs the same editorial category', () => {
  const agro = { brandKey: 'agrosfera', title: 'Agrosfera', genres: [], category: 'Noticias' };
  const ranked = rankRelatedProgrammes(agro, [
    c('Telediario 1', { category: 'Noticias' }), c('Joyas TV', { category: 'Compras' }),
    c('España directo', { category: 'Noticias', genres: ['News'] }), c('Informe semanal', { category: 'Noticias' }),
  ]);
  assert.deepEqual(ranked.map((r) => r.title), ['Telediario 1', 'España directo', 'Informe semanal']);
});

test('C3 related: never the programme itself, its variants or a repeated title', () => {
  const ranked = rankRelatedProgrammes(own, [
    c('El hormiguero', { brandKey: 'otra_clave' }), c('El hormiguero 3.0'), c('Hormigas', { brandKey: 'el_hormiguero' }),
    c('El hormiguerito'), c('Zapeando'), c('Zapeando', { brandKey: 'zapeando_2' }), c('Todo es mentira'),
  ]);
  assert.deepEqual(ranked.map((r) => r.title), ['El hormiguerito', 'Zapeando', 'Todo es mentira']);
});

test('C3 related: at most 8, and nothing when fewer than 3 qualify', () => {
  const many = Array.from({ length: 12 }, (_, i) => c(`Programa ${i}`, { gapMs: i }));
  assert.equal(rankRelatedProgrammes(own, many).length, 8);
  assert.deepEqual(rankRelatedProgrammes(own, many.slice(0, 2)), []);
});
