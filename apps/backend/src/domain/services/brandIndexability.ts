/**
 * Roadmap A8: whether a programme brand deserves an indexable `/programas/:slug` page, and why. Pure: the facts come
 * from scripts/brand-indexability.ts (one aggregation over tv_read_airings plus the brand row).
 */
import { parseEpisodeTitle } from './canonicalBrand';

export const SPANISH_SCOPES = ['national_tdt', 'regional', 'spanish_pay', 'spanish_ott'] as const;
export const MIN_AIRINGS_30D = 5;
export const MIN_SYNOPSIS_CHARS = 200;

export type IndexableReason = 'tmdb_linked' | 'editorial' | 'airings_and_synopsis';
export type NotIndexableReason = 'generic_title' | 'episode_title' | 'film' | 'work_page_exists' | 'no_recent_airings' | 'not_spanish_market' | 'thin';

/** "Episodio 38", "T20 - Episodio 19", "Capítulo 5": an episode label with no programme name to split off. */
const BARE_EPISODE = /^(?:[ST]\d{1,2}\s*[-·:]?\s*)?(?:episodio|cap[ií]tulo|ep\.?)\s*\d+$/i;

export interface BrandIndexabilityFacts {
  title: string;
  tmdbId?: number | null;
  editorial?: { presenters?: unknown[]; summary?: string | null } | null;
  /** From the last 30 days of airings. */
  airings30d: number;
  scopes: string[];
  /** Some airing of the brand is resolved to a generic title ("Cine", "Película"…). */
  generic: boolean;
  /** Some airing links a verified `/peliculas|/series` page: that page is the destination (B2 301s to it). */
  workPage: boolean;
  /** The brand's catalogue work is a film: its page is the `/peliculas` one, never a programme page. */
  film?: boolean;
  /** The longest synopses seen, longest first. */
  synopses: string[];
}

export type BrandIndexability =
  | { indexable: true; reason: IndexableReason }
  | { indexable: false; reason: NotIndexableReason };

// Words frequent in one language and rare in the others; shared words (de, la, que, en…) would not tell them apart.
const MARKERS: Record<string, string[]> = {
  es: ['y', 'los', 'las', 'por', 'con', 'como', 'más', 'pero', 'sus', 'este', 'esta', 'también', 'cuando', 'muy', 'desde', 'hasta', 'sobre', 'entre', 'donde', 'porque', 'nuevo', 'nueva', 'su'],
  ca: ['i', 'els', 'les', 'amb', 'per', 'és', 'més', 'però', 'seu', 'seva', 'aquest', 'aquesta', 'també', 'quan', 'molt', 'dels', 'als', 'nou', 'nova'],
  gl: ['unha', 'non', 'cun', 'máis', 'tamén', 'moi', 'os', 'do', 'dos', 'das', 'na', 'pola', 'polo'],
  eu: ['eta', 'du', 'ez', 'bat', 'dira', 'izan', 'ere', 'baina', 'hau', 'ditu', 'zuen', 'egin', 'zen', 'bere', 'gure'],
  fr: ['le', 'les', 'des', 'et', 'est', 'une', 'pour', 'dans', 'qui', 'sur', 'avec', 'pas', 'plus', 'ses', 'sont', 'mais', 'cette', 'au', 'aux', 'du'],
  en: ['the', 'and', 'of', 'to', 'is', 'in', 'that', 'with', 'for', 'on', 'his', 'her', 'are', 'this', 'from', 'they', 'their'],
};
const MARKER_SETS = Object.entries(MARKERS).map(([lang, words]) => [lang, new Set(words)] as const);

/** Language of a text by marker-word counts; 'unknown' when no language leads clearly. */
export function detectLanguage(text: string): string {
  const tokens = text.toLowerCase().match(/[\p{L}·]+/gu) ?? [];
  const scores = MARKER_SETS.map(([lang, set]) => [lang, tokens.filter((t) => set.has(t)).length] as const).sort((a, b) => b[1] - a[1]);
  const [[lang, best], [, second]] = scores;
  return best >= 2 && best > second ? lang : 'unknown';
}

export const spanishSynopsisChars = (synopses: string[]): number =>
  Math.max(0, ...synopses.filter((s) => detectLanguage(s) === 'es').map((s) => s.trim().length));

/** The rule, in order: the first failing gate names the reason; otherwise the first evidence that qualifies. */
export function computeBrandIndexability(f: BrandIndexabilityFacts): BrandIndexability {
  const title = String(f.title ?? '').trim();
  // "[object Object]": a feed that sent a structure where the title goes.
  if (f.generic || !title || title.startsWith('[object ')) return { indexable: false, reason: 'generic_title' };
  if (BARE_EPISODE.test(title) || parseEpisodeTitle(title).seriesTitle !== title) return { indexable: false, reason: 'episode_title' };
  if (f.film) return { indexable: false, reason: 'film' };
  if (f.workPage) return { indexable: false, reason: 'work_page_exists' };
  if (!f.airings30d) return { indexable: false, reason: 'no_recent_airings' };
  if (!f.scopes.some((s) => (SPANISH_SCOPES as readonly string[]).includes(s))) return { indexable: false, reason: 'not_spanish_market' };
  if (f.tmdbId) return { indexable: true, reason: 'tmdb_linked' };
  if (f.editorial?.presenters?.length || f.editorial?.summary) return { indexable: true, reason: 'editorial' };
  if (f.airings30d >= MIN_AIRINGS_30D && spanishSynopsisChars(f.synopses) >= MIN_SYNOPSIS_CHARS) return { indexable: true, reason: 'airings_and_synopsis' };
  return { indexable: false, reason: 'thin' };
}
