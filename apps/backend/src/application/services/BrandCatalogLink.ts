/**
 * Roadmap A3: link programme brands to a `media_catalog` work that already exists, with no TMDB call.
 * Same rule as SyncEPGData.pickCachedEnrichment: the first title (normalized title, then aliases) with catalogue
 * rows decides; only rows of the expected kind qualify, and more than one distinct work is ambiguous.
 */
import { TVProgramBrandModel } from '@/infrastructure/database/models/TVProgramBrand.model';
import { MongoMediaCatalogRepository } from '@/infrastructure/repositories/MongoMediaCatalogRepository';
import { logger } from '@/shared/utils/logger';

export interface BrandLinkInput {
  brandKey: string;
  title: string;
  normalizedTitle: string;
  titleAliases?: string[];
  editorialCategory?: string;
  maxDurationMinutes?: number;
}

export interface CatalogCandidate {
  id: string;
  tmdbId?: number;
  contentType: 'movie' | 'series';
  title: string;
  normalizedTitle: string;
  year?: string;
}

export type BrandLinkDecision =
  | { brandKey: string; outcome: 'linked'; candidate: CatalogCandidate }
  | { brandKey: string; outcome: 'ambiguous' | 'type_mismatch'; candidates: CatalogCandidate[] }
  | { brandKey: string; outcome: 'no_match' };

const titlesOf = (b: BrandLinkInput) => [...new Set([b.normalizedTitle, ...(b.titleAliases || [])].filter(Boolean))];

export function expectedContentType(b: BrandLinkInput): 'movie' | 'series' {
  return (b.maxDurationMinutes ?? 0) >= 60 || b.editorialCategory === 'Cine' ? 'movie' : 'series';
}

export function decideBrandLink(brand: BrandLinkInput, byTitle: Map<string, CatalogCandidate[]>): BrandLinkDecision {
  for (const title of titlesOf(brand)) {
    const rows = (byTitle.get(title) || []).filter((c) => Number.isInteger(c.tmdbId));
    if (!rows.length) continue;
    const want = expectedContentType(brand);
    const pool = rows.filter((c) => c.contentType === want);
    if (!pool.length) return { brandKey: brand.brandKey, outcome: 'type_mismatch', candidates: rows };
    if (new Set(pool.map((c) => c.tmdbId)).size > 1) return { brandKey: brand.brandKey, outcome: 'ambiguous', candidates: pool };
    return { brandKey: brand.brandKey, outcome: 'linked', candidate: pool[0] };
  }
  return { brandKey: brand.brandKey, outcome: 'no_match' };
}

/** Decides links for many brands with one catalogue read. Reads only; never writes. */
export async function decideBrandLinks(
  brands: BrandLinkInput[],
  findByNormalizedTitles: (titles: string[]) => Promise<CatalogCandidate[]> = (t) => new MongoMediaCatalogRepository().findByNormalizedTitles(t) as any
): Promise<BrandLinkDecision[]> {
  if (!brands.length) return [];
  const byTitle = new Map<string, CatalogCandidate[]>();
  for (const row of await findByNormalizedTitles([...new Set(brands.flatMap(titlesOf))])) {
    const list = byTitle.get(row.normalizedTitle);
    if (list) list.push(row);
    else byTitle.set(row.normalizedTitle, [row]);
  }
  return brands.map((b) => decideBrandLink(b, byTitle));
}

/**
 * Read-model step: fills tmdbId/mediaId on the day's unlinked brands (stored link first, then the catalogue) and copies
 * them to that brand's airings that carry none. The existing mediaId guard and work-path checks run afterwards.
 * Never throws: a failure leaves the day as it was.
 */
export async function applyBrandLinksToDay(
  brands: Map<string, any>,
  airings: Array<{ program: any; airing?: { durationMinutes?: number } }>
): Promise<{ stored: number; linked: number; airings: number }> {
  const stats = { stored: 0, linked: 0, airings: 0 };
  try {
    // A brand whose tmdbId came from one airing without a mediaId ("Aída" on FDF) still needs the stored link, or its
    // other airings ("Aída" on Mitele Comedia) inherit nothing.
    const unlinked = [...brands.values()].filter((b) => !b.mediaId);
    if (!unlinked.length) return stats;
    const stored = await TVProgramBrandModel.find(
      { brandKey: { $in: unlinked.map((b) => b.brandKey) }, tmdbId: { $ne: null }, mediaId: { $ne: null } },
      { _id: 0, brandKey: 1, tmdbId: 1, mediaId: 1 }
    ).lean();
    for (const s of stored as any[]) {
      const b = brands.get(s.brandKey);
      // A different tmdbId on the day's airings is a conflict: keep what the day says, link nothing.
      if (b.tmdbId && b.tmdbId !== s.tmdbId) continue;
      Object.assign(b, { tmdbId: s.tmdbId, mediaId: s.mediaId });
      stats.stored++;
    }

    const duration = new Map<string, number>();
    for (const a of airings) {
      const key = a.program?.brandKey;
      if (key) duration.set(key, Math.max(duration.get(key) || 0, Number(a.airing?.durationMinutes) || 0));
    }
    const rest = unlinked.filter((b) => !b.tmdbId).map((b) => ({ ...b, maxDurationMinutes: duration.get(b.brandKey) }));
    for (const d of await decideBrandLinks(rest)) {
      if (d.outcome !== 'linked') continue;
      Object.assign(brands.get(d.brandKey), { tmdbId: d.candidate.tmdbId, mediaId: d.candidate.id });
      stats.linked++;
    }
    for (const a of airings) {
      const b = brands.get(a.program?.brandKey);
      if (a.program && !a.program.tmdbId && b?.tmdbId && b.mediaId) {
        a.program.tmdbId = b.tmdbId;
        a.program.mediaId = b.mediaId;
        stats.airings++;
      }
    }
  } catch (error) {
    logger.warn('Brand catalogue link step failed; day left unlinked', { error: (error as Error).message });
  }
  return stats;
}
