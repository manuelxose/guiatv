/**
 * M09-B: the SEO disposition of a `/programas/:slug` page (docs/roadmap/M09B-DELIVERY.md §6).
 *
 *   episode     an explicit episode airing ("Fallen T1 E3", "Episodio 812"): noindex, follow; never canonicalised to the
 *               series page, which is a different document
 *   work        the M10 verified work page (same TMDB identity, per-airing gate): canonical = that `/peliculas|/series` URL
 *   ambiguous   a TMDB id the M10 gate did not verify: self-canonical, no target is guessed. M10-B: `noindex, follow`, as an
 *               unproven identity is on a work page (WorkSeoPolicy `ambiguous`). The page renders that TMDB record, so
 *               indexed it duplicated the work page of the same id (`/programas/modern-family` vs `/series/modern-family`)
 *   thin        no TMDB identity and under 20 words of description: noindex, follow
 *   standalone  anything else: self-canonical, indexable
 *
 * M09-C: a `work` page whose target work page is not indexable (WorkSeoPolicy) keeps its own canonical and gets
 * `noindex, follow` instead. Only `standalone` is a sitemap candidate, and since M10-B it is the only disposition indexed
 * under its own URL (a `work` page is indexed through its canonical). The canonical slug folds accents ("último" -> "ultimo"); the legacy slug
 * that dropped them still resolves and declares the folded one as canonical (no redirect: both serve the same row).
 *
 *   PROGRAMME_SEO_POLICY=off|canary|on        off (default) = pre-M09-B signals, except the folded canonical slug
 *   PROGRAMME_SEO_CANARY_PERCENT=1..100       canary cohort: a stable hash of the canonical slug
 */
import { createHash } from 'node:crypto';
import { episodeWorkTitle, slugify, slugifyTitle } from '@/domain/services/detailPath';

export type ProgrammeDisposition = 'episode' | 'work' | 'ambiguous' | 'thin' | 'standalone';
export interface ProgrammeSeo {
  disposition: ProgrammeDisposition;
  /** Whether the disposition is applied to this page (policy on, or the slug is in the canary cohort). */
  applied: boolean;
  canonicalPath: string;
  robots?: 'noindex, follow';
  /** B3: the brand's stored A8 verdict, when one was read (absent = not evaluated, the disposition alone decides). */
  indexable?: boolean;
}

const WORK_PATH = /^\/(peliculas|series)\/[a-z0-9]+(?:-[a-z0-9]+)*$/;
const EPISODE_ONLY = /^episodio\s+\d+\b/i;
/** M11-A threshold: below it the synopsis cannot carry a search intent of its own (placeholders like "sin descripción."). */
export const MIN_DESCRIPTION_WORDS = 20;

/** The legacy accent-dropping slug of a title maps to its folded slug; any other resolvable slug is already canonical. */
export function programmeCanonicalSlug(requested: string, title: string): string {
  return requested === slugify(title) ? slugifyTitle(title) : requested;
}

/** `slug` is the canonical slug of the page: the work slug of an episode airing ("/programas/friends") is not an episode page. */
export function programmeDisposition(slug: string, p: { title: string; workPath?: string; tmdbId?: number; synopsis?: string }): ProgrammeDisposition {
  const work = episodeWorkTitle(p.title);
  if (EPISODE_ONLY.test(p.title.trim()) || (work && slug !== slugifyTitle(work))) return 'episode';
  if (p.workPath && WORK_PATH.test(p.workPath)) return 'work';
  if (p.tmdbId) return 'ambiguous';
  const words = (p.synopsis ?? '').trim().split(/\s+/).filter(Boolean).length;
  return words < MIN_DESCRIPTION_WORDS ? 'thin' : 'standalone';
}

/** Whether the policy applies to a canonical programme slug; an invalid canary percentage applies it nowhere. */
export function programmePolicyApplies(slug: string, env: NodeJS.ProcessEnv = process.env): boolean {
  return cohortApplies(slug, env.PROGRAMME_SEO_POLICY, env.PROGRAMME_SEO_CANARY_PERCENT);
}

/** off|canary|on switch shared with the M09-C work policy: `on` everywhere, `canary` for a stable hash cohort of slugs. */
export function cohortApplies(slug: string, mode: string | undefined, canaryPercent: string | undefined): boolean {
  if (mode === 'on') return true;
  if (mode !== 'canary') return false;
  const percent = Number(canaryPercent);
  if (!Number.isInteger(percent) || percent < 1 || percent > 100) return false;
  return createHash('sha256').update(slug).digest().readUInt16BE(0) % 100 < percent;
}

export function programmeSeo(
  requestedSlug: string,
  /** `workIndexable`: M09-C verdict on the work page (undefined = not evaluated, the M09-B canonical stands). */
  /** `brandIndexable`: B3, the brand's A8 flag (undefined = no flag stored or not read: indexable by fallback). */
  page: { title: string; workPath?: string; tmdbId?: number; synopsis?: string; workIndexable?: boolean; brandIndexable?: boolean },
  env: NodeJS.ProcessEnv = process.env,
  /** false when the folded slug loads another title ("Último" vs "Ultimo"): the page keeps its own slug. */
  fold = true
): ProgrammeSeo {
  const slug = fold ? programmeCanonicalSlug(requestedSlug, page.title) : requestedSlug;
  const self = `/programas/${slug}`;
  const disposition = programmeDisposition(slug, page);
  const applied = programmePolicyApplies(slug, env);
  if (!applied) return { disposition, applied, canonicalPath: self };
  // M09-C: a canonical must not point at a `noindex` page. A work page that fails its own gate leaves this duplicate
  // self-canonical and out of the index, like a thin page, until the work page qualifies.
  if (disposition === 'work' && page.workIndexable === false) return { disposition, applied, canonicalPath: self, robots: 'noindex, follow' };
  if (disposition === 'work') return { disposition, applied, canonicalPath: page.workPath! };
  if (disposition === 'episode' || disposition === 'thin' || disposition === 'ambiguous') return { disposition, applied, canonicalPath: self, robots: 'noindex, follow' };
  // B3: a standalone page whose brand A8 stored as not indexable still answers 200, out of the index (B1 keeps it out of the sitemap).
  if (page.brandIndexable === false) return { disposition, applied, canonicalPath: self, robots: 'noindex, follow', indexable: false };
  return { disposition, applied, canonicalPath: self, ...(page.brandIndexable === true ? { indexable: true } : {}) };
}
