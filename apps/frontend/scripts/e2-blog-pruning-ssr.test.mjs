// E2. Build first: npm run build:ssr; then node --test scripts/e2-blog-pruning-ssr.test.mjs.
// Merged guides answer one 301 to the guide that absorbed them; retired guides answer 410; kept guides are untouched.
import test from 'node:test';
import assert from 'node:assert/strict';
import { launchSsr, startBackend } from './entity-ssr-harness.mjs';

test('E2: merged guides are 301s to their target and retired guides are 410 Gone', { timeout: 120000 }, async () => {
  const backend = await startBackend({}, {});
  const ssr = await launchSsr(backend.origin);
  try {
    const answer = async (path) => {
      const r = await fetch(`${ssr.origin}${path}`, { redirect: 'manual' });
      return [r.status, r.headers.get('location')];
    };

    assert.deepEqual(await answer('/guias/como-ver-la-vuelta-2026-en-tv-y-streaming-canales-y-horarios'),
      [301, '/guias/donde-ver-la-vuelta-2026-en-tv-y-streaming-canales-horarios-y-opcio'], ssr.logs());
    assert.deepEqual(await answer('/guias/donde-ver-deporte-gratis-en-tv-en-espana-canales-en-abierto-y-opcion'), [301, '/guias/canales-de-television-gratis']);
    assert.deepEqual(await answer('/guias/deporte-en-abierto-programacion-de-esport3-y-la-otra-semana-del-25'), [301, '/guias/programacion-deportiva-tv']);
    for (const slug of ['anoche-conquiste-tebas', 'katy-perry-the-lifetimes-tour-live-from-paris', 'harry-potter-y-la-piedra-filosofal',
      'mejores-series-de-estreno-en-septiembre-2026-no-te-las-pierdas', 'las-mejores-peliculas-que-llegan-a-las-plataformas-en-septiembre-de-2',
      'estrenos-de-cine-de-la-semana-que-ver-en-cines']) {
      assert.deepEqual(await answer(`/guias/${slug}`), [410, null], slug);
    }
    // A merge target and the Squirrel guide (kept) are neither redirected nor gone.
    for (const slug of ['canales-de-television-gratis', 'programacion-squirrel']) {
      assert.ok(![301, 410].includes((await answer(`/guias/${slug}`))[0]), slug);
    }
  } finally {
    await ssr.stop();
    await backend.stop();
  }
});
