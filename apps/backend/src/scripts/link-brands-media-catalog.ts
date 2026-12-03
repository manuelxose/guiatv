/**
 * Roadmap A3: link brands with airings in the last 14 days and no tmdbId to their single media_catalog work.
 *   node dist/scripts/link-brands-media-catalog.js --dry-run [--csv out.csv]   (counts + 50 random examples, no writes)
 *   node dist/scripts/link-brands-media-catalog.js                             (writes brands + today's airings; idempotent)
 */
import fs from 'node:fs';
import { connectMongoDB, disconnectMongoDB } from '../config/mongodb';
import { TVProgramBrandModel } from '../infrastructure/database/models/TVProgramBrand.model';
import { TVReadAiringModel } from '../infrastructure/database/models/TVReadAiring.model';
import { decideBrandLinks, type BrandLinkInput } from '../application/services/BrandCatalogLink';
import { logger } from '../shared/utils/logger';

const ymd = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, '');
const csvCell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;

export async function linkBrandsMediaCatalog(dryRun: boolean, csvPath?: string): Promise<void> {
  await connectMongoDB();
  try {
    const today = ymd(new Date());
    const durations = new Map<string, number>(
      (await TVReadAiringModel.aggregate([
        { $match: { date: { $gte: ymd(new Date(Date.now() - 13 * 864e5)) }, 'program.tmdbId': null } },
        { $group: { _id: '$program.brandKey', d: { $max: '$airing.durationMinutes' } } },
      ]).allowDiskUse(true)).map((r: any) => [r._id, r.d || 0])
    );
    const brands: BrandLinkInput[] = (await TVProgramBrandModel.find(
      { brandKey: { $in: [...durations.keys()] }, tmdbId: null },
      { _id: 0, brandKey: 1, title: 1, normalizedTitle: 1, titleAliases: 1, editorialCategory: 1 }
    ).lean()).map((b: any) => ({ ...b, maxDurationMinutes: durations.get(b.brandKey) }));
    const decisions = await decideBrandLinks(brands);
    const counts: Record<string, number> = {};
    for (const d of decisions) counts[d.outcome] = (counts[d.outcome] || 0) + 1;
    const linked = decisions.filter((d) => d.outcome === 'linked') as Array<Extract<typeof decisions[number], { outcome: 'linked' }>>;
    const title = new Map(brands.map((b) => [b.brandKey, b.title]));

    if (csvPath) {
      const sample = [...linked].sort(() => Math.random() - 0.5).slice(0, 50);
      fs.writeFileSync(csvPath, ['brand,catalogue_title,year,type,tmdbId', ...sample.map((d) =>
        [title.get(d.brandKey), d.candidate.title, d.candidate.year, d.candidate.contentType, d.candidate.tmdbId].map(csvCell).join(','))].join('\n') + '\n');
    }
    let brandWrites = 0;
    let airingWrites = 0;
    if (!dryRun) {
      for (const d of linked) {
        const link = { tmdbId: d.candidate.tmdbId, mediaId: d.candidate.id };
        brandWrites += (await TVProgramBrandModel.updateOne({ brandKey: d.brandKey, tmdbId: null }, { $set: link })).modifiedCount;
        airingWrites += (await TVReadAiringModel.updateMany(
          { 'program.brandKey': d.brandKey, date: { $gte: today }, 'program.tmdbId': null },
          { $set: { 'program.tmdbId': link.tmdbId, 'program.mediaId': link.mediaId } }
        )).modifiedCount;
      }
    }
    const ambiguous = decisions.filter((d) => d.outcome === 'ambiguous').slice(0, 30)
      .map((d: any) => `${title.get(d.brandKey)} → ${d.candidates.map((c: any) => `${c.tmdbId}/${c.year ?? '?'}`).join(', ')}`);
    console.log(JSON.stringify({ dryRun, candidates: brands.length, counts, ambiguous, brandWrites, airingWrites }, null, 1));
  } finally {
    await disconnectMongoDB();
  }
}

if (require.main === module) {
  const csvAt = process.argv.indexOf('--csv');
  linkBrandsMediaCatalog(process.argv.includes('--dry-run'), csvAt > 0 ? process.argv[csvAt + 1] : undefined)
    .then(() => process.exit(0))
    .catch((error) => {
      logger.error('Brand catalogue link failed', { error });
      process.exit(1);
    });
}
