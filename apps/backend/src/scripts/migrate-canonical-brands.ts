/**
 * Roadmap A2: merge per-episode brands into their programme brand.
 *   node dist/scripts/migrate-canonical-brands.js --dry-run [--report out.json]   (no writes)
 *   node dist/scripts/migrate-canonical-brands.js                                 (writes)
 * No transactions (standalone Mongo): each group is written in an order that is safe to re-run —
 * 1) upsert the canonical brand (old keys into legacyBrandKeys), 2) repoint programs and tv_read_airings,
 * 3) delete the merged rows. A crash leaves the old rows, so the next run plans the same group again.
 * Groups whose members carry different tmdbIds are reported and left untouched.
 * Episode fields (season/episode/episodeTitle) arrive with the next sync and read-model rebuild.
 */
import fs from 'node:fs';
import { connectMongoDB, disconnectMongoDB } from '../config/mongodb';
import { TVProgramBrandModel } from '../infrastructure/database/models/TVProgramBrand.model';
import { ProgramModel } from '../infrastructure/database/models/Program.model';
import { TVReadAiringModel } from '../infrastructure/database/models/TVReadAiring.model';
import { planCanonicalBrands, type BrandMergePlan, type StoredBrand } from '../domain/services/canonicalBrand';
import { normalizeTvToken } from '../shared/utils/tvMetadata';
import { logger } from '../shared/utils/logger';

const BATCH = 500;
const EPISODE_LIKE = /\bT\d+\s*E\d+|episodio|cap[ií]tulo|parte \d/i;

export function summarizePlans(total: number, plans: BrandMergePlan[]) {
  const merges = plans.filter((p): p is Extract<BrandMergePlan, { kind: 'merge' }> => p.kind === 'merge');
  const conflicts = plans.filter((p): p is Extract<BrandMergePlan, { kind: 'conflict' }> => p.kind === 'conflict');
  const removed = merges.reduce((n, p) => n + p.members.filter((m) => m.brandKey !== p.canonicalKey).length, 0);
  const created = merges.filter((p) => !p.members.some((m) => m.brandKey === p.canonicalKey)).length;
  return {
    brandsBefore: total,
    brandsAfter: total - removed + created,
    mergeGroups: merges.length,
    conflictGroups: conflicts.length,
    topGroups: [...merges].sort((a, b) => b.members.length - a.members.length).slice(0, 50)
      .map((p) => ({ canonicalKey: p.canonicalKey, title: p.seriesTitle, merged: p.members.length, tmdbId: p.tmdbId ?? null })),
    conflicts: conflicts.map((p) => ({ canonicalKey: p.canonicalKey, title: p.seriesTitle, brands: p.members.length, tmdbIds: p.tmdbIds })),
    examples: [...merges].sort(() => Math.random() - 0.5).slice(0, 30)
      .map((p) => ({ to: `${p.canonicalKey} (${p.seriesTitle})`, from: p.members.slice(0, 3).map((m) => m.title) })),
  };
}

async function applyPlan(p: Extract<BrandMergePlan, { kind: 'merge' }>): Promise<void> {
  const oldKeys = p.members.map((m) => m.brandKey).filter((k) => k !== p.canonicalKey);
  const legacy = [...new Set([...oldKeys, ...p.members.flatMap((m) => m.legacyBrandKeys ?? [])])];
  const aliases = [...new Set(p.members.flatMap((m) => m.titleAliases ?? []))];
  await TVProgramBrandModel.updateOne(
    { brandKey: p.canonicalKey },
    {
      $set: {
        title: p.seriesTitle,
        normalizedTitle: normalizeTvToken(p.seriesTitle, ' '),
        ...(p.base.assets ? { assets: p.base.assets } : {}),
        ...(p.tmdbId !== undefined ? { tmdbId: p.tmdbId } : {}),
      },
      $addToSet: { legacyBrandKeys: { $each: legacy }, titleAliases: { $each: aliases } },
    },
    { upsert: true }
  );
  if (!oldKeys.length) return;
  await ProgramModel.updateMany({ brandKey: { $in: oldKeys } }, { $set: { brandKey: p.canonicalKey } });
  await TVReadAiringModel.updateMany({ 'program.brandKey': { $in: oldKeys } }, { $set: { 'program.brandKey': p.canonicalKey } });
  await TVProgramBrandModel.deleteMany({ brandKey: { $in: oldKeys } });
}

export async function migrateCanonicalBrands(dryRun: boolean, reportPath?: string): Promise<void> {
  await connectMongoDB();
  try {
    const brands = (await TVProgramBrandModel.find({}, { _id: 0, brandKey: 1, title: 1, tmdbId: 1, titleAliases: 1, legacyBrandKeys: 1, assets: 1 }).lean()) as StoredBrand[];
    const plans = planCanonicalBrands(brands);
    const summary = summarizePlans(brands.length, plans);
    const episodeLikeBefore = brands.filter((b) => EPISODE_LIKE.test(b.title)).length;
    const report = { dryRun, episodeLikeBefore, ...summary };
    if (reportPath) fs.writeFileSync(reportPath, JSON.stringify(report, null, 1));
    console.log(JSON.stringify({ ...report, topGroups: report.topGroups.slice(0, 10), examples: report.examples.slice(0, 5) }, null, 1));
    if (dryRun) return;
    const merges = plans.filter((p): p is Extract<BrandMergePlan, { kind: 'merge' }> => p.kind === 'merge');
    for (let i = 0; i < merges.length; i += BATCH) {
      for (const p of merges.slice(i, i + BATCH)) await applyPlan(p);
      logger.info('Canonical brand migration progress', { done: Math.min(i + BATCH, merges.length), of: merges.length });
    }
  } finally {
    await disconnectMongoDB();
  }
}

if (require.main === module) {
  const at = process.argv.indexOf('--report');
  migrateCanonicalBrands(process.argv.includes('--dry-run'), at > 0 ? process.argv[at + 1] : undefined)
    .then(() => process.exit(0))
    .catch((error) => {
      logger.error('Canonical brand migration failed', { error });
      process.exit(1);
    });
}
