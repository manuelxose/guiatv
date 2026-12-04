import assert from 'node:assert/strict';
import test from 'node:test';
import { computeBrandIndexability, detectLanguage, spanishSynopsisChars, type BrandIndexabilityFacts } from './brandIndexability';

const ES = 'Programa de entrevistas y actualidad donde los invitados hablan con el presentador sobre los temas de la semana, '
  + 'con humor y también con debates muy animados entre los colaboradores habituales del plató, desde el lunes hasta el viernes.';

const brand = (over: Partial<BrandIndexabilityFacts> = {}): BrandIndexabilityFacts => ({
  title: 'El Hormiguero', airings30d: 20, scopes: ['national_tdt'], generic: false, workPage: false, synopses: [], ...over,
});

test('a brand linked to TMDB on a Spanish channel is indexable', () => {
  assert.deepEqual(computeBrandIndexability(brand({ tmdbId: 1 })), { indexable: true, reason: 'tmdb_linked' });
});

test('a brand with curated presenters or a summary is indexable', () => {
  assert.deepEqual(computeBrandIndexability(brand({ editorial: { presenters: ['Pablo Motos'] } })), { indexable: true, reason: 'editorial' });
  assert.deepEqual(computeBrandIndexability(brand({ editorial: { summary: 'Tertulia diaria.' } })), { indexable: true, reason: 'editorial' });
});

test('a brand with five airings and a 200-character Spanish synopsis is indexable', () => {
  assert.deepEqual(computeBrandIndexability(brand({ airings30d: 5, synopses: [ES] })), { indexable: true, reason: 'airings_and_synopsis' });
});

test('a brand with too few airings, a short synopsis, or a synopsis in another language is thin', () => {
  assert.equal(computeBrandIndexability(brand({ airings30d: 4, synopses: [ES] })).reason, 'thin');
  assert.equal(computeBrandIndexability(brand({ synopses: ['Programa de humor y entrevistas con los invitados.'] })).reason, 'thin');
  const catalan = 'Programa d\'entrevistes i actualitat amb els convidats que parlen amb el presentador sobre els temes de la setmana, '
    + 'amb humor i també amb debats molt animats entre els col·laboradors habituals del plató, de dilluns a divendres i més.';
  assert.equal(computeBrandIndexability(brand({ synopses: [catalan] })).reason, 'thin');
});

test('the gates come before any evidence: generic title, episode title, work page, no airings, foreign market', () => {
  const strong = { tmdbId: 1, editorial: { summary: 'x' }, synopses: [ES] };
  assert.equal(computeBrandIndexability(brand({ ...strong, generic: true })).reason, 'generic_title');
  assert.equal(computeBrandIndexability(brand({ ...strong, title: '[object Object]' })).reason, 'generic_title');
  assert.equal(computeBrandIndexability(brand({ ...strong, title: 'Aída T6 E92 · Héroe por delincuente' })).reason, 'episode_title');
  assert.equal(computeBrandIndexability(brand({ ...strong, title: 'T20 - Episodio 19' })).reason, 'episode_title');
  assert.equal(computeBrandIndexability(brand({ ...strong, title: 'Episodio 38' })).reason, 'episode_title');
  assert.equal(computeBrandIndexability(brand({ ...strong, film: true })).reason, 'film');
  assert.equal(computeBrandIndexability(brand({ ...strong, workPage: true })).reason, 'work_page_exists');
  assert.equal(computeBrandIndexability(brand({ ...strong, airings30d: 0 })).reason, 'no_recent_airings');
  assert.equal(computeBrandIndexability(brand({ ...strong, scopes: ['foreign', 'unknown'] })).reason, 'not_spanish_market');
});

test('one Spanish channel is enough among foreign ones', () => {
  assert.equal(computeBrandIndexability(brand({ tmdbId: 1, scopes: ['foreign', 'regional'] })).indexable, true);
});

test('language detection tells Spanish from Catalan, Galician, Basque, French and English', () => {
  assert.equal(detectLanguage(ES), 'es');
  assert.equal(detectLanguage('Els convidats parlen amb el presentador i també amb els col·laboradors.'), 'ca');
  assert.equal(detectLanguage('Os convidados falan cun presentador e tamén cos colaboradores nunha tertulia moi animada.'), 'gl');
  assert.equal(detectLanguage('Gonbidatuak aurkezlearekin hitz egiten dute eta ez dira bakarrik egon, baina hau ere izan zen.'), 'eu');
  assert.equal(detectLanguage('Les invités parlent avec le présentateur et sont dans une émission pour les jeunes.'), 'fr');
  assert.equal(detectLanguage('The guests talk with the host and their friends in this show for the whole family.'), 'en');
  assert.equal(detectLanguage('Noticias'), 'unknown');
});

test('the synopsis length counts only Spanish synopses, the longest one', () => {
  assert.equal(spanishSynopsisChars(['The guests talk with the host and their friends in this show for the whole family and more.', ES]), ES.length);
  assert.equal(spanishSynopsisChars([]), 0);
});
