// B4. Build first: npm run build:ssr; then node --test scripts/b4-redirects-ssr.test.mjs.
// Case variants of channel and programme slugs and the standings hub answer one 301 to their canonical URL.
import test from 'node:test';
import assert from 'node:assert/strict';
import { launchSsr, startBackend } from './entity-ssr-harness.mjs';

test('B4: uppercase slugs and the standings hub are 301s to their canonical URL', { timeout: 120000 }, async () => {
  const backend = await startBackend({}, {});
  const ssr = await launchSsr(backend.origin);
  try {
    const location = async (path) => {
      const r = await fetch(`${ssr.origin}${path}`, { redirect: 'manual' });
      return [r.status, r.headers.get('location')];
    };

    assert.deepEqual(await location('/canales/La-Sexta'), [301, '/canales/la-sexta'], ssr.logs());
    assert.deepEqual(await location('/canales/La_Sexta?dia=manana'), [301, '/canales/la-sexta?dia=manana']);
    assert.deepEqual(await location('/programas/El-Senor-de-los-Anillos'), [301, '/programas/el-senor-de-los-anillos']);
    assert.deepEqual(await location('/deportes/futbol/clasificaciones'), [301, '/deportes/futbol/clasificaciones/laliga']);
    // Canonical lowercase slugs are untouched.
    assert.notEqual((await location('/canales/la-sexta'))[0], 301);
  } finally {
    await ssr.stop();
    await backend.stop();
  }
});
