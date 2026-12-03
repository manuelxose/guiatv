// B2: node --test scripts/ssr-programme-redirect.test.mjs (no build needed).
import test from 'node:test';
import assert from 'node:assert/strict';
import { programmeRedirectTarget } from './ssr-programme-redirect.mjs';

const page = (canonical) => `<html><head><link rel="canonical" href="https://guiaprogramaciontv.com${canonical}"></head></html>`;
const noLookup = async () => assert.fail('a live page must not call the API');

test('a programme page whose canonical is its work page redirects there', async () => {
  const target = await programmeRedirectTarget({ path: '/programas/el-coloso-en-llamas', statusCode: 200, html: page('/peliculas/el-coloso-en-llamas'), lookup: noLookup });
  assert.equal(target, '/peliculas/el-coloso-en-llamas');
});

test('a programme page that is its own canonical is served', async () => {
  assert.equal(await programmeRedirectTarget({ path: '/programas/aida', statusCode: 200, html: page('/programas/aida'), lookup: noLookup }), null);
});

test('a dead episode slug redirects to the brand the API names', async () => {
  const target = await programmeRedirectTarget({ path: '/programas/aida-heroe-por-delincuente', statusCode: 404, html: '', lookup: async (slug) => (slug === 'aida-heroe-por-delincuente' ? '/programas/aida' : null) });
  assert.equal(target, '/programas/aida');
});

test('a noindex page under a merged episode slug redirects to the brand', async () => {
  const html = `<meta name="robots" content="noindex, follow">${page('/programas/rosalinda-t1-e3')}`;
  const target = await programmeRedirectTarget({ path: '/programas/rosalinda-t1-e3', statusCode: 200, html, lookup: async () => '/programas/rosalinda' });
  assert.equal(target, '/programas/rosalinda');
});

test('a noindex page that no brand merged is served', async () => {
  const html = `<meta name="robots" content="noindex, follow">${page('/programas/the-regime')}`;
  assert.equal(await programmeRedirectTarget({ path: '/programas/the-regime', statusCode: 200, html, lookup: async () => null }), null);
});

test('a dead slug without a merged brand stays 404', async () => {
  assert.equal(await programmeRedirectTarget({ path: '/programas/nada', statusCode: 404, html: '', lookup: async () => null }), null);
});

test('an off-site, looping or failing lookup never redirects', async () => {
  const at = (lookup) => programmeRedirectTarget({ path: '/programas/x', statusCode: 404, html: '', lookup });
  assert.equal(await at(async () => '//evil.example/x'), null);
  assert.equal(await at(async () => '/programas/x'), null);
  assert.equal(await at(async () => { throw new Error('down'); }), null);
});

test('other routes and server errors are untouched', async () => {
  assert.equal(await programmeRedirectTarget({ path: '/peliculas/x', statusCode: 404, html: '', lookup: noLookup }), null);
  assert.equal(await programmeRedirectTarget({ path: '/programas/x', statusCode: 503, html: '', lookup: noLookup }), null);
});
