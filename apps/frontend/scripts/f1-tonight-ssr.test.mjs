// F1. Build first: npm run build:ssr; then node --test scripts/f1-tonight-ssr.test.mjs.
// The "esta noche" pages render on the server, a page without data is a 404, an outage a 503, and a past day a 301.
import test from 'node:test';
import assert from 'node:assert/strict';
import { launchSsr, startBackend } from './entity-ssr-harness.mjs';

const day = (offset) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' })
  .format(new Date(Date.now() + offset * 86_400_000));
const today = day(0);
const main = { title: 'El hormiguero', path: '/programas/el-hormiguero', category: 'Entretenimiento', start: `${today}T20:45:00.000Z`, end: `${today}T22:00:00.000Z` };
const channel = { id: 'antena_3', name: 'Antena 3', path: '/canales/antena-3', scope: 'national', main, items: [main] };
const film = { title: 'Venom', path: '/peliculas/venom', category: 'Cine', free: true, featured: false, airings: [{ start: main.start, end: main.end, channel: 'Antena 3', channelPath: channel.path, free: true }] };

test('F1: tonight pages answer 200, 404, 503 and 301 as their data says', { timeout: 180000 }, async () => {
  const backend = await startBackend({}, {
    '/v2/tv/tonight': { date: today, channels: [channel] },
    '/v2/tv/tonight/antena-3': { date: today, channel, others: [] },
    '/v2/tv/tonight/cuatro': { status: 500, code: 'INTERNAL' },
    '/v2/tv/films': (url) => {
      const date = url.searchParams.get('date');
      return date && date !== today ? { status: 404, code: 'NOT_FOUND' } : { date: today, night: !date, films: [film], dates: [today] };
    },
  });
  const ssr = await launchSsr(backend.origin);
  try {
    const get = async (path) => {
      const r = await fetch(`${ssr.origin}${path}`, { redirect: 'manual' });
      return { status: r.status, location: r.headers.get('location'), html: await r.text() };
    };

    for (const [path, h1] of [
      ['/programacion-tv/esta-noche', 'Programación de TV esta noche: qué echan en la tele'],
      ['/canales/antena-3/esta-noche', 'Programación de Antena 3 esta noche'],
      ['/programacion-tv/peliculas/esta-noche', 'Películas esta noche en TV'],
      [`/programacion-tv/peliculas/${today}`, 'Películas en TV el '],
    ]) {
      const page = await get(path);
      assert.equal(page.status, 200, `${path}\n${ssr.logs()}`);
      assert.ok(page.html.match(/<h1[^>]*>([^<]*)/)?.[1].startsWith(h1), path);
      assert.ok(page.html.includes(`<link rel="canonical" href="https://guiaprogramaciontv.com${path}">`), path);
      assert.match(page.html, /<meta name="robots" content="index, follow/, path);
      assert.match(page.html, /"@type":"ItemList"/, path);
    }

    // F4: the widget for other sites: in the HTML, frameable, never indexed and without the rest of the evening.
    const widget = await fetch(`${ssr.origin}/embed/esta-noche`);
    const html = await widget.text();
    assert.equal(widget.status, 200);
    assert.ok(html.includes('El hormiguero'));
    assert.ok(html.includes('"items":[]'));
    assert.equal(widget.headers.get('content-security-policy'), 'frame-ancestors *');
    assert.equal(widget.headers.get('x-frame-options'), null);
    assert.ok(widget.headers.get('x-robots-tag').includes('noindex'));

    assert.equal((await get('/canales/telemadrid/esta-noche')).status, 404);
    assert.equal((await get(`/programacion-tv/peliculas/${day(9)}`)).status, 404);
    assert.equal((await get('/programacion-tv/peliculas/accion')).status, 404);
    assert.equal((await get('/canales/cuatro/esta-noche')).status, 503);

    const past = await get(`/programacion-tv/peliculas/${day(-2)}`);
    assert.deepEqual([past.status, past.location], [301, '/programacion-tv/peliculas']);
    const underscore = await get('/canales/antena_3/esta-noche');
    assert.deepEqual([underscore.status, underscore.location], [301, '/canales/antena-3/esta-noche']);
  } finally {
    await ssr.stop();
    await backend.stop();
  }
});
