#!/usr/bin/env node
// Weekly SEO tracking report (roadmap G1): GSC last 7 days vs the 7 before + read-only DB snapshot.
//   node scripts/ops/seo-weekly.mjs [outDir]
// Needs GOOGLE_APPLICATION_CREDENTIALS (service account) and `ssh contabo`. Never prints credentials.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_OUT = 'C:/Users/Admin/Documents/workspace/guiatv/guiaprogramaciontv.com-audit/weekly';
const SITE = 'sc-domain:guiaprogramaciontv.com';
const HOUR_QUERY = /a qu[eé] hora (empieza|es|echan)/i;

// Same grouping as guiaprogramaciontv.com-audit/scripts/gsc-loss.js, so baselines compare.
export function template(url) {
  const p = new URL(url).pathname;
  if (p === '/') return 'home';
  const m = p.match(/^\/(contenido\/program|contenido|programas|peliculas|series|canales|deportes\/futbol|deportes|guias|blog|plataformas|programacion-tv)/);
  return m ? m[1] : p.split('/')[1] || 'other';
}

// rows: GSC rows with keys [page, ...]. Pages counted once even when the query dimension splits them.
export function aggregateByTemplate(rows) {
  const out = {};
  for (const r of rows) {
    const t = template(r.keys[0]);
    const a = (out[t] ||= { pages: new Set(), clicks: 0, impressions: 0, posW: 0 });
    a.pages.add(r.keys[0]);
    a.clicks += r.clicks;
    a.impressions += r.impressions;
    a.posW += r.position * r.impressions;
  }
  return Object.fromEntries(Object.entries(out).map(([t, a]) => [t, {
    pages: a.pages.size, clicks: a.clicks, impressions: a.impressions,
    position: a.impressions ? +(a.posW / a.impressions).toFixed(1) : null,
  }]));
}

export function summarize(rows) {
  let clicks = 0, impressions = 0, posW = 0;
  for (const r of rows) { clicks += r.clicks; impressions += r.impressions; posW += r.position * r.impressions; }
  return { clicks, impressions, ctr: impressions ? +(100 * clicks / impressions).toFixed(2) : null, position: impressions ? +(posW / impressions).toFixed(1) : null };
}

async function token() {
  const key = JSON.parse(fs.readFileSync(process.env.GOOGLE_APPLICATION_CREDENTIALS, 'utf8'));
  const n = Math.floor(Date.now() / 1e3), b = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const u = b({ alg: 'RS256', typ: 'JWT' }) + '.' + b({ iss: key.client_email, scope: 'https://www.googleapis.com/auth/webmasters.readonly', aud: 'https://oauth2.googleapis.com/token', iat: n, exp: n + 3600 });
  const s = crypto.sign('RSA-SHA256', Buffer.from(u), key.private_key).toString('base64url');
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=' + u + '.' + s });
  const j = await r.json();
  if (!j.access_token) throw new Error(`GSC token request failed (HTTP ${r.status})`);
  return j.access_token;
}

async function gsc(auth, startDate, endDate, dimensions) {
  const rows = [];
  for (let startRow = 0; ; startRow += 25000) {
    const r = await fetch(`https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(SITE)}/searchAnalytics/query`, {
      method: 'POST', headers: { authorization: 'Bearer ' + auth, 'content-type': 'application/json' },
      body: JSON.stringify({ startDate, endDate, dimensions, rowLimit: 25000, startRow, dataState: 'all' }),
    });
    if (!r.ok) throw new Error(`GSC query failed (HTTP ${r.status})`);
    const batch = (await r.json()).rows || [];
    rows.push(...batch);
    if (batch.length < 25000) return rows;
  }
}

const day = (d, offset) => new Date(d.getTime() + offset * 864e5).toISOString().slice(0, 10);
const fmt = (v) => (v === null || v === undefined ? '—' : v);
const delta = (a, b) => (typeof a === 'number' && typeof b === 'number' ? `${a} (${a - b >= 0 ? '+' : ''}${+(a - b).toFixed(1)})` : fmt(a));

function topMovers(cur, prev) {
  const impr = (rows) => { const m = new Map(); for (const r of rows) m.set(r.keys[0], (m.get(r.keys[0]) || 0) + r.impressions); return m; };
  const c = impr(cur), p = impr(prev);
  const diff = [...new Set([...c.keys(), ...p.keys()])].map((u) => ({ path: new URL(u).pathname, cur: c.get(u) || 0, prev: p.get(u) || 0, d: (c.get(u) || 0) - (p.get(u) || 0) }));
  diff.sort((x, y) => y.d - x.d);
  return { winners: diff.slice(0, 20).filter((x) => x.d > 0), losers: diff.slice(-20).reverse().filter((x) => x.d < 0) };
}

function render({ windows, byT, prevByT, hour, prevHour, movers, db, prevDb }) {
  const L = [];
  L.push(`# SEO weekly — ${windows.cur[1]}`, '', `GSC window ${windows.cur[0]} → ${windows.cur[1]} vs ${windows.prev[0]} → ${windows.prev[1]} (dataState all). Delta in brackets vs the previous week; DB delta vs the previous report.`, '');
  L.push('## Search Console by template', '', '| Template | Pages w/ impr | Clicks | Impressions | Avg position |', '|---|---|---|---|---|');
  for (const t of Object.keys({ ...prevByT, ...byT }).sort((a, b) => (byT[b]?.impressions || 0) - (byT[a]?.impressions || 0))) {
    const c = byT[t] || {}, p = prevByT[t] || {};
    L.push(`| ${t} | ${delta(c.pages ?? 0, p.pages ?? 0)} | ${delta(c.clicks ?? 0, p.clicks ?? 0)} | ${delta(c.impressions ?? 0, p.impressions ?? 0)} | ${delta(c.position ?? null, p.position ?? null)} |`);
  }
  L.push('', '## "a qué hora empieza/es/echan" queries', '', '| | Clicks | Impressions | CTR % | Avg position |', '|---|---|---|---|---|');
  L.push(`| This week | ${hour.clicks} | ${hour.impressions} | ${fmt(hour.ctr)} | ${fmt(hour.position)} |`, `| Previous | ${prevHour.clicks} | ${prevHour.impressions} | ${fmt(prevHour.ctr)} | ${fmt(prevHour.position)} |`);
  for (const [title, list] of [['Top winning pages (impressions)', movers.winners], ['Top losing pages (impressions)', movers.losers]]) {
    L.push('', `## ${title}`, '', '| Path | Prev | Now | Δ |', '|---|---|---|---|');
    for (const m of list) L.push(`| ${m.path} | ${m.prev} | ${m.cur} | ${m.d > 0 ? '+' : ''}${m.d} |`);
  }
  const pd = prevDb || {};
  const pct = (r) => (r.airings ? +(100 * r.tmdb / r.airings).toFixed(1) : null);
  L.push('', `## Database (airings ${db.window.from}–${db.window.to})`, '', '| Indicator | Value |', '|---|---|');
  for (const [k, label] of [['brandsTotal', 'Brands'], ['brandsIndexable', 'Brands indexable=true'], ['brandsOwnImage', 'Brands with image on our domain'], ['brandsEpisodeLike', 'Episode-like brands'], ['channelsActive', 'Active channels'], ['channelsScopeUnknown', 'Active channels with market.scope unknown/missing']]) {
    L.push(`| ${label} | ${pd[k] === undefined ? db[k] : delta(db[k], pd[k])} |`);
  }
  for (const [k, label] of [['tmdbByGroup', 'channel.group'], ['tmdbByCategory', 'program.editorialCategory']]) {
    const prev = new Map((pd[k] || []).map((r) => [r.key, pct(r)]));
    L.push('', `### TMDB coverage of airings by ${label}`, '', '| Key | Airings | With tmdbId | % |', '|---|---|---|---|');
    for (const r of db[k]) L.push(`| ${fmt(r.key)} | ${r.airings} | ${r.tmdb} | ${prev.has(r.key) ? delta(pct(r), prev.get(r.key)) : fmt(pct(r))} |`);
  }
  return L.join('\n') + '\n';
}

async function main() {
  const outDir = process.argv[2] || DEFAULT_OUT;
  const end = new Date(Date.now() - 864e5); // GSC data lags; yesterday is the last (partial) day with dataState all.
  const windows = { cur: [day(end, -6), day(end, 0)], prev: [day(end, -13), day(end, -7)] };
  const auth = await token();
  const [cur, prev] = await Promise.all([gsc(auth, ...windows.cur, ['page', 'query']), gsc(auth, ...windows.prev, ['page', 'query'])]);
  // Page-only queries keep anonymised-query impressions, so template totals match GSC's page report.
  const [curP, prevP] = await Promise.all([gsc(auth, ...windows.cur, ['page']), gsc(auth, ...windows.prev, ['page'])]);
  const isHour = (r) => HOUR_QUERY.test(r.keys[1]);
  const db = JSON.parse(execFileSync('ssh', ['contabo', 'bash -s'], { input: fs.readFileSync(path.join(HERE, 'seo-weekly-db.sh')), encoding: 'utf8', maxBuffer: 16e6 }).trim().split('\n').pop());
  fs.mkdirSync(outDir, { recursive: true });
  const name = `${windows.cur[1]}.md`;
  const previous = fs.readdirSync(outDir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f) && f < `${windows.cur[1]}.json`).sort().pop();
  const prevDb = previous ? JSON.parse(fs.readFileSync(path.join(outDir, previous), 'utf8')).db : null;
  const md = render({ windows, byT: aggregateByTemplate(curP), prevByT: aggregateByTemplate(prevP), hour: summarize(cur.filter(isHour)), prevHour: summarize(prev.filter(isHour)), movers: topMovers(curP, prevP), db, prevDb });
  fs.writeFileSync(path.join(outDir, name), md);
  fs.writeFileSync(path.join(outDir, `${windows.cur[1]}.json`), JSON.stringify({ windows, byTemplate: aggregateByTemplate(curP), db }, null, 1));
  console.log(`Wrote ${path.join(outDir, name)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error('seo-weekly failed:', e.message); process.exit(1); });
}
