/**
 * Roadmap A2: the programme brand is the programme, not the episode. The split reuses `parseEpgTitle` and keeps only
 * explicit evidence: a high-confidence season/episode marker ("Aída T6 E92 · Héroe por delincuente"), or a trailing
 * "parte N" confirming a " : " / " - " separator the parser leaves uncertain. A bare " · ", colon or dash never splits.
 */
import exceptions from '@/shared/data/brand-split-exceptions.json';
import { buildProgramBrandKey, normalizeTvToken } from '@/shared/utils/tvMetadata';
import { parseEpgTitle } from './contentIdentity';

export interface EpisodeParts {
  seriesTitle: string;
  season?: number;
  episode?: number;
  episodeTitle?: string;
}

const NEVER_SPLIT = new Set((exceptions as string[]).map((t) => normalizeTvToken(t, ' ')));
const TRAILING_PART = /\bparte\s+\d{1,2}\)?$/i;
const SPORTS_SEASON = /^(.+?)\s*\(T\d{2}\/\d{2}\)(?::\s*(.+))?$/;
const EPISODE_MARKER =/^(?:cap[ií]tulo|episodio|ep\.?)\s*\d+\b|\b[ST]\d{1,2}\s*E\d{1,4}\b/i;

export function parseEpisodeTitle(title: string | null | undefined): EpisodeParts {
  const raw = String(title ?? '').trim();
  if (!raw || NEVER_SPLIT.has(normalizeTvToken(raw, ' '))) return { seriesTitle: raw };
  // "Liga F (T26/27): Atlético - Badalona": a sports season (2026/27), not season 26 of a series.
  const sport = SPORTS_SEASON.exec(raw);
  if (sport) return { seriesTitle: sport[1], ...(sport[2] ? { episodeTitle: sport[2] } : {}) };
  const p = parseEpgTitle(raw);
  // "Atrápame si puedes · Capítulo 114": the separator is confirmed by the marker after it.
  const markedSeparator = p.evidenceSource === 'title_separator' && EPISODE_MARKER.test(p.episodeTitle ?? '');
  if (p.resolutionState === 'episode' && (p.confidence === 'high' || markedSeparator) && p.proposedWorkTitle) {
    return {
      seriesTitle: p.proposedWorkTitle,
      ...(p.seasonNumber !== undefined ? { season: p.seasonNumber } : {}),
      ...(p.episodeNumber !== undefined ? { episode: p.episodeNumber } : {}),
      ...(p.episodeTitle ? { episodeTitle: p.episodeTitle } : {}),
    };
  }
  if (p.resolutionState === 'uncertain' && p.uncertainSplit && TRAILING_PART.test(raw)) {
    return { seriesTitle: p.uncertainSplit.workTitle, episodeTitle: p.uncertainSplit.episodeTitle };
  }
  return { seriesTitle: raw };
}

export interface StoredBrand {
  brandKey: string;
  title: string;
  tmdbId?: number | null;
  titleAliases?: string[];
  legacyBrandKeys?: string[];
  assets?: { poster?: unknown } & Record<string, unknown>;
}

export interface BrandMergePlan {
  canonicalKey: string;
  seriesTitle: string;
  members: StoredBrand[];
  base: StoredBrand;
  tmdbId?: number;
  /** Members carried different tmdbIds (per-episode TMDB matches): merged with none, so A4 re-matches the brand. */
  droppedTmdbIds?: number[];
}

/**
 * Groups stored brands by their canonical key. Only groups that change something are returned: a group whose single
 * member already has the canonical key needs nothing.
 */
export function planCanonicalBrands(brands: StoredBrand[]): BrandMergePlan[] {
  const groups = new Map<string, StoredBrand[]>();
  for (const b of brands) {
    const key = buildCanonicalBrandKey(b.title);
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(b);
  }
  const plans: BrandMergePlan[] = [];
  for (const [canonicalKey, members] of groups) {
    const seriesTitle = parseEpisodeTitle(members[0].title).seriesTitle;
    // A lone row already on its key still needs its title fixed when it is an episode title ("Los Simpson T35 E4").
    if (members.length === 1 && members[0].brandKey === canonicalKey && members[0].title === seriesTitle) continue;
    const tmdbIds = [...new Set(members.map((m) => m.tmdbId).filter((v): v is number => typeof v === 'number'))];
    const conflict = tmdbIds.length > 1;
    // Keep the best assets: the existing canonical row, else a TMDB-linked member, else one with a poster.
    const base =
      members.find((m) => m.brandKey === canonicalKey) ??
      (conflict ? undefined : members.find((m) => typeof m.tmdbId === 'number')) ??
      members.find((m) => m.assets?.poster) ??
      members[0];
    plans.push({
      canonicalKey, seriesTitle, members, base,
      ...(conflict ? { droppedTmdbIds: tmdbIds } : tmdbIds.length ? { tmdbId: tmdbIds[0] } : {}),
    });
  }
  return plans;
}

/** Brand key of the programme an airing belongs to. `buildProgramBrandKey` stays as is: content identity keys use it. */
export function buildCanonicalBrandKey(title: string | null | undefined): string {
  return buildProgramBrandKey(parseEpisodeTitle(title).seriesTitle || title);
}
