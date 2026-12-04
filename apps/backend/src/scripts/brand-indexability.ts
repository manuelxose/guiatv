/**
 * Roadmap A8: stores `indexable` + `indexableReason` on every programme brand (rule: domain/services/brandIndexability.ts),
 * from one aggregation over the last 30 days of tv_read_airings. Writes only the brands whose result changed; re-runnable.
 *   node dist/scripts/brand-indexability.js --dry-run [--csv=out.csv]   (counts per reason + 50/50 random sample; no writes)
 *   node dist/scripts/brand-indexability.js
 */
import { promises as fs } from 'node:fs';
import mongoose from 'mongoose';
import { connectMongoDB, disconnectMongoDB } from '../config/mongodb';
import { computeBrandIndexability, spanishSynopsisChars, type BrandIndexability } from '../domain/services/brandIndexability';
import { slugifyTitle } from '../domain/services/detailPath';
import { MediaCatalogModel } from '../infrastructure/database/models/MediaCatalogEntry.model';
import { TVProgramBrandModel } from '../infrastructure/database/models/TVProgramBrand.model';
import { TVReadAiringModel } from '../infrastructure/database/models/TVReadAiring.model';
import { installReadOnlyGuard } from './readOnlyGuard';

const WINDOW_DAYS = 30;
const WRITE_CHUNK = 1000;
const ymd = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, '');

interface AiringStats { _id: string; airings: number; scopes: string[]; generic: boolean; workPage: boolean; synopses: string[] }

export const csvRow = (cells: unknown[]) => cells.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',');

/** Up to n items picked at random, without repeats. */
export function sample<T>(items: T[], n: number, random = Math.random): T[] {
  const pool = [...items];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  return pool.slice(0, n);
}

export async function brandIndexability(dryRun: boolean, csvPath?: string): Promise<void> {
  if (dryRun) installReadOnlyGuard();
  await connectMongoDB();
  try {
    const now = new Date();
    const started = Date.now();
    const stats = new Map<string, AiringStats>(
      (await TVReadAiringModel.aggregate<AiringStats>([
        { $match: { date: { $gte: ymd(new Date(now.getTime() - WINDOW_DAYS * 864e5)), $lte: ymd(now) }, 'program.brandKey': { $ne: null } } },
        { $project: {
          brandKey: '$program.brandKey', scope: '$channel.market.scope', description: '$program.description',
          len: { $strLenCP: { $ifNull: ['$program.description', ''] } },
          generic: { $in: ['$program.titleResolutionState', ['generic_unresolved', 'generic_suppressed']] },
          workPage: { $gt: [{ $ifNull: ['$program.workPath', null] }, null] },
        } },
        { $group: {
          _id: '$brandKey', airings: { $sum: 1 }, scopes: { $addToSet: '$scope' },
          generic: { $max: '$generic' }, workPage: { $max: '$workPage' },
          synopses: { $topN: { n: 5, sortBy: { len: -1 }, output: '$description' } },
        } },
      ]).allowDiskUse(true)).map((s) => [s._id, s])
    );
    const aggregationMs = Date.now() - started;

    const brands = await TVProgramBrandModel.find({}, { _id: 0, brandKey: 1, title: 1, tmdbId: 1, mediaId: 1, editorial: 1, indexable: 1, indexableReason: 1 }).lean();
    // The catalogue work of a brand, as in A5: its mediaId, or its tmdbId when exactly one row carries it.
    const typeById = new Map<string, string>(
      (await MediaCatalogModel.find({ _id: { $in: brands.map((b) => b.mediaId).filter((id): id is string => Boolean(id) && mongoose.isValidObjectId(id)) } }, { tmdbType: 1 }).lean())
        .map((r: any) => [String(r._id), r.tmdbType])
    );
    const typeByTmdb = new Map<number, string>(
      (await MediaCatalogModel.aggregate([
        { $match: { tmdbId: { $in: [...new Set(brands.filter((b) => b.tmdbId).map((b) => b.tmdbId as number))] } } },
        { $group: { _id: '$tmdbId', types: { $push: '$tmdbType' } } },
        { $match: { 'types.1': { $exists: false } } },
      ]).allowDiskUse(true)).map((r: any) => [r._id, r.types[0]])
    );
    const results = brands.map((b) => {
      const s = stats.get(b.brandKey);
      const workType = (b.mediaId && typeById.get(String(b.mediaId))) || (b.tmdbId ? typeByTmdb.get(b.tmdbId) : undefined);
      const facts = {
        title: b.title, tmdbId: b.tmdbId, editorial: b.editorial, film: workType === 'movie',
        airings30d: s?.airings ?? 0, scopes: (s?.scopes ?? []).filter(Boolean), generic: Boolean(s?.generic), workPage: Boolean(s?.workPage),
        synopses: [...new Set((s?.synopses ?? []).filter((t): t is string => typeof t === 'string'))],
      };
      const result: BrandIndexability = computeBrandIndexability(facts);
      return { brand: b, facts, result, changed: b.indexable !== result.indexable || b.indexableReason !== result.reason };
    });

    const byReason = results.reduce<Record<string, number>>((acc, r) => {
      const k = `${r.result.indexable}:${r.result.reason}`;
      acc[k] = (acc[k] ?? 0) + 1;
      return acc;
    }, {});
    const indexable = results.filter((r) => r.result.indexable);
    const changed = results.filter((r) => r.changed);
    console.log(JSON.stringify({ brands: brands.length, brandsWithAirings30d: stats.size, aggregationMs, indexable: indexable.length, changed: changed.length, byReason }));
    // How the evidence paths shrink under stricter thresholds: the owner tunes the rule from these (A8 acceptance).
    const bySynopsis = indexable.filter((r) => r.result.reason === 'airings_and_synopsis').map((r) => [r.facts.airings30d, spanishSynopsisChars(r.facts.synopses)]);
    const byTmdb = indexable.filter((r) => r.result.reason === 'tmdb_linked').map((r) => r.facts.airings30d);
    console.log(JSON.stringify({
      synopsisPathAt: Object.fromEntries([[5, 200], [10, 200], [5, 300], [10, 300], [15, 300]].map(([a, c]) => [`${a}airings/${c}chars`, bySynopsis.filter(([n, l]) => n >= a && l >= c).length])),
      tmdbPathAt: Object.fromEntries([1, 3, 5].map((a) => [`${a}airings`, byTmdb.filter((n) => n >= a).length])),
    }));

    if (csvPath) {
      // Non-indexable picked among brands that aired: the 150k+ silent ones would fill the sample with no_recent_airings.
      const picked = [...sample(indexable, 50), ...sample(results.filter((r) => !r.result.indexable && r.facts.airings30d > 0), 50)];
      const lines = [csvRow(['brandKey', 'title', 'indexable', 'reason', 'airings30d', 'scopes', 'tmdbId', 'spanishSynopsisChars', 'url'])];
      for (const r of picked) {
        lines.push(csvRow([r.brand.brandKey, r.brand.title, r.result.indexable, r.result.reason, r.facts.airings30d, r.facts.scopes.join('|'),
          r.brand.tmdbId ?? '', spanishSynopsisChars(r.facts.synopses), `https://guiaprogramaciontv.com/programas/${slugifyTitle(r.brand.title)}`]));
      }
      await fs.writeFile(csvPath, `${lines.join('\n')}\n`);
      console.log(JSON.stringify({ csv: csvPath, rows: picked.length }));
    }

    if (dryRun) return;
    const computedAt = new Date();
    for (let at = 0; at < changed.length; at += WRITE_CHUNK) {
      await TVProgramBrandModel.bulkWrite(changed.slice(at, at + WRITE_CHUNK).map((r) => ({
        updateOne: {
          filter: { brandKey: r.brand.brandKey },
          update: { $set: { indexable: r.result.indexable, indexableReason: r.result.reason, indexableComputedAt: computedAt } },
        },
      })), { ordered: false });
    }
    console.log(JSON.stringify({ written: changed.length }));
  } finally {
    await disconnectMongoDB();
  }
}

if (require.main === module) {
  brandIndexability(process.argv.includes('--dry-run'), process.argv.find((a) => a.startsWith('--csv='))?.slice(6)).catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
