/**
 * Roadmap A6: the editorial record of every programme brand airing on Spanish channels (curation targets the ones TMDB
 * does not cover).
 *   node dist/scripts/programme-editorial.js --top100 out.csv    (lists the 100 busiest national/regional brands with no
 *                                                                  TMDB id; adds missing ones to the seed file, empty)
 *   node dist/scripts/programme-editorial.js --dry-run            (computes every record, no writes)
 *   node dist/scripts/programme-editorial.js                      (writes brand.editorial; idempotent)
 * Computed: typicalSlot, channels, watchOnline (last 30 days, Spanish channels, A1). Curated: presenters/format/summary
 * from shared/data/programme-editorial.json, kept only with a `source`.
 */
import '../config/bootstrap';
import fs from 'node:fs';
import path from 'node:path';
import { connectMongoDB, disconnectMongoDB } from '../config/mongodb';
import { TVProgramBrandModel } from '../infrastructure/database/models/TVProgramBrand.model';
import { TVReadAiringModel } from '../infrastructure/database/models/TVReadAiring.model';
import { buildProgrammeEditorial, type CuratedEditorial } from '../domain/services/programmeEditorial';
import { logger } from '../shared/utils/logger';
// Imported, not read from src/: tsc copies it into dist, and a release ships dist only.
import seedData from '../shared/data/programme-editorial.json';

const SPANISH_SCOPES = ['national_tdt', 'regional', 'spanish_pay', 'spanish_ott'];
const TOP100_SCOPES = ['national_tdt', 'regional'];
// EPG fillers, not programmes.
const PLACEHOLDERS = ['no_data', 'no_game_today', 'signing_off', 'sin_emision', 'fin_de_emision'];
// --top100 edits the source file; it runs from a checkout.
const SEED = path.resolve(__dirname, '../../src/shared/data/programme-editorial.json');
const ymd = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, '');
const csvCell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const since = () => ymd(new Date(Date.now() - 30 * 864e5));

type SeedEntry = CuratedEditorial & { brandKey: string; title: string };
export const readSeed = (): SeedEntry[] => seedData as SeedEntry[];

async function top100(csvPath: string): Promise<void> {
  const rows = await TVReadAiringModel.aggregate([
    { $match: { date: { $gte: since() }, 'channel.market.scope': { $in: TOP100_SCOPES }, 'program.brandKey': { $nin: PLACEHOLDERS } } },
    { $group: { _id: '$program.brandKey', airings: { $sum: 1 }, category: { $first: '$program.editorialCategory' }, channel: { $first: '$channel.name' } } },
    { $sort: { airings: -1 } },
    { $limit: 600 },
  ]).allowDiskUse(true);
  const brands = new Map((await TVProgramBrandModel.find({ brandKey: { $in: rows.map((r: any) => r._id) }, tmdbId: null }, { _id: 0, brandKey: 1, title: 1 }).lean())
    .map((b: any) => [b.brandKey, b.title as string]));
  const top = rows.filter((r: any) => brands.has(r._id)).slice(0, 100);
  fs.writeFileSync(csvPath, ['brand_key,title,airings_30d,category,main_channel', ...top.map((r: any) =>
    [r._id, brands.get(r._id), r.airings, r.category, r.channel].map(csvCell).join(','))].join('\n') + '\n');
  const seed = readSeed();
  const known = new Set(seed.map((s) => s.brandKey));
  const added = top.filter((r: any) => !known.has(r._id)).map((r: any) => ({ brandKey: r._id, title: brands.get(r._id)!, presenters: [], format: '', summary: '', source: '' }));
  fs.writeFileSync(SEED, JSON.stringify([...seed, ...added], null, 2) + '\n');
  console.log(JSON.stringify({ csv: csvPath, top: top.length, seedEntries: seed.length + added.length, added: added.length }, null, 1));
}

export async function programmeEditorial(dryRun: boolean): Promise<void> {
  const curated = new Map(readSeed().map((s) => [s.brandKey, s]));
  const groups = await TVReadAiringModel.aggregate([
    { $match: { date: { $gte: since() }, 'channel.market.scope': { $in: SPANISH_SCOPES }, 'program.brandKey': { $nin: PLACEHOLDERS } } },
    { $group: {
      _id: '$program.brandKey',
      airings: { $push: { start: '$airing.start', durationMinutes: '$airing.durationMinutes', channelId: '$channel.id', channelName: '$channel.name', scope: '$channel.market.scope' } },
    } },
    { $match: { 'airings.2': { $exists: true } } },
  ]).allowDiskUse(true);
  const counts = { brands: 0, withSlot: 0, withWatchOnline: 0, curated: 0, writes: 0 };
  const examples: string[] = [];
  for (const g of groups as Array<{ _id: string; airings: any[] }>) {
    const editorial = buildProgrammeEditorial(g.airings, curated.get(g._id));
    counts.brands++;
    if (editorial.typicalSlot) counts.withSlot++;
    if (editorial.watchOnline.length) counts.withWatchOnline++;
    if (editorial.source) counts.curated++;
    if (examples.length < 15 && editorial.typicalSlot && g.airings.length > 20) examples.push(`${g._id}: ${editorial.typicalSlot.label} (${editorial.typicalSlot.channelId}); ${editorial.watchOnline.map((w) => w.platform).join(', ') || '-'}`);
    if (!dryRun) counts.writes += (await TVProgramBrandModel.updateOne({ brandKey: g._id }, { $set: { editorial: { ...editorial, computedAt: new Date() } } })).modifiedCount;
  }
  console.log(JSON.stringify({ dryRun, ...counts, examples }, null, 1));
}

if (require.main === module) {
  const at = process.argv.indexOf('--top100');
  connectMongoDB()
    .then(() => (at > 0 ? top100(process.argv[at + 1]) : programmeEditorial(process.argv.includes('--dry-run'))))
    .then(() => disconnectMongoDB())
    .then(() => process.exit(0))
    .catch((error) => {
      logger.error('Programme editorial failed', { error });
      process.exit(1);
    });
}
