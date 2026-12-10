// node --test scripts/ops/e2-blog-pruning.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanMarkdown, leadParagraphs, metaFrom, planFor, META_MAX } from './e2-blog-pruning.mjs';

test('metaFrom keeps whole sentences within 155 characters and never ends in an ellipsis', () => {
  const meta = metaFrom(['La Fórmula 1 se emite en España en exclusiva en DAZN F1. Solo algunos grandes premios se ofrecen en abierto. Este artículo ordena todas las opciones disponibles para verla, con precios, horarios y canales.']);
  assert.equal(meta, 'La Fórmula 1 se emite en España en exclusiva en DAZN F1. Solo algunos grandes premios se ofrecen en abierto.');
  assert.ok(meta.length <= META_MAX);
});

test('metaFrom cuts one long sentence at a clause boundary and closes it with a full stop', () => {
  const long = 'Descubre las mejores series de suspense para ver en las plataformas de streaming en España, con thrillers psicológicos, intriga policial y misterios que te mantendrán pegado a la pantalla hasta el final';
  const meta = metaFrom([long]);
  assert.ok(meta.length <= META_MAX, `${meta.length}`);
  assert.match(meta, /\.$/);
  assert.doesNotMatch(meta, /…|\.\.\.$/);
  assert.ok(long.startsWith(meta.slice(0, -1)), 'text is the post\'s own words');
});

test('metaFrom skips a source already cut with an ellipsis and ignores markdown', () => {
  assert.equal(metaFrom(['**Dónde ver la Vuelta** La Vuelta a España es una de las tres grande…', 'La Vuelta 2026 se puede ver en abierto en La 1 y Teledeporte, y completa en Eurosport y Max. Horarios de cada etapa.']),
    'La Vuelta 2026 se puede ver en abierto en La 1 y Teledeporte, y completa en Eurosport y Max. Horarios de cada etapa.');
});

test('cleanMarkdown turns leftover markdown into HTML and drops separator lines', () => {
  assert.equal(cleanMarkdown('<p>**¿Dónde?** En *La 1*, ver [RTVE Play](https://www.rtve.es/play/).</p>\n<p>---</p>\n---\n<p>Fin</p>'),
    '<p><strong>¿Dónde?</strong> En <em>La 1</em>, ver <a href="https://www.rtve.es/play/">RTVE Play</a>.</p>\n\n\n<p>Fin</p>');
});

test('planFor retires merged and gone posts as rejected drafts, once', () => {
  const merged = planFor({ slug: 'como-ver-la-vuelta-2026-en-tv-y-streaming-canales-y-horarios', status: 'publish', reviewState: 'approved' });
  assert.equal(merged.status, 'draft');
  assert.equal(merged.reviewState, 'rejected');
  assert.match(merged.reviewNotes, /donde-ver-la-vuelta/);
  assert.equal(planFor({ slug: 'anoche-conquiste-tebas', status: 'draft', reviewState: 'rejected' }), null);
});

test('planFor dates undated posts, marks noindex and leaves a clean post alone', () => {
  const created = new Date('2026-11-14T10:00:00Z');
  assert.deepEqual(planFor({ slug: 'motogp-en-television', status: 'publish', createdAt: created, seo: { metaDescription: 'x'.repeat(100) + '.' } }), { publishedAt: created });
  assert.deepEqual(planFor({ slug: 'la-pelicula-no-somos-parte-del', status: 'publish', publishedAt: created, seo: { metaDescription: 'Una película en rodaje.' } }), { 'seo.noindex': true });
  assert.equal(planFor({ slug: 'precios-plataformas-streaming-espana', status: 'publish', publishedAt: created, seo: { metaDescription: 'Precios.' } }), null);
  assert.equal(planFor({ slug: 'publicidad-apuestas-television-horario-permitido-espana', status: 'draft' }), null);
});

test('metaFrom cuts before a connector rather than leaving a dangling list', () => {
  const meta = metaFrom(['Dónde ver baloncesto en televisión en España: Liga Endesa, Euroliga, NBA, selección y liga femenina, con canales, plataformas, precios y opciones en abierto.']);
  assert.equal(meta, 'Dónde ver baloncesto en televisión en España: Liga Endesa, Euroliga, NBA, selección y liga femenina.');
});

test('leadParagraphs reads the opening paragraphs, not the heading that repeats the title', () => {
  assert.equal(leadParagraphs('<h1>Dónde ver la Vuelta 2026</h1><p>La Vuelta 2026 se emite en abierto en La 1 y Teledeporte, y completa en Eurosport.</p>'),
    'La Vuelta 2026 se emite en abierto en La 1 y Teledeporte, y completa en Eurosport.');
});
