/**
 * Roadmap A4: match a canonical programme brand (A2) to TMDB, whatever the EPG image or category says. The category
 * only orders the search (film first for a long "Cine" airing); news, sport, religion, generic and teleshopping titles
 * are never searched (A6 covers news and sport). A match needs an exact title (local or original) and a single
 * winner: two works with the same title and no year to tell them apart are rejected, not guessed.
 */
import type { TMDBResult } from '@/infrastructure/external/TMDBService';
import { ProgramDeduplicator } from './ProgramDeduplicator';
import { normalizeTvToken } from '@/shared/utils/tvMetadata';

export interface BrandForTmdb {
  brandKey: string;
  title: string;
  category?: string;
  durationMinutes?: number;
  year?: number;
  /** Airings in the candidate window (30 days). */
  airings?: number;
}

export interface TmdbSearch {
  searchTV(query: string): Promise<TMDBResult[]>;
  searchMovies(query: string): Promise<TMDBResult[]>;
}

export type TmdbType = 'tv' | 'movie';
export type BrandTmdbDecision =
  | { status: 'matched'; type: TmdbType; result: TMDBResult }
  | { status: 'skipped' | 'no_match' | 'ambiguous'; reason: string; candidates?: TMDBResult[] };

const EXCLUDED_CATEGORIES = new Set(['noticias', 'deportes', 'religion']);
const TELESHOPPING = /(teletienda|televenta|infocomercial|shopping|tarot|horoscopo)/;
// shortcut: popularity ratio and vote floor tuned on the A4 dry run; revisit if manual review finds false positives.
const DOMINANCE = 3;
const MIN_VOTES = 20;
const MIN_FILM_MINUTES = 70;
const MAX_FILM_AIRINGS = 20;

const norm = (t: string | undefined) => normalizeTvToken(t ?? '', ' ');
const yearOf = (r: TMDBResult) => Number((r.release_date || r.first_air_date || '').slice(0, 4)) || undefined;

export function brandSkipReason(b: BrandForTmdb): string | null {
  if (EXCLUDED_CATEGORIES.has(norm(b.category))) return `category:${b.category}`;
  const t = norm(b.title);
  if (t.replace(/\s/g, '').length < 3) return 'title_too_short';
  if (TELESHOPPING.test(t)) return 'teleshopping';
  if (ProgramDeduplicator.isGenericTitle(b.title)) return 'generic_title';
  return null;
}

export function searchOrder(b: BrandForTmdb): TmdbType[] {
  return norm(b.category) === 'cine' && (b.durationMinutes ?? 0) >= 80 ? ['movie', 'tv'] : ['tv', 'movie'];
}

/** One type's results → a single exact-title winner, ambiguous, or nothing. */
export function pickExact(b: BrandForTmdb, results: TMDBResult[]): BrandTmdbDecision {
  const want = norm(b.title);
  let exact = results.filter((r) => [r.title, r.name, r.original_title, r.original_name].some((t) => t && norm(t) === want));
  if (!exact.length) return { status: 'no_match', reason: 'no_exact_title' };
  if (b.year && exact.length > 1) {
    const sameYear = exact.filter((r) => Math.abs((yearOf(r) ?? 0) - b.year!) <= 1);
    if (sameYear.length) exact = sameYear;
  }
  if (exact.length === 1) return { status: 'matched', type: 'tv', result: exact[0] };
  const [top, second] = [...exact].sort((x, y) => (y.popularity ?? 0) - (x.popularity ?? 0));
  if ((top.popularity ?? 0) >= DOMINANCE * (second.popularity ?? 0) && (top.vote_count ?? 0) >= MIN_VOTES) {
    return { status: 'matched', type: 'tv', result: top };
  }
  return { status: 'ambiguous', reason: `${exact.length}_same_title`, candidates: exact };
}

export interface CatalogEntry {
  id: string;
  tmdbId: number;
  title?: string;
  originalTitle?: string;
}

/**
 * A brand that already carries a tmdbId (an older per-airing match) but no mediaId: its airings inherit nothing (A3
 * needs both). Link it to the one media_catalog entry of that tmdbId, only when the titles agree exactly; a lenient
 * per-airing match ("La revuelta" → a film) stays unlinked rather than spread to every airing.
 */
export function verifyStoredTmdbId(brandTitle: string, entries: CatalogEntry[]): { entry: CatalogEntry } | { reason: string } {
  if (!entries.length) return { reason: 'no_catalog_entry' };
  if (entries.length > 1) return { reason: 'several_catalog_entries' };
  const want = norm(brandTitle);
  return [entries[0].title, entries[0].originalTitle].some((t) => t && norm(t) === want) ? { entry: entries[0] } : { reason: 'title_mismatch' };
}

export async function matchBrandToTmdb(b: BrandForTmdb, tmdb: TmdbSearch): Promise<BrandTmdbDecision> {
  const skip = brandSkipReason(b);
  if (skip) return { status: 'skipped', reason: skip };
  for (const type of searchOrder(b)) {
    // A short or daily slot is a programme, not a film: "Tráfico" (25 min, daily) is not Tati's 1971 film.
    if (type === 'movie' && ((b.durationMinutes ?? 0) < MIN_FILM_MINUTES || (b.airings ?? 0) > MAX_FILM_AIRINGS)) continue;
    const results = type === 'tv' ? await tmdb.searchTV(b.title) : await tmdb.searchMovies(b.title);
    const d = pickExact(b, results);
    if (d.status === 'matched') return { ...d, type };
    // Same title twice in the preferred type: the other type would only add a third guess.
    if (d.status === 'ambiguous') return d;
  }
  return { status: 'no_match', reason: 'no_exact_title' };
}
