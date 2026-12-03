import type { MediaCatalogEntry } from '@/domain/entities/MediaCatalogEntry';
import type { MediaCatalogUpsertInput } from '@/domain/repositories/IMediaCatalogRepository';
import type { TMDBDetailResult } from '@/infrastructure/external/TMDBService';
import { detailToUpsert } from './MediaCatalogService';

/** Roadmap A5: the TMDB calls the job needs (TMDBService, or a stub in tests). */
export interface TmdbDetailSource {
  getMovieById(tmdbId: number, language?: string): Promise<TMDBDetailResult | null>;
  getTVById(tmdbId: number, language?: string): Promise<TMDBDetailResult | null>;
}

export interface TmdbDetailDeps {
  tmdb: TmdbDetailSource;
  /** Absent on a dry run: nothing is written. */
  upsert?: (input: MediaCatalogUpsertInput) => Promise<unknown>;
  /** Pause after every TMDB call (rate limit). */
  delayMs: number;
  sleep?: (ms: number) => Promise<void>;
}

/** What a reader of the programme page gets from a row; a change in any of these is a change worth counting. */
export interface DetailView {
  cast: number;
  creators: string;
  seasons?: number;
  networks: string;
  synopsis: string;
  poster: boolean;
  backdrop: boolean;
}

export interface TmdbDetailReport {
  candidates: number;
  fetched: number;
  notFound: number;
  changed: number;
  englishSynopsis: number;
  /** Catalogue row ids that had no cast and get one. */
  gainedCastIds: string[];
  /** Rows whose field differs, per field. */
  fieldChanges: Partial<Record<keyof DetailView, number>>;
  examples: Array<{ tmdbType: 'movie' | 'tv'; tmdbId: number; title: string; before: DetailView; after: DetailView }>;
}

// The length stands in for the text; only an English fallback is labelled (a Spanish or EPG text is the same to a reader).
const synopsisView = (text?: string, language?: string) => (text?.trim() ? `${language === 'en' ? 'en:' : ''}${text.trim().length}` : '');

export function viewOfEntry(entry: MediaCatalogEntry): DetailView {
  return {
    cast: entry.castSummary.length,
    creators: entry.creators.join(', '),
    seasons: entry.numberOfSeasons,
    networks: entry.networks.join(', '),
    synopsis: synopsisView(entry.synopsis, entry.synopsisLanguage),
    poster: Boolean(entry.posterPath),
    backdrop: Boolean(entry.backdropPath),
  };
}

/** The row after the upsert: a field the input leaves undefined keeps its stored value (see the repository). */
function viewAfter(before: MediaCatalogEntry, input: MediaCatalogUpsertInput): DetailView {
  return {
    cast: (input.castSummary ?? before.castSummary).length,
    creators: (input.creators ?? before.creators).join(', '),
    seasons: input.numberOfSeasons ?? before.numberOfSeasons,
    networks: (input.networks ?? before.networks).join(', '),
    synopsis: input.synopsis !== undefined
      ? synopsisView(input.synopsis, input.synopsisLanguage)
      : synopsisView(before.synopsis, before.synopsisLanguage),
    poster: Boolean(input.posterPath ?? before.posterPath),
    backdrop: Boolean(input.backdropPath ?? before.backdropPath),
  };
}

/**
 * Fetches the full TMDB detail (credits, created_by, seasons, networks, es-ES overview with an English fallback) of each
 * catalogue row (English overview only when the row has no synopsis at all), in the given order, and writes it unless this is a dry run. One row's failure never stops the batch.
 */
export async function enrichCatalogDetails(entries: MediaCatalogEntry[], deps: TmdbDetailDeps, exampleCount = 10): Promise<TmdbDetailReport> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const report: TmdbDetailReport = { candidates: entries.length, fetched: 0, notFound: 0, changed: 0, englishSynopsis: 0, gainedCastIds: [], fieldChanges: {}, examples: [] };
  const call = async (type: 'movie' | 'tv', id: number, language?: string) => {
    const result = await (type === 'tv' ? deps.tmdb.getTVById(id, language) : deps.tmdb.getMovieById(id, language)).catch(() => null);
    await sleep(deps.delayMs);
    return result;
  };

  for (const entry of entries) {
    const type = entry.tmdbType;
    const id = entry.tmdbId;
    if (!type || !id) continue;
    const detail = await call(type, id);
    if (!detail) {
      report.notFound += 1;
      continue;
    }
    report.fetched += 1;
    // English only fills an empty row: a Spanish EPG synopsis beats a foreign-language one.
    const english = detail.overview?.trim() || entry.synopsis?.trim() ? undefined : (await call(type, id, 'en-US'))?.overview;
    const input = detailToUpsert(detail, type, english);
    if (!input) continue;
    if (input.synopsisLanguage === 'en') report.englishSynopsis += 1;

    const before = viewOfEntry(entry);
    const after = viewAfter(entry, input);
    if (!before.cast && after.cast) report.gainedCastIds.push(entry.id);
    const diff = (Object.keys(before) as Array<keyof DetailView>).filter((key) => before[key] !== after[key]);
    if (diff.length) {
      report.changed += 1;
      for (const key of diff) report.fieldChanges[key] = (report.fieldChanges[key] ?? 0) + 1;
      if (report.examples.length < exampleCount) report.examples.push({ tmdbType: type, tmdbId: id, title: entry.title, before, after });
    }
    // Written even when nothing visible changed: the write stamps `lastEnrichedAt`, so the row leaves the queue.
    if (deps.upsert) await deps.upsert(input);
  }
  return report;
}

const PRESENTER_ROLE = /\b(host|co-host|presenter|presentador|presentadora|copresentador|copresentadora)\b/i;

/** TV credits whose role names a presenter ("Self - Host", "Presentador"). Nobody is inferred from billing order. */
export function tmdbPresenters(detail: TMDBDetailResult | null | undefined): string[] {
  if (!detail?.name) return []; // TV details carry `name`, films `title`

  return (detail.credits?.cast || []).filter((member) => PRESENTER_ROLE.test(member.character || '')).map((member) => member.name);
}
