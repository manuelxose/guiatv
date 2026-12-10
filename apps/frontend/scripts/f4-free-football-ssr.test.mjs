// F4. Build first: npm run build:ssr; then node --test scripts/f4-free-football-ssr.test.mjs.
// The free football page and its iframe table render on the server; only the table may be framed, and it is never indexed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { launchSsr, startBackend } from './entity-ssr-harness.mjs';

const channel = { id: 'teledeporte', name: 'Teledeporte', path: '/canales/teledeporte', scope: 'national' };
const match = { home: 'Sevilla', away: 'Granada', competition: 'Liga F', start: '2026-12-10T17:00:00.000Z', live: false, channels: [channel] };
const data = {
  days: [{ date: '2026-12-10', matches: [match] }, { date: '2026-12-11', matches: [] }, { date: '2026-12-12', matches: [] }],
  recentDays: 28,
  channels: [{ channel, matches: 9, competitions: ['Liga F'] }],
};

async function serve(answer, check) {
  const backend = await startBackend({}, { '/v2/tv/free-football': answer });
  const ssr = await launchSsr(backend.origin);
  try {
    await check(async (path) => {
      const r = await fetch(`${ssr.origin}${path}`, { redirect: 'manual' });
      return { status: r.status, headers: r.headers, html: await r.text() };
    });
  } finally {
    await ssr.stop();
    await backend.stop();
  }
}

test('F4: the page is indexable and the table can be framed', { timeout: 180000 }, () => serve(data, async (get) => {
  const page = await get('/deportes/futbol/en-abierto');
  assert.equal(page.status, 200);
  assert.match(page.html, /<h1[^>]*>Fútbol en abierto en TV</);
  assert.match(page.html, /Sevilla - Granada/);
  assert.match(page.html, /<link rel="canonical" href="https:\/\/guiaprogramaciontv\.com\/deportes\/futbol\/en-abierto">/);
  assert.match(page.html, /<meta name="robots" content="index, follow/);
  assert.equal(page.headers.get('x-frame-options'), 'SAMEORIGIN');

  const table = await get('/embed/futbol-en-abierto');
  assert.equal(table.status, 200);
  assert.match(table.html, /Sevilla - Granada/);
  assert.match(table.headers.get('x-robots-tag'), /noindex/);
  assert.equal(table.headers.get('content-security-policy'), 'frame-ancestors *');
  assert.equal(table.headers.get('x-frame-options'), null);
}));

test('F4: an outage is a 503', { timeout: 180000 }, () => serve({ status: 500, code: 'INTERNAL' }, async (get) => {
  assert.equal((await get('/deportes/futbol/en-abierto')).status, 503);
}));
