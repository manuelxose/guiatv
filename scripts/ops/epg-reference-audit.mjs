#!/usr/bin/env node
/**
 * EPG correctness standard: compares the grid GuíaTV publishes today with a reference listing of the broadcasters'
 * real schedule (tvguia.es mobile grid, from now to midnight), channel by channel.
 *
 * A reference programme matches when we publish an airing on that channel starting within ±3 minutes. Reports the
 * match % per channel and overall; exits 1 when the overall % is below the threshold, or any channel drops under
 * the per-channel floor, so a sync that lets a wrong feed win (or leaves holes) fails loudly.
 *
 *   node scripts/ops/epg-reference-audit.mjs [--base https://guiaprogramaciontv.com] [--min 85] [--channel-min 50]
 *
 * Read-only: one GET to each site. Reference data is used to check ours, never copied into the guide.
 */
const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : fallback;
};
const BASE = arg('base', 'https://guiaprogramaciontv.com');
const MIN = Number(arg('min', 85));
const CHANNEL_MIN = Number(arg('channel-min', 50));
const TOLERANCE_MS = 3 * 60_000;
const UA = { 'user-agent': 'Mozilla/5.0 (compatible; guiatv-epg-audit)' };

const norm = (value) =>
  String(value || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '').replace(/^mplus/, 'm');

/** Madrid wall clock (year, month, day, hh, mm) → epoch ms, DST-correct. */
function madridToEpoch(y, mo, d, hh, mm) {
  const guess = Date.UTC(y, mo - 1, d, hh, mm);
  const offset = (at) => {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
        .formatToParts(at).map((p) => [p.type, p.value])
    );
    return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute) - at;
  };
  return guess - offset(guess);
}

export function parseReference(html, year) {
  const channels = {};
  for (const block of html.split("<div id='channel-").slice(1)) {
    const name = (block.match(/alt="([^"]+)"/) || [])[1];
    if (!name) continue;
    // Each programme links /television/tv-serie-cine3/<x>/<x>/<month>/<day>/<hh>/<mm>/<channel>.
    channels[name] = [...block.matchAll(/tv-serie-cine3\/\d+\/\d+\/(\d+)\/(\d+)\/(\d+)\/(\d+)\/\d+"/g)].map((m) =>
      madridToEpoch(year, +m[1], +m[2], +m[3], +m[4])
    );
  }
  return channels;
}

export function score(reference, published, now) {
  const rows = [];
  for (const [name, refStarts] of Object.entries(reference)) {
    const ours = published.get(norm(name));
    // The first entry of each row is the programme already on air: its start may be hours back, outside our view.
    const expected = refStarts.filter((start) => start >= now);
    if (!ours || !expected.length) continue;
    const hit = expected.filter((start) => ours.some((s) => Math.abs(s - start) <= TOLERANCE_MS)).length;
    rows.push({ name, expected: expected.length, pct: Math.round((100 * hit) / expected.length) });
  }
  return rows;
}

async function main() {
  const now = Date.now();
  const year = new Date().getUTCFullYear();
  const [html, api] = await Promise.all([
    fetch('https://www.tvguia.es/mobile/programacion-tv', { headers: UA }).then((r) => r.text()),
    fetch(`${BASE}/v2/tv/read/schedule?date=today&itemsPerChannel=192&fields=grid`, { headers: UA }).then((r) => r.json()),
  ]);
  const published = new Map();
  for (const entry of api.data?.channels || []) {
    const starts = entry.items.map((item) => Date.parse(item.airing.start));
    for (const key of [entry.channel?.name, entry.channel?.id]) if (key) published.set(norm(key), starts);
  }
  const reference = parseReference(html, year);
  const rows = score(reference, published, now);
  const unmatched = Object.keys(reference).filter((name) => !published.has(norm(name)));
  if (!rows.length) {
    console.error('No channel could be compared: the reference page or our API changed shape.');
    process.exit(2);
  }

  const overall = Math.round(rows.reduce((sum, row) => sum + row.pct, 0) / rows.length);
  const failing = rows.filter((row) => row.pct < CHANNEL_MIN).sort((a, b) => a.pct - b.pct);
  console.log(`EPG reference audit · ${rows.length} channels compared · overall ${overall}% (min ${MIN}%)`);
  if (failing.length) {
    console.log(`\nUnder ${CHANNEL_MIN}%:`);
    for (const row of failing) console.log(`  ${row.pct.toString().padStart(3)}%  ${row.name} (${row.expected} programmes)`);
  }
  if (unmatched.length) console.log(`\nNot in our guide by name (${unmatched.length}): ${unmatched.join(', ')}`);
  process.exit(overall >= MIN && !failing.length ? 0 : 1);
}

if (process.argv[1]?.endsWith('epg-reference-audit.mjs')) {
  main().catch((error) => {
    console.error(error);
    process.exit(2);
  });
}
