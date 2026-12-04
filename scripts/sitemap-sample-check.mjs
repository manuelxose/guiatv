#!/usr/bin/env node
/**
 * B1: fetches a sitemap, requests a random sample of its URLs and reports every status that is not 200.
 *   node scripts/sitemap-sample-check.mjs [https://guiaprogramaciontv.com/sitemap-programs.xml] [--sample=50]
 *   node scripts/sitemap-sample-check.mjs --self-check
 * Exit 1 when any sampled URL does not answer 200 (redirects are not followed: a 301 in a sitemap is a defect).
 */
import assert from 'node:assert/strict';

export const parseLocs = (xml) => [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1].replace(/&amp;/g, '&'));

export function pick(items, n, random = Math.random) {
  const pool = [...items];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, n);
}

async function main() {
  if (process.argv.includes('--self-check')) {
    assert.deepEqual(parseLocs('<url><loc>https://x.es/a?b=1&amp;c=2</loc></url><url><loc> https://x.es/b </loc></url>'), ['https://x.es/a?b=1&c=2', 'https://x.es/b']);
    assert.equal(new Set(pick([1, 2, 3, 4], 3)).size, 3);
    console.log('self-check ok');
    return;
  }
  const url = process.argv.slice(2).find((a) => !a.startsWith('--')) ?? 'https://guiaprogramaciontv.com/sitemap-programs.xml';
  const n = Number(process.argv.find((a) => a.startsWith('--sample='))?.split('=')[1]) || 50;
  const res = await fetch(url, { signal: AbortSignal.timeout(180_000) });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  const locs = parseLocs(await res.text());
  const sample = pick(locs, n);
  const bad = [];
  for (const loc of sample) {
    const r = await fetch(loc, { redirect: 'manual', signal: AbortSignal.timeout(30_000) }).catch((e) => ({ status: `error ${e.message}` }));
    if (r.status !== 200) bad.push({ loc, status: r.status, location: r.headers?.get?.('location') ?? undefined });
  }
  console.log(JSON.stringify({ sitemap: url, urls: locs.length, sampled: sample.length, not200: bad.length, bad }, null, 1));
  if (bad.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
