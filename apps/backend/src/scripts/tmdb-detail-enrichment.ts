/**
 * Roadmap A5: full TMDB details (credits, created_by, seasons, networks, es-ES overview, poster/backdrop) for every
 * media_catalog work linked to a brand, when it was never fully enriched or is older than 30 days. Works with an
 * upcoming airing go first. Idempotent and resumable: a written row leaves the queue for 30 days.
 *   node dist/scripts/tmdb-detail-enrichment.js --dry-run [--limit=2000] [--delay-ms=250]   (TMDB reads only, no DB writes)
 *   node dist/scripts/tmdb-detail-enrichment.js [--limit=2000] [--delay-ms=250]
 */
import mongoose from 'mongoose';
import { connectMongoDB, disconnectMongoDB } from '../config/mongodb';
import { MediaCatalogModel } from '../infrastructure/database/models/MediaCatalogEntry.model';
import { TVProgramBrandModel } from '../infrastructure/database/models/TVProgramBrand.model';
import { TVReadAiringModel } from '../infrastructure/database/models/TVReadAiring.model';
import { MongoMediaCatalogRepository } from '../infrastructure/repositories/MongoMediaCatalogRepository';
import { TMDBService } from '../infrastructure/external/TMDBService';
import { enrichCatalogDetails } from '../application/services/TmdbDetailEnrichment';
import { installReadOnlyGuard } from './readOnlyGuard';

const REFRESH_DAYS = 30;
const ymd = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, '');
const arg = (name: string, fallback: number) => Number(process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1]) || fallback;
const pct = (n: number, d: number) => (d ? Math.round((n / d) * 1000) / 10 : 0);

/** A row is due when never fully enriched, older than the refresh window, or a series written before A5 (no series fields). */
export function isDetailDue(row: { lastEnrichedAt?: Date | string | null; preA5Series?: boolean }, cutoff: number): boolean {
  return Boolean(row.preA5Series) || !row.lastEnrichedAt || new Date(row.lastEnrichedAt).getTime() < cutoff;
}

export async function tmdbDetailEnrichment(dryRun: boolean, limit: number, delayMs: number): Promise<void> {
  if (dryRun) installReadOnlyGuard();
  await connectMongoDB();
  try {
    // A brand is linked through its mediaId, or through its tmdbId when exactly one catalogue row carries that id.
    const brands = await TVProgramBrandModel.find({ tmdbId: { $ne: null } }, { _id: 0, tmdbId: 1, mediaId: 1 }).lean();
    const tmdbOnly = [...new Set(brands.filter((b) => !b.mediaId).map((b) => b.tmdbId as number))];
    const single = new Map<number, string>(
      (await MediaCatalogModel.aggregate([
        { $match: { tmdbId: { $in: tmdbOnly } } },
        { $group: { _id: '$tmdbId', ids: { $push: '$_id' } } },
        { $match: { 'ids.1': { $exists: false } } },
      ]).allowDiskUse(true)).map((r: any) => [r._id, String(r.ids[0])])
    );
    const rowOfBrand = brands.map((b) => (b.mediaId && mongoose.isValidObjectId(b.mediaId) ? b.mediaId : single.get(b.tmdbId as number)));
    const linkedIds = [...new Set(rowOfBrand.filter(Boolean) as string[])];

    const rows = await MediaCatalogModel.find(
      { _id: { $in: linkedIds }, tmdbId: { $ne: null }, tmdbType: { $ne: null } },
      {
        tmdbId: 1, tmdbType: 1, lastEnrichedAt: 1, hasCast: { $gt: [{ $size: { $ifNull: ['$castSummary', []] } }, 0] },
        // Series enriched before A5 lack the series fields; every A5 write sets `networks` (even []), so this queues them once.
        preA5Series: { $and: [{ $eq: ['$tmdbType', 'tv'] }, { $eq: [{ $type: '$networks' }, 'missing'] }] },
      }
    ).lean();
    const withCast = new Set(rows.filter((r: any) => r.hasCast).map((r) => String(r._id)));
    const brandsWithCast = (cast: Set<string>) => rowOfBrand.filter((id) => id && cast.has(id)).length;

    const today = ymd(new Date());
    const upcoming = new Set((await TVReadAiringModel.distinct('program.mediaId', { date: { $gte: today }, 'program.mediaId': { $ne: null } })).map(String));
    const upcomingTmdb = new Set((await TVReadAiringModel.distinct('program.tmdbId', { date: { $gte: today }, 'program.tmdbId': { $ne: null } })).map(Number));
    const cutoff = Date.now() - REFRESH_DAYS * 864e5;
    const isUpcoming = (r: any) => upcoming.has(String(r._id)) || upcomingTmdb.has(r.tmdbId);
    const isDue = (r: any) => isDetailDue(r, cutoff);
    const queue = rows
      .filter(isDue)
      .sort((a, b) => Number(isUpcoming(b)) - Number(isUpcoming(a)) || (a.lastEnrichedAt ? +new Date(a.lastEnrichedAt) : 0) - (b.lastEnrichedAt ? +new Date(b.lastEnrichedAt) : 0))
      .slice(0, limit);

    const repository = new MongoMediaCatalogRepository();
    const order = new Map(queue.map((r, i) => [String(r._id), i]));
    const entries = (await Promise.all((['tv', 'movie'] as const).map((type) =>
      repository.findManyByTmdbIds(type, queue.filter((r) => r.tmdbType === type).map((r) => r.tmdbId as number)))))
      .flat()
      .filter((e) => order.has(e.id))
      .sort((a, b) => (order.get(a.id) as number) - (order.get(b.id) as number));

    const tmdb = new TMDBService(process.env.TMDB_API_KEY || '', null);
    const { gainedCastIds, ...report } = await enrichCatalogDetails(entries, {
      tmdb,
      delayMs,
      upsert: dryRun ? undefined : (input) => repository.upsert(input),
    });
    const castAfter = new Set([...withCast, ...gainedCastIds]);
    const rowIds = new Set(rows.map((r) => String(r._id)));
    const resolved = rowOfBrand.filter((id) => id && rowIds.has(id)).length;

    console.log(JSON.stringify({
      dryRun,
      linkedBrands: brands.length,
      brandsResolvedToRow: resolved,
      linkedWorks: rows.length,
      // pct: of every brand with a tmdbId; pctOfResolved: of those whose tmdbId names a catalogue row (the rest have no work to enrich).
      coverageBefore: { brandsWithCast: brandsWithCast(withCast), pct: pct(brandsWithCast(withCast), brands.length), pctOfResolved: pct(brandsWithCast(withCast), resolved) },
      coverageAfter: { brandsWithCast: brandsWithCast(castAfter), pct: pct(brandsWithCast(castAfter), brands.length), pctOfResolved: pct(brandsWithCast(castAfter), resolved) },
      queue: { due: rows.filter(isDue).length, preA5Series: rows.filter((r: any) => r.preA5Series).length, upcoming: queue.filter(isUpcoming).length, processed: entries.length, limit },
      ...report,
    }, null, 1));
  } finally {
    await disconnectMongoDB();
  }
}

if (require.main === module) {
  tmdbDetailEnrichment(process.argv.includes('--dry-run'), arg('limit', 2000), arg('delay-ms', 250))
    .then(() => process.exit(0))
    .catch((error) => {
      console.error('tmdb-detail-enrichment failed:', (error as Error).message);
      process.exit(1);
    });
}
