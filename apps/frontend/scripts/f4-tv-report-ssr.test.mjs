// F4. Build first: npm run build:ssr; then node --test scripts/f4-tv-report-ssr.test.mjs.
// The monthly report renders on the server with its figures and its CSV; a month without a report is a 404.
import test from 'node:test';
import assert from 'node:assert/strict';
import { launchSsr, startBackend } from './entity-ssr-harness.mjs';

test('F4: a published report answers 200 with its data, any other month 404', { timeout: 180000 }, async () => {
  const backend = await startBackend({}, {});
  const ssr = await launchSsr(backend.origin);
  try {
    const path = '/informes/tdt/2026-11';
    const page = await fetch(`${ssr.origin}${path}`);
    const html = await page.text();
    assert.equal(page.status, 200, ssr.logs());
    assert.match(html, /<h1[^>]*>Lo más programado en la TDT en noviembre de 2026/);
    assert.ok(html.includes(`<link rel="canonical" href="https://guiaprogramaciontv.com${path}">`));
    assert.match(html, /<meta name="robots" content="index, follow/);
    assert.match(html, /"@type":"Dataset"/);
    assert.match(html, /href="\/series\/big-bang"/);

    const csv = await fetch(`${ssr.origin}/assets/informes/tdt-2026-11.csv`);
    assert.equal(csv.status, 200);
    assert.match(await csv.text(), /Series,1,La que se avecina,238,417/);

    for (const missing of ['/informes/tdt/2026-10', '/informes/tdt/noviembre', '/informes']) {
      assert.equal((await fetch(`${ssr.origin}${missing}`)).status, 404, missing);
    }
  } finally {
    await ssr.stop();
    await backend.stop();
  }
});
