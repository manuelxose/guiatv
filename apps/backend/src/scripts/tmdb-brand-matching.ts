/**
 * Roadmap A4: match canonical brands to TMDB, outside the EPG sync's critical path.
 *   node dist/scripts/tmdb-brand-matching.js --dry-run [--limit 300] [--csv out.csv]   (TMDB reads only, no DB writes)
 *   node dist/scripts/tmdb-brand-matching.js [--limit N]                                  (writes; idempotent, resumable)
 *   node dist/scripts/tmdb-brand-matching.js --stored [--dry-run] [--csv out.csv]         (brands with a tmdbId but no mediaId)
 * Candidates: brands with no tmdbId and 3+ airings in 30 days on Spanish channels (A1 market.scope), busiest first.
 * Writes: media_catalog entry (recordSearchMatch), brand tmdbId/mediaId, and today's+ airings of the brand (as A3).
 */
import '../config/bootstrap';
import fs from 'node:fs';
import { connectMongoDB, disconnectMongoDB } from '../config/mongodb';
import { TVProgramBrandModel } from '../infrastructure/database/models/TVProgramBrand.model';
import { TVReadAiringModel } from '../infrastructure/database/models/TVReadAiring.model';
import { TMDBService } from '../infrastructure/external/TMDBService';
import { MongoMediaCatalogRepository } from '../infrastructure/repositories/MongoMediaCatalogRepository';
import { MediaCatalogService } from '../application/services/MediaCatalogService';
import { matchBrandToTmdb, regionalLanguage, verifyStoredTmdbId, type BrandForTmdb, type BrandTmdbDecision, type CatalogEntry } from '../application/services/BrandTmdbMatcher';
import { MediaCatalogModel } from '../infrastructure/database/models/MediaCatalogEntry.model';
import { mapTmdbGenreIdsToTags } from '../shared/taxonomy/genreTaxonomy';
import { logger } from '../shared/utils/logger';

const SPANISH_SCOPES = ['national_tdt', 'regional', 'spanish_pay', 'spanish_ott'];
const CONCURRENCY = 4;
const ymd = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, '');
const csvCell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;

async function candidates(limit: number): Promise<Array<BrandForTmdb & { airings: number }>> {
  const rows = (await TVReadAiringModel.aggregate([
    { $match: { date: { $gte: ymd(new Date(Date.now() - 30 * 864e5)) }, 'channel.market.scope': { $in: SPANISH_SCOPES }, 'program.tmdbId': null } },
    { $group: {
      _id: '$program.brandKey', airings: { $sum: 1 }, category: { $first: '$program.editorialCategory' },
      durationMinutes: { $max: '$airing.durationMinutes' }, year: { $max: '$program.year' },
      channels: { $addToSet: { id: '$channel.id', region: '$channel.market.region' } },
    } },
    { $match: { airings: { $gte: 3 }, _id: { $type: 'string' } } },
    { $sort: { airings: -1 } },
  ]).allowDiskUse(true)) as Array<{ _id: string; airings: number; category?: string; durationMinutes?: number; year?: unknown; channels: Array<{ id?: string; region?: string }> }>;
  const titles = new Map((await TVProgramBrandModel.find(
    { brandKey: { $in: rows.map((r) => r._id) }, tmdbId: null }, { _id: 0, brandKey: 1, title: 1 }
  ).lean()).map((b: any) => [b.brandKey, b.title as string]));
  return rows.filter((r) => titles.has(r._id)).slice(0, limit).map((r) => ({
    brandKey: r._id, title: titles.get(r._id)!, airings: r.airings, category: r.category,
    durationMinutes: r.durationMinutes, year: Number(r.year) || undefined,
    language: r.channels.map(regionalLanguage).find(Boolean),
  }));
}

/**
 * `--stored`: active Spanish brands that carry a tmdbId but no mediaId get the mediaId of their single, same-title
 * media_catalog entry (no TMDB call), so the read model's brand inheritance (A3) reaches their airings.
 */
export async function linkStoredTmdbIds(dryRun: boolean, csvPath?: string): Promise<void> {
  await connectMongoDB();
  try {
    const keys = await TVReadAiringModel.distinct('program.brandKey', {
      date: { $gte: ymd(new Date(Date.now() - 30 * 864e5)) }, 'channel.market.scope': { $in: SPANISH_SCOPES },
    });
    const brands = (await TVProgramBrandModel.find(
      { brandKey: { $in: keys }, tmdbId: { $type: 'number' }, mediaId: null }, { _id: 0, brandKey: 1, title: 1, tmdbId: 1 }
    ).lean()) as Array<{ brandKey: string; title: string; tmdbId: number }>;
    const entries = new Map<number, CatalogEntry[]>();
    for (const e of await MediaCatalogModel.find({ tmdbId: { $in: [...new Set(brands.map((b) => b.tmdbId))] } }, { tmdbId: 1, title: 1, originalTitle: 1 }).lean() as any[]) {
      const list = entries.get(e.tmdbId) ?? entries.set(e.tmdbId, []).get(e.tmdbId)!;
      list.push({ id: String(e._id), tmdbId: e.tmdbId, title: e.title, originalTitle: e.originalTitle });
    }
    const counts: Record<string, number> = {};
    const rows: string[] = [];
    let brandWrites = 0;
    let airingWrites = 0;
    const today = ymd(new Date());
    for (const b of brands) {
      const v = verifyStoredTmdbId(b.title, entries.get(b.tmdbId) ?? []);
      const outcome = 'entry' in v ? 'linked' : v.reason;
      counts[outcome] = (counts[outcome] || 0) + 1;
      rows.push([b.title, b.tmdbId, outcome, (entries.get(b.tmdbId) ?? []).map((e) => e.title).join(' | ')].map(csvCell).join(','));
      if (dryRun || !('entry' in v)) continue;
      brandWrites += (await TVProgramBrandModel.updateOne({ brandKey: b.brandKey, tmdbId: b.tmdbId, mediaId: null }, { $set: { mediaId: v.entry.id } })).modifiedCount;
      airingWrites += (await TVReadAiringModel.updateMany(
        { 'program.brandKey': b.brandKey, date: { $gte: today }, 'program.tmdbId': null },
        { $set: { 'program.tmdbId': b.tmdbId, 'program.mediaId': v.entry.id } }
      )).modifiedCount;
    }
    if (csvPath) fs.writeFileSync(csvPath, ['brand,tmdbId,outcome,catalogue_titles', ...rows].join('\n') + '\n');
    console.log(JSON.stringify({ dryRun, mode: 'stored', brands: brands.length, counts, brandWrites, airingWrites }, null, 1));
  } finally {
    await disconnectMongoDB();
  }
}

export async function tmdbBrandMatching(dryRun: boolean, limit: number, csvPath?: string): Promise<void> {
  if (!process.env.TMDB_API_KEY) throw new Error('TMDB_API_KEY is not set');
  const started = Date.now();
  await connectMongoDB();
  try {
    const tmdb = new TMDBService(process.env.TMDB_API_KEY);
    const catalog = new MediaCatalogService(new MongoMediaCatalogRepository(), tmdb);
    const brands = await candidates(limit);
    const decisions: Array<{ brand: (typeof brands)[number]; d: BrandTmdbDecision }> = [];
    for (let i = 0; i < brands.length; i += CONCURRENCY) {
      const batch = brands.slice(i, i + CONCURRENCY);
      decisions.push(...await Promise.all(batch.map(async (brand) => ({
        brand,
        d: await matchBrandToTmdb(brand, { searchTV: (q, language) => tmdb.searchTV(q, { language }), searchMovies: (q, language) => tmdb.searchMovies(q, { language }) }),
      }))));
    }

    const counts: Record<string, number> = {};
    for (const { d } of decisions) counts[d.status] = (counts[d.status] || 0) + 1;
    if (csvPath) {
      fs.writeFileSync(csvPath, ['brand,airings,category,language,status,reason,type,tmdbId,tmdb_title,year,popularity,votes', ...decisions.map(({ brand, d }) => {
        const r = d.status === 'matched' ? d.result : undefined;
        return [brand.title, brand.airings, brand.category, brand.language, d.status, d.status === 'matched' ? '' : d.reason, d.status === 'matched' ? d.type : '',
          r?.id, r?.title || r?.name, (r?.release_date || r?.first_air_date || '').slice(0, 4), r?.popularity, r?.vote_count].map(csvCell).join(',');
      })].join('\n') + '\n');
    }

    let brandWrites = 0;
    let airingWrites = 0;
    if (!dryRun) {
      const today = ymd(new Date());
      for (const { brand, d } of decisions) {
        if (d.status !== 'matched') continue;
        const r = d.result;
        const mediaId = await catalog.recordSearchMatch({
          tmdbId: r.id, tmdbType: d.type, title: r.title || r.name || r.original_title || r.original_name || '',
          synopsis: r.overview, year: (r.release_date || r.first_air_date || '').slice(0, 4) || undefined,
          rating: typeof r.vote_average === 'number' ? r.vote_average : undefined, posterPath: r.poster_path, genreTags: mapTmdbGenreIdsToTags(r.genre_ids),
        });
        const link = { tmdbId: r.id, ...(mediaId ? { mediaId } : {}) };
        brandWrites += (await TVProgramBrandModel.updateOne({ brandKey: brand.brandKey, tmdbId: null }, { $set: link })).modifiedCount;
        airingWrites += (await TVReadAiringModel.updateMany(
          { 'program.brandKey': brand.brandKey, date: { $gte: today }, 'program.tmdbId': null },
          { $set: { 'program.tmdbId': link.tmdbId, ...(mediaId ? { 'program.mediaId': mediaId } : {}) } }
        )).modifiedCount;
      }
    }
    const matched = counts.matched || 0;
    const searched = decisions.length - (counts.skipped || 0);
    const skippedReasons: Record<string, number> = {};
    for (const { d } of decisions) if (d.status === 'skipped') skippedReasons[d.reason] = (skippedReasons[d.reason] || 0) + 1;
    console.log(JSON.stringify({
      dryRun, candidates: decisions.length, counts, skippedReasons,
      matchRateOfSearched: searched ? +(matched / searched).toFixed(3) : 0,
      seconds: Math.round((Date.now() - started) / 1000), brandWrites, airingWrites,
    }, null, 1));
  } finally {
    await disconnectMongoDB();
  }
}

if (require.main === module) {
  const arg = (name: string) => { const at = process.argv.indexOf(name); return at > 0 ? process.argv[at + 1] : undefined; };
  const dryRun = process.argv.includes('--dry-run');
  (process.argv.includes('--stored') ? linkStoredTmdbIds(dryRun, arg('--csv')) : tmdbBrandMatching(dryRun, Number(arg('--limit')) || Infinity, arg('--csv')))
    .then(() => process.exit(0))
    .catch((error) => {
      logger.error('TMDB brand matching failed', { error });
      process.exit(1);
    });
}
