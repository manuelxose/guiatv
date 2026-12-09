import { cleanEpgDescription } from '../../shared/utils/epgDescription';
import { LegacyEnrichmentService } from './LegacyEnrichmentService';
import { IChannelRepository } from '@/domain/repositories/IChannelRepository';
import { ICacheRepository } from '@/domain/repositories/ICacheRepository';
import {
  CatalogAiringDTO,
  CatalogContentType,
  CatalogDetailDTO,
  CatalogDetailEnrichmentDTO,
  CatalogItemDTO,
  CatalogPlatformDTO,
  CatalogProviderDTO,
  CatalogQueryResultDTO,
  CatalogSuggestionDTO,
  CatalogWhereToWatchDTO,
  CATALOG_PLATFORM_NAME_MAP,
  CATALOG_PLATFORM_REGISTRY,
} from '../dto/CatalogDTO';
import {
  buildProgramCatalogId,
  buildTmdbCatalogId,
  normalizeInteractionContentId,
  parseCatalogId,
} from './CatalogIdentity';
import {
  TMDBDetailResult,
  TMDBResult,
  TMDBService,
} from '@/infrastructure/external/TMDBService';
import {
  StreamingProvidersService,
  WatchProvidersResult,
} from '@/infrastructure/external/StreamingProvidersService';
import {
  genreLabelsMatch,
  MOVIE_GENRE_NAME_TO_TMDB_ID,
  normalizeGenreList,
  TV_GENRE_NAME_TO_TMDB_ID,
} from '@/shared/taxonomy/genreTaxonomy';
import { IUserContentInteractionRepository } from '@/domain/repositories/IUserContentInteractionRepository';
import { DateUtils } from '@/shared/utils/dateUtils';
import { NotFoundError } from '@/shared/errors';
import { UserListItemModel } from '@/infrastructure/database/models/UserListItem.model';
import { UserListModel } from '@/infrastructure/database/models/UserList.model';
import { UserContentInteractionModel } from '@/infrastructure/database/models/UserContentInteraction.model';
import { aggregateFriendActivity, findFolloweeIds } from './SocialSummaryQuery';
import { UserProfileModel } from '@/infrastructure/database/models/UserProfile.model';
import { buildCatalogAssetSet, buildSearchTokens, slugLookupTokens } from '@/shared/utils/tvMetadata';
import { l1Cache } from '@/infrastructure/cache/L1Cache';
import { TvReadItemDTO, TvReadView } from '../dto/TvReadDTO';
import { TvReadQueryService, isConsumerVisibleTvReadItem } from './TvReadQueryService';
import { TVReadAiringModel } from '@/infrastructure/database/models/TVReadAiring.model';
import type { ProgrammeEditorial } from '@/domain/services/programmeEditorial';
import { ownPoster } from '@/domain/services/ownPoster';
import { TVProgramBrandModel } from '@/infrastructure/database/models/TVProgramBrand.model';
import { MediaCatalogModel } from '@/infrastructure/database/models/MediaCatalogEntry.model';
import { rankRelatedProgrammes } from '@/domain/services/relatedProgrammes';
import mongoose from 'mongoose';
import { MediaCatalogService } from './MediaCatalogService';
import { tmdbPresenters } from './TmdbDetailEnrichment';
import { addPhaseReport, measureTiming } from '@/shared/utils/performanceTiming';
import { PhaseRecorder } from '@/shared/utils/phaseTimer';
import { timeStep } from '@/shared/utils/stepTimeline';
import { catalogueShape, recordCatalogueQuery, type CatalogueOutcome } from '@/shared/utils/catalogueDiagnostics';
import { performance } from 'node:perf_hooks';
import { logger } from '@/shared/utils/logger';
import { titleIdentityKey } from '@/domain/services/contentIdentity';
import { airingDetailSlug, buildDetailPath, episodeWorkTitle, inferContentType, normalizeToken, programDetailPath, slugify, slugifyTitle } from '@/domain/services/detailPath';
import type { IndexableSlugs } from './IndexableBrandSlugs';
import { programmeCanonicalSlug, programmeDisposition, programmePolicyApplies, programmeSeo, type ProgrammeDisposition } from './ProgrammeSeoPolicy';
import { readWorkSeo, workPolicyApplies } from './WorkSeoPolicy';
import { RelatedWorkIndex, relatedWorkIndex } from './RelatedWorks';
import type { ChannelFeedAliasResolver, FeedAliasTarget } from './ChannelFeedAliases';

export interface CatalogQueryParams {
  userId?: string;
  q?: string;
  types?: string[];
  genres?: string[];
  platforms?: string[];
  availability?: string[];
  date?: string;
  timeSlot?: string;
  sort?: string;
  page?: number;
  limit?: number;
}

export interface ResolveRecommendationInput {
  title: string;
  type?: 'movie' | 'series' | 'program';
  platform?: string;
  channel?: string;
}

interface CatalogPreferences {
  favoriteGenres: Set<string>;
  preferredPlatforms: Set<string>;
  excludeSeen: Set<string>;
}

// Canonical alias -> TMDB discover genre id tables, sourced from the shared
// genre taxonomy (single source of truth, see shared/taxonomy/genreTaxonomy).
const MOVIE_GENRE_IDS = MOVIE_GENRE_NAME_TO_TMDB_ID;
const TV_GENRE_IDS = TV_GENRE_NAME_TO_TMDB_ID;

export class CatalogService {
  private readonly ttlSeconds = 600;
  private readonly suggestionTtlSeconds = 300;
  private readonly hotCacheTtlMs = 30_000;
  private readonly channelMapTtlMs = 60_000;
  // Negative-result cache for /catalog/slug lookups: short enough that a genuinely
  // newly-added item doesn't stay "missing" for long, long enough to absorb the
  // repeated 404 traffic (mostly bots with userAgent "node") that was hammering the
  // uncached TMDB fallback and driving guiatv-api into repeated OOM crash-loops.
  private readonly slugNotFoundTtlSeconds = 6 * 60 * 60; // 6 hours
  // De-dupes identical concurrent /catalog/slug lookups (e.g. bot bursts hitting the
  // same missing slug in parallel) so N simultaneous requests share one TMDB/DB
  // lookup instead of each independently paying the up-to-8s TMDB timeout.
  private readonly inFlightSlugLookups = new Map<string, Promise<CatalogDetailDTO>>();

  constructor(
    private readonly channelRepository: IChannelRepository,
    private readonly cacheRepository: ICacheRepository,
    private readonly tmdbService: TMDBService,
    private readonly streamingProvidersService: StreamingProvidersService,
    private readonly interactionRepository: IUserContentInteractionRepository,
    private readonly tvReadQueryService: TvReadQueryService,
    // Optional: routes TMDB detail lookups through the local persistent media
    // catalog (L1 -> Redis -> Mongo -> TMDB) instead of hitting TMDB directly
    // on every request. Falls back to the old direct-TMDB behavior when absent
    // so existing tests/call sites that don't pass it keep working unchanged.
    private readonly mediaCatalogService?: MediaCatalogService,
    private readonly legacyEnrichment?: LegacyEnrichmentService,
    /** M10-B: the indexable works the "Relacionados" rail of a work page may link (RelatedWorks). */
    private readonly relatedWorks: Pick<RelatedWorkIndex, 'get'> = relatedWorkIndex,
    /**
     * M10-D: today's verified feed aliases, so a work page names the channel GuíaTV publishes instead of the
     * second feed. Without it every airing is served under its own channel, exactly as before M10-D.
     */
    private readonly channelFeedAliases?: Pick<ChannelFeedAliasResolver, 'current'>,
    /** B1: an airing links only the programme page of a brand stored as indexable (A8); absent = the disposition alone. */
    private readonly indexableSlugs?: IndexableSlugs
  ) {}

  /** Never waits nor fails the page, same contract the TV surfaces use. */
  private feedAliases(): Map<string, FeedAliasTarget> {
    try {
      return this.channelFeedAliases?.current('today') ?? new Map();
    } catch {
      return new Map();
    }
  }

  /**
   * M10-D: the channel a work page should name for an airing. The airing itself is real and is kept — the two
   * feeds carry the same schedule, which is what made the pair a verified alias — but its channel page answers a
   * 301, so naming the alias made the work page link a redirect. The TV surfaces already refuse to list an alias
   * among related channels; this is the same rule for the airings of a work page.
   */
  private canonicalChannelOf(channel: TvReadItemDTO['channel']): TvReadItemDTO['channel'] {
    const target = this.feedAliases().get(channel.id);
    if (!target) return channel;
    return { ...channel, id: target.id, name: target.name ?? channel.name, normalizedName: target.normalizedName };
  }

  /** Single choke point for TMDB *detail* fetches (movie/tv by id) so the
   * local-catalog-first strategy applies uniformly across the service. */
  private async fetchTmdbDetail(
    tmdbId: number,
    type: 'movie' | 'tv'
  ): Promise<TMDBDetailResult | null> {
    if (this.mediaCatalogService) {
      return this.mediaCatalogService.getDetail(tmdbId, type);
    }
    return type === 'movie'
      ? this.tmdbService.getMovieById(tmdbId)
      : this.tmdbService.getTVById(tmdbId);
  }

  /**
   * TMDB-free variant for the critical path of a program/EPG detail page: the
   * page already has real data to render from the airing itself, so TMDB
   * detail (cast/synopsis/runtime) is a nice-to-have enhancement, never a
   * blocker. Returns null immediately when nothing is cached locally yet —
   * `getLocalOnly` schedules its own background refresh for next time.
   */
  private async fetchLocalTmdbDetail(
    tmdbId: number,
    type: 'movie' | 'tv'
  ): Promise<TMDBDetailResult | null> {
    if (!this.mediaCatalogService) {
      return null;
    }
    return this.mediaCatalogService.getLocalOnly(tmdbId, type);
  }

  getPlatforms(): CatalogPlatformDTO[] {
    return CATALOG_PLATFORM_REGISTRY;
  }

  /**
   * M13-B1: the original body is `runQuery`, unchanged apart from the phase spans. Phases (`cache_lookup`, `parallel` =
   * the Promise.all below, its legs `channels` / `preferences` / `programme` (`tvread` inside it) / `streaming`
   * (`tmdb_discover` and `providers` inside it), `transform`, `workpaths`, `interactions`, `cache_set`) are wall-clock
   * unions: parallel legs overlap and do not add up to `total`. Reported to `Server-Timing` as `cat_*`, to the logs and to
   * `/v2/health/metrics`; a diagnostics failure never changes the result.
   */
  async query(params: CatalogQueryParams): Promise<CatalogQueryResultDTO> {
    const recorder = new PhaseRecorder();
    const startedAt = performance.now();
    let outcome: CatalogueOutcome = 'error';
    let resolvedQuery: Required<CatalogQueryParams> | undefined;
    try {
      // M13-B5a: a named step, so a stall that overlaps a catalogue query shows it even when no tvread step was running.
      return await timeStep('catalog.query', () => this.runQuery(params, recorder, (resolvedOutcome, normalized) => {
        outcome = resolvedOutcome;
        resolvedQuery = normalized;
      }), { background: true, minMs: 100 });
    } catch (error) {
      outcome = 'error';
      throw error;
    } finally {
      try {
        const phases = recorder.report();
        const totalMs = performance.now() - startedAt;
        addPhaseReport('cat_', { ...phases, total: { count: 1, wallMs: Math.round(totalMs * 10) / 10, sumMs: totalMs, maxMs: totalMs } });
        recordCatalogueQuery({ outcome, totalMs, phases, shape: catalogueShape(resolvedQuery ?? {}) });
      } catch {
        // Diagnostics must not change the outcome of the query.
      }
    }
  }

  private async runQuery(
    params: CatalogQueryParams,
    recorder: PhaseRecorder,
    resolved: (outcome: CatalogueOutcome, normalized: Required<CatalogQueryParams>) => void
  ): Promise<CatalogQueryResultDTO> {
    const normalized = this.normalizeQuery(params);
    const hotCacheKey = this.buildHotCatalogCacheKey(normalized);
    if (hotCacheKey) {
      const hotCached = l1Cache.get(hotCacheKey) as CatalogQueryResultDTO | undefined;
      if (hotCached) {
        resolved('l1_hit', normalized);
        return hotCached;
      }
    }
    const cacheKey = `catalog:query:v2:${JSON.stringify(normalized)}`;
    const cached = await recorder.span('cache_lookup', () => this.cacheRepository.get<CatalogQueryResultDTO>(cacheKey));
    if (cached) {
      if (hotCacheKey) {
        l1Cache.set(hotCacheKey, cached, this.hotCacheTtlMs);
      }
      resolved('cache_hit', normalized);
      return cached;
    }
    resolved('miss', normalized);

    const [preferences, programItems, streamingItems] = await recorder.span('parallel', () => Promise.all([
      recorder.span('preferences', () => this.loadPreferences(normalized.userId)),
      normalized.types.includes('program')
        ? recorder.span('programme', () => this.loadProgramItems(normalized, recorder))
        : Promise.resolve([]),
      recorder.span('streaming', () => this.loadStreamingItems(normalized, recorder)),
    ]));

    // M13-B5c: the channel map (every channel hydrated as a Mongoose document, ~4 s of main-thread CPU in production, rebuilt
    // whenever its 60 s in-process copy expired) is read only by the last step of `mergeItems`, for an item that has
    // airings but no channel. Program items always carry their channel and TMDB items carry no airings, so it is loaded
    // only when an item could need it; the result is identical either way.
    const channelMap = [...programItems, ...streamingItems].some((item) => !item.channel && item.airings?.length)
      ? await recorder.span('channels', () => this.loadChannelMap())
      : new Map<string, any>();

    const { scored, total, startIndex, tmdbPaged } = recorder.sync('transform', () => {
      const merged = this.mergeItems(
        [...programItems, ...streamingItems],
        channelMap
      );
      const sorted = merged
        .map((item) => ({
          item,
          score: this.computeScore(item, normalized.sort, preferences),
        }))
        .sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title, 'es'))
        .map((entry) => entry.item)
        .filter((item) => this.matchesAvailability(item, normalized.availability))
        .filter((item) => this.matchesPlatforms(item, normalized.platforms))
        .filter((item) => this.matchesGenres(item, normalized.genres))
        .filter((item) => this.matchesSeenFilter(item, normalized.sort, preferences));
      // Streaming-only queries already fetched TMDB page `page`: slicing it again by page left page 2+ empty.
      const tmdbPaged = !normalized.types.includes('program');
      return { scored: sorted, total: sorted.length, startIndex: tmdbPaged ? 0 : (normalized.page - 1) * normalized.limit, tmdbPaged };
    });
    const paged = await recorder.span('workpaths', () => this.markUnresolvedWorkPaths(scored.slice(startIndex, startIndex + normalized.limit)));
    const withInteractions = await recorder.span('interactions', () => this.attachUserInteractions(
      paged,
      normalized.userId
    ));

    const response: CatalogQueryResultDTO = recorder.sync('response_build', () => ({
      items: withInteractions,
      meta: {
        page: normalized.page,
        limit: normalized.limit,
        total,
        // shortcut: a full TMDB page (~20, hydrated ≥16) is taken as "there is a next page"; TMDB's total_pages would be exact.
        hasMore: tmdbPaged ? streamingItems.length >= 16 && normalized.page < 500 : startIndex + normalized.limit < total,
      },
      availableGenres: Array.from(
        new Set(
          scored.flatMap((item) => item.genres).map((genre) => String(genre || '').trim())
        )
      )
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b, 'es')),
      availablePlatforms: this.getPlatforms(),
    }));

    await recorder.span('cache_set', () => this.cacheRepository.set(cacheKey, response, this.ttlSeconds));
    if (hotCacheKey) {
      l1Cache.set(hotCacheKey, response, this.hotCacheTtlMs);
    }
    return response;
  }

  async suggest(
    q: string,
    userId?: string,
    limit: number = 8
  ): Promise<CatalogSuggestionDTO[]> {
    const normalizedQuery = String(q || '').trim();
    if (!normalizedQuery) {
      return [];
    }

    const cacheKey = `catalog:suggest:v2:${normalizedQuery.toLowerCase()}:${userId || 'anon'}:${limit}`;
    const cached = await this.cacheRepository.get<CatalogSuggestionDTO[]>(cacheKey);
    if (cached) {
      return cached;
    }

    const result = await this.query({
      userId,
      q: normalizedQuery,
      types: ['movie', 'series'],
      limit,
      page: 1,
      sort: 'popular',
    });

    const suggestions = result.items.slice(0, limit).map((item) => ({
      catalogId: item.catalogId,
      source: item.source,
      contentType: item.contentType,
      title: item.title,
      slug: item.slug,
      detailPath: item.detailPath,
      subtitle:
        item.source === 'program'
          ? item.channel?.name || item.start
          : item.primaryPlatforms[0] || item.genres[0],
      image: item.image || item.assets?.poster?.url || item.assets?.backdrop?.url,
      primaryPlatforms: item.primaryPlatforms,
    }));

    await this.cacheRepository.set(cacheKey, suggestions, this.suggestionTtlSeconds);
    return suggestions;
  }

  async getDetail(
    catalogId: string,
    userId?: string,
    options: { legacyEnrichment?: boolean } = {}
  ): Promise<CatalogDetailDTO> {
    const parsed = parseCatalogId(catalogId);
    if (!parsed) {
      throw new NotFoundError('Catalog item', catalogId);
    }

    if (parsed.source === 'program' && parsed.programId) {
      const detail = await this.getProgramDetail(parsed.programId, userId);
      return options.legacyEnrichment === false ? detail : this.withLegacyEnrichment(detail);
    }

    if (parsed.source === 'tmdb' && parsed.tmdbId && parsed.tmdbType) {
      const detail = await this.getTmdbDetail(parsed.tmdbId, parsed.tmdbType, userId);
      return options.legacyEnrichment === false ? detail : this.withLegacyEnrichment(detail);
    }

    throw new NotFoundError('Catalog item', catalogId);
  }

  /**
   * Phase 3E: verified additions to the legacy payload, behind `CONTENT_LEGACY_ENRICHMENT_ENABLED`. Applied at the
   * public entry points (`getDetail`, `getBySlug`) so every route to a legacy page shares it; it never throws and
   * returns the payload untouched when off, unbound or unavailable (see `LegacyEnrichmentService`).
   */
  private async withLegacyEnrichment(detail: CatalogDetailDTO, requestedSlug?: string): Promise<CatalogDetailDTO> {
    if (!this.legacyEnrichment) return detail;
    const tmdbType = detail.source === 'tmdb'
      ? (detail.contentType === 'movie' ? 'movie' : 'tv')
      : this.resolveProgramTmdbType(detail.contentType, detail.tmdbId);
    const slugBound = requestedSlug === undefined
      ? undefined
      : [detail.slug, this.slugify(detail.title), this.slugifyTitle(detail.title)].includes(requestedSlug);
    return this.legacyEnrichment.apply(detail, { tmdbType, slugBound });
  }

  async getBySlug(
    contentType: CatalogContentType,
    slug: string,
    userId?: string
  ): Promise<CatalogDetailDTO> {
    const validTypes: CatalogContentType[] = ['movie', 'series', 'program'];
    if (!validTypes.includes(contentType)) {
      throw new NotFoundError('Content type', contentType);
    }

    const searchText = String(slug || '').replace(/-/g, ' ').trim();
    if (!searchText) {
      throw new NotFoundError('Catalog item', slug);
    }

    const negativeCacheKey = this.buildSlugNotFoundCacheKey(contentType, slug);
    // Programme availability changes with every schedule refresh. A persisted
    // negative from yesterday must not hide a programme that is resolvable
    // today; movie/series identities remain stable and keep the cache benefit.
    const cachedNotFound = contentType === 'program'
      ? false
      : await this.cacheRepository.get<boolean>(negativeCacheKey);
    // M10: the guide links slugs a verified local row resolves; a miss cached before that row existed must not 404 them.
    if (cachedNotFound && !(await this.findLocalSlugMatch(searchText, slug, contentType === 'movie' ? 'movie' : 'tv'))) {
      throw new NotFoundError('Catalog item', slug);
    }

    // De-dupe identical concurrent lookups (same contentType+slug+user) so a burst of
    // simultaneous requests for the same not-yet-cached slug doesn't each independently
    // hit TMDB/the DB.
    const inFlightKey = `${contentType}:${slug}:${userId || 'anon'}`;
    const existing = this.inFlightSlugLookups.get(inFlightKey);
    const finish = async (detail: CatalogDetailDTO) => {
      const enriched = await this.withLegacyEnrichment(detail, slug);
      if (contentType !== 'program') {
        // M09-C: a TMDB work page's robots come from its identity and content, not from today's airings. A daily
        // serial resolved through the TV read model is a programme payload and keeps its own rule.
        if (enriched.source !== 'tmdb' || !enriched.tmdbId || !workPolicyApplies(slug)) return enriched;
        return { ...enriched, seo: await readWorkSeo(contentType, slug, enriched.tmdbId, (enriched.airings?.length ?? 0) > 0) };
      }
      const folded = programmeCanonicalSlug(slug, enriched.title);
      // Two titles can fold to one slug ("Último", "Ultimo"): never declare a URL that loads another programme.
      const fold = folded === slug || (await this.programSlugTitle(folded)) === enriched.title;
      const brandIndexable = await this.brandIndexable(fold ? folded : slug);
      return { ...enriched, seo: programmeSeo(slug, { ...enriched, workIndexable: await this.workPathIndexable(enriched), brandIndexable }, process.env, fold) };
    };
    if (existing) {
      return existing.then(finish);
    }

    const lookupPromise = this.resolveBySlug(
      contentType,
      slug,
      searchText,
      userId,
      negativeCacheKey
    ).finally(() => {
      this.inFlightSlugLookups.delete(inFlightKey);
    });
    this.inFlightSlugLookups.set(inFlightKey, lookupPromise);
    return lookupPromise.then(finish);
  }

  /**
   * M09-C: whether the work page a programme would canonicalise to is indexable, on its stable content (the transient
   * `airing` state is not counted; M09-D's recorded broadcast is, as it never expires); undefined when there is no work path or the work policy does not
   * apply to it (the M09-B canonical then stands). A catalogue read failure throws, as on the work page itself.
   */
  private async workPathIndexable(p: { workPath?: string; tmdbId?: number }): Promise<boolean | undefined> {
    const m = /^\/(peliculas|series)\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(p.workPath ?? '');
    if (!m || !p.tmdbId || !workPolicyApplies(m[2])) return undefined;
    return (await readWorkSeo(m[1] === 'peliculas' ? 'movie' : 'series', m[2], p.tmdbId)).disposition === 'indexable';
  }

  /**
   * M10-C: a TMDB catalogue card links `/peliculas|/series/<slug of its title>`, which the page resolves by a local
   * lookup and then a TMDB title search. When that page is known not to show this work, the card must not link it:
   * the slug answered 404 recently (negative cache, and no local row resolves it now: the page's own condition), or a
   * local row for another TMDB id matches the slug (the page could show a namesake). Unknown slugs keep their link.
   * One cache read per card on this page and one batched catalogue read; a read failure leaves the links as they were.
   */
  private async markUnresolvedWorkPaths(items: CatalogItemDTO[]): Promise<CatalogItemDTO[]> {
    // Bounded: a page of cards is at most a few dozen; a large `limit` checks its first 200 TMDB cards.
    const tmdbCards = items
      .filter((item) => item.source === 'tmdb' && item.tmdbId && (item.contentType === 'movie' || item.contentType === 'series'))
      .slice(0, 200);
    if (!tmdbCards.length) return items;
    try {
      const searchText = (slug: string) => String(slug || '').replace(/-/g, ' ').trim();
      const known = this.mediaCatalogService
        ? await this.mediaCatalogService.findKnownMatchesForTitles(tmdbCards.map((item) => searchText(item.slug)))
        : [];
      const unresolved = new Set<string>();
      await Promise.all(tmdbCards.map(async (item) => {
        const tmdbType = item.contentType === 'movie' ? 'movie' : 'tv';
        const locals = known.filter((entry) => entry.tmdbType === tmdbType
          && (this.slugify(entry.title) === item.slug || this.slugifyTitle(entry.title) === item.slug));
        if (locals.length) {
          // The page takes a local row: any row for another TMDB id may be the one it shows.
          if (locals.some((entry) => entry.tmdbId !== item.tmdbId)) unresolved.add(item.catalogId);
          return;
        }
        if (await this.cacheRepository.get<boolean>(this.buildSlugNotFoundCacheKey(item.contentType, item.slug))) unresolved.add(item.catalogId);
      }));
      return unresolved.size
        ? items.map((item) => (unresolved.has(item.catalogId) ? { ...item, workPathUnresolved: true as const } : item))
        : items;
    } catch {
      return items;
    }
  }

  private buildSlugNotFoundCacheKey(
    contentType: CatalogContentType,
    slug: string
  ): string {
    return `catalog:slug:notfound:${contentType}:${slug}`;
  }

  private async resolveBySlug(
    contentType: CatalogContentType,
    slug: string,
    searchText: string,
    userId: string | undefined,
    negativeCacheKey: string
  ): Promise<CatalogDetailDTO> {
    return measureTiming('slug', () =>
      this.resolveBySlugInternal(contentType, slug, searchText, userId, negativeCacheKey)
    );
  }

  /** Resolves a slug against content already known to this system (local
   * media catalog) without ever calling TMDB. Returns the matching tmdbId,
   * or undefined when nothing local matches — the only case that should
   * still fall through to a live TMDB search. */
  private async findLocalSlugMatch(
    searchText: string,
    slug: string,
    tmdbType: 'movie' | 'tv'
  ): Promise<number | undefined> {
    if (!this.mediaCatalogService) {
      return undefined;
    }
    const candidates = await this.mediaCatalogService.findKnownMatchesForTitles([searchText]);
    const match = candidates.find(
      (entry) =>
        entry.tmdbType === tmdbType &&
        (this.slugify(entry.title) === slug || this.slugifyTitle(entry.title) === slug)
    );
    return match?.tmdbId;
  }

  private async resolveBySlugInternal(
    contentType: CatalogContentType,
    slug: string,
    searchText: string,
    userId: string | undefined,
    negativeCacheKey: string
  ): Promise<CatalogDetailDTO> {
    // For TMDB content: check the local media catalog first (titles already
    // seen through EPG, search or a prior detail view) — a slug for known
    // content should never have to pay a live TMDB search. Only a genuinely
    // new-to-this-system title falls through to TMDB.
    if (contentType === 'movie' || contentType === 'series') {
      const tmdbType = contentType === 'movie' ? 'movie' : 'tv';
      const localMatch = await this.findLocalSlugMatch(searchText, slug, tmdbType);
      if (localMatch) {
        return this.getTmdbDetail(localMatch, tmdbType, userId);
      }

      const results = tmdbType === 'movie'
        ? await this.tmdbService.searchMovies(searchText, { page: 1, limit: 10 })
        : await this.tmdbService.searchTV(searchText, { page: 1, limit: 10 });

      const match = results.find(
        (entry) =>
          this.slugify(entry.title || entry.name || '') === slug ||
          this.slugifyTitle(entry.title || entry.name || '') === slug
      );
      if (match) {
        return this.getTmdbDetail(match.id, tmdbType, userId);
      }
      // Fallback: the TV read model. EPG serials are classified as
      // 'series'/'movie' by category inference, but daily serials have no
      // TMDB entry and must still resolve against the TV airings, past ones included.
      const tvFound = await this.programmeSlugItem(searchText, slug, contentType);
      if (tvFound) {
        return this.getProgramDetail(tvFound.id, userId);
      }
      await this.cacheSlugNotFound(negativeCacheKey);
      throw new NotFoundError('Catalog item', slug);
    }

    // For programs, search against the canonical TV read model.
    const found = await this.programmeSlugItem(searchText, slug);
    if (found) {
      return this.getProgramDetail(found.id, userId);
    }

    await this.cacheSlugNotFound(negativeCacheKey);
    throw new NotFoundError('Catalog item', slug);
  }

  /**
   * The airing `/programas/:slug` loads: today, tomorrow, the guide's third day, then the latest airing GuíaTV ever
   * recorded. The last step keeps a broadcast programme's page alive outside the schedule window: an indexed URL that
   * flips 200 ↔ 404 with each EPG refresh reads to Google as unreliable thin content (GSC collapse, 24 Nov 2026).
   * The page, its canonical fold and the sitemap all use this one lookup, so they agree on which URLs answer 200.
   */
  private async programmeSlugItem(searchText: string, slug: string, contentType?: CatalogContentType): Promise<TvReadItemDTO | null> {
    return (
      (await this.findTvReadItemBySlug(searchText, slug, DateUtils.getTodayYYYYMMDD(), contentType)) ??
      (await this.findTvReadItemBySlug(searchText, slug, DateUtils.getTomorrowYYYYMMDD(), contentType)) ??
      (await this.findTvReadItemBySlug(searchText, slug, DateUtils.getAfterTomorrowYYYYMMDD(), contentType)) ??
      (await this.findTvReadItemBySlug(searchText, slug, undefined, contentType))
    );
  }

  /** Title of the airing `/programas/:slug` would load; undefined when it 404s. */
  private async programSlugTitle(slug: string): Promise<string | undefined> {
    return (await this.programmeSlugItem(slug.replace(/-/g, ' '), slug))?.program.title;
  }

  async programSlugResolves(slug: string): Promise<boolean> {
    return (await this.programSlugDisposition(slug)) !== null;
  }

  /** M09-B: the page's ProgrammeSeoPolicy disposition, from the same row `/programas/:slug` loads; null = the page 404s. */
  async programSlugDisposition(slug: string): Promise<ProgrammeDisposition | null> {
    return (await this.programSlugPage(slug))?.disposition ?? null;
  }

  /**
   * B3: the brand's A8 flag for a canonical programme slug; undefined when no flag is stored anywhere or the read fails.
   * shortcut: a brand created after the last A8 run reads as not indexable (same as B1's sitemap); enable BRAND_INDEXABILITY_CRON to keep it fresh.
   */
  private async brandIndexable(slug: string): Promise<boolean | undefined> {
    const slugs = this.indexableSlugs ? await this.indexableSlugs().catch(() => null) : null;
    return slugs ? slugs.has(slug) : undefined;
  }

  /**
   * M10-B: the `/programas/:slug` page of an airing, only when that page is indexed under its own URL (`standalone`, the
   * sitemap rule) and loads this same title. A TMDB-matched, episode or thin programme is never linked from here.
   */
  private async standaloneProgrammePath(title: string): Promise<string | undefined> {
    const slug = slugifyTitle(title);
    if (slug === 'sin-titulo' || !programmePolicyApplies(slug)) return undefined;
    // Airing pages are crawled heavily: one lookup per title per 10 minutes, misses included (bounded map).
    const hit = this.standalonePaths.get(title);
    if (hit && hit.until > Date.now()) return hit.path;
    const indexable = this.indexableSlugs ? await this.indexableSlugs() : null;
    const page = indexable && !indexable.has(slug) ? null : await this.programSlugPage(slug);
    const path = page?.disposition === 'standalone' && page.title === title ? `/programas/${slug}` : undefined;
    if (this.standalonePaths.size >= 5000) this.standalonePaths.clear();
    this.standalonePaths.set(title, { path, until: Date.now() + 10 * 60_000 });
    return path;
  }

  private readonly standalonePaths = new Map<string, { path?: string; until: number }>();

  /**
   * B2: where a dead `/programas/:slug` moved. A2 merged per-episode brands and kept their keys in `legacyBrandKeys`;
   * the target is the canonical brand's page, or straight its work page when that page canonicalises there (no chain).
   * null = no merged brand owns the slug, or the canonical page would not load either.
   */
  async programmeRedirect(slug: string): Promise<string | null> {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return null;
    const brand = await TVProgramBrandModel.findOne({ legacyBrandKeys: slug.replace(/-/g, '_') }, { _id: 0, title: 1 }).lean();
    const target = brand ? slugifyTitle(brand.title) : '';
    if (!target || target === slug || target === 'sin-titulo') return null;
    const found = await this.programmeSlugItem(target.replace(/-/g, ' '), target);
    if (!found || !isConsumerVisibleTvReadItem(found as TvReadItemDTO)) return null;
    const p = (found as TvReadItemDTO).program;
    const page = { title: p.title, workPath: p.workPath, tmdbId: p.tmdbId, synopsis: cleanEpgDescription(p.description) };
    return programmeSeo(target, { ...page, workIndexable: await this.workPathIndexable(page) }).canonicalPath;
  }

  /** The title and disposition of the row `/programas/:slug` loads; null = the page 404s. M10-E: ProgrammeEligibility's lookup. */
  async programSlugPage(slug: string): Promise<{ title: string; disposition: ProgrammeDisposition } | null> {
    const searchText = String(slug || '').replace(/-/g, ' ').trim();
    if (!searchText) return null;
    const found = await this.programmeSlugItem(searchText, slug);
    // The page then loads the item by id (getProgramDetail -> getItem), which answers 404 for an item that is not
    // consumer-visible. The lookup does not apply that rule, so apply it here (same row, no extra query).
    if (!found || !isConsumerVisibleTvReadItem(found as TvReadItemDTO)) return null;
    const p = (found as TvReadItemDTO).program;
    // A TMDB item's page shows the TMDB overview, but any TMDB id already decides the disposition before the synopsis.
    return { title: p.title, disposition: programmeDisposition(programmeCanonicalSlug(slug, p.title), { title: p.title, workPath: p.workPath, tmdbId: p.tmdbId, synopsis: cleanEpgDescription(p.description) }) };
  }

  /**
   * M10: the `/programas/:slug` broadcast page of this TMDB work, only when the page's own lookup resolves the slug to a
   * visible airing that carries the same TMDB id (a homonymous programme is not this work). At most two candidate slugs.
   */
  private async resolveProgrammePath(tmdbId: number, contentType: CatalogContentType, airings: CatalogAiringDTO[]): Promise<string | undefined> {
    // The canonical programme slug (accents folded, M09-B), as the sitemap and airingDetailSlug('program') build it.
    const slugs = [...new Set(airings.map((airing) => slugifyTitle(airing.title)).filter((slug) => slug !== 'sin-titulo'))].slice(0, 2);
    // On the request path: every lookup runs at once; the page's own order (today, then tomorrow) is kept in the result.
    const today = DateUtils.getTodayYYYYMMDD();
    const tomorrow = DateUtils.getTomorrowYYYYMMDD();
    const found = await Promise.all(slugs.map(async (slug) => {
      const searchText = slug.replace(/-/g, ' ');
      const [first, second] = await Promise.all([today, tomorrow].map((date) => this.findTvReadItemBySlug(searchText, slug, date)));
      return { slug, item: (first ?? second) as TvReadItemDTO | null };
    }));
    // TMDB movie and tv ids share one number space: the kind must agree too.
    const match = found.find(({ item }) => item && isConsumerVisibleTvReadItem(item) && item.program?.tmdbId === tmdbId
      && this.inferTvReadContentType(item) === contentType);
    if (!match?.item) return undefined;
    // M10-B: a programme page that declares this work page as its canonical is not linked from it (a link to a
    // non-canonical URL that leads back here); the work page lists the same broadcasts under #emisiones.
    const p = match.item.program;
    const seo = programmeSeo(match.slug, { ...p, workIndexable: await this.workPathIndexable(p) });
    // An unverified identity (`ambiguous`) is not linked as this work's schedule either: the anchor would assert it.
    return seo.canonicalPath === `/programas/${match.slug}` && !(seo.applied && seo.disposition === 'ambiguous') ? seo.canonicalPath : undefined;
  }

  private async cacheSlugNotFound(negativeCacheKey: string): Promise<void> {
    try {
      await this.cacheRepository.set(negativeCacheKey, true, this.slugNotFoundTtlSeconds);
    } catch {
      /* non-fatal: worst case we just re-check TMDB next time */
    }
  }

  async resolveRecommendation(
    input: ResolveRecommendationInput
  ): Promise<CatalogItemDTO | null> {
    const query = String(input.title || '').trim();
    if (!query) {
      return null;
    }

    if (input.type === 'program' || input.channel) {
      return this.resolveTvRecommendation(input);
    }

    const items = await this.query({
      q: query,
      limit: 6,
      page: 1,
      types: input.type ? [input.type] : undefined,
      platforms: input.platform ? [input.platform] : undefined,
      availability: input.channel ? ['live'] : undefined,
      sort: input.channel ? 'airtime' : 'popular',
    });

    return (
      items.items.find((item) => {
        if (input.type && item.contentType !== input.type) {
          return false;
        }
        if (
          input.channel &&
          !String(item.channel?.name || '')
            .toLowerCase()
            .includes(String(input.channel).toLowerCase())
        ) {
          return false;
        }
        return this.normalizeToken(item.title) === this.normalizeToken(query);
      }) ||
      items.items[0] ||
      null
    );
  }

  private async loadProgramItems(
    query: Required<CatalogQueryParams>,
    recorder?: PhaseRecorder
  ): Promise<CatalogItemDTO[]> {
    if (
      !query.types.includes('program') &&
      !query.types.includes('movie') &&
      !query.types.includes('series')
    ) {
      return [];
    }

    const includePrograms =
      !query.availability.length || query.availability.includes('live');
    if (!includePrograms) {
      return [];
    }

    const items = recorder
      ? await recorder.span('tvread', () => this.loadTvReadItems(query))
      : await this.loadTvReadItems(query);
    const filtered = items
      .filter((item) => {
        const type = this.inferTvReadContentType(item);
        if (!query.types.includes('program') && type === 'program') {
          return false;
        }
        if (!query.types.includes(type)) {
          return false;
        }
        if (query.timeSlot && !this.tvReadItemMatchesTimeSlot(item, query.timeSlot)) {
          return false;
        }
        if (query.q && !this.tvReadItemMatchesQuery(item, query.q)) {
          return false;
        }
        if (
          query.availability.includes('live') &&
          query.availability.length === 1 &&
          !query.timeSlot &&
          !item.airing.liveNow
        ) {
          return false;
        }
        return true;
      })
      .slice(0, 1200);

    return filtered.map((item) => this.mapTvReadItemToCatalogItem(item));
  }

  private async loadStreamingItems(
    query: Required<CatalogQueryParams>,
    recorder?: PhaseRecorder
  ): Promise<CatalogItemDTO[]> {
    const includeStreaming =
      !query.availability.length ||
      query.availability.some((value) =>
        ['streaming', 'free', 'flatrate', 'rent', 'buy'].includes(value)
      );

    if (!includeStreaming) {
      return [];
    }

    const tmdbTypes = query.types.filter((type) => type === 'movie' || type === 'series');
    if (!tmdbTypes.length) {
      return [];
    }

    const providerHydrationLimit = this.resolveProviderHydrationLimit(
      query,
      tmdbTypes.length
    );

    const providerIds = query.platforms
      .map((platform) => this.findPlatform(platform)?.tmdbProviderId)
      .filter((value): value is number => typeof value === 'number');
    const monetizationTypes = this.mapAvailabilityToWatchTypes(query.availability);
    const movieGenreIds = this.mapGenreNamesToIds(query.genres, 'movie');
    const tvGenreIds = this.mapGenreNamesToIds(query.genres, 'tv');

    const requests: Array<Promise<CatalogItemDTO[]>> = [];
    if (tmdbTypes.includes('movie')) {
      requests.push(
        this.loadTmdbTypeItems('movie', {
          q: query.q,
          page: query.page,
          sort: query.sort,
          providerIds,
          monetizationTypes,
          genreIds: movieGenreIds,
          providerHydrationLimit,
        }, recorder)
      );
    }
    if (tmdbTypes.includes('series')) {
      requests.push(
        this.loadTmdbTypeItems('tv', {
          q: query.q,
          page: query.page,
          sort: query.sort,
          providerIds,
          monetizationTypes,
          genreIds: tvGenreIds,
          providerHydrationLimit,
        }, recorder)
      );
    }

    const chunks = await Promise.all(requests);
    return chunks.flat();
  }

  private async loadTmdbTypeItems(
    type: 'movie' | 'tv',
    params: {
      q?: string;
      page: number;
      sort: string;
      providerIds: number[];
      monetizationTypes: Array<'flatrate' | 'free' | 'rent' | 'buy'>;
      genreIds: number[];
      providerHydrationLimit: number;
    },
    recorder?: PhaseRecorder
  ): Promise<CatalogItemDTO[]> {
    // Optional spans: `tmdb_discover` (search or discover) and `providers` (the per-item provider lookups, run in
    // parallel, so its wall time is the slowest lookup chain, not the sum).
    const span = <T>(name: string, operation: () => Promise<T>): Promise<T> =>
      recorder ? recorder.span(name, operation) : operation();
    const items = await span('tmdb_discover', async () => params.q
      ? type === 'movie'
        ? await this.tmdbService.searchMovies(params.q, { page: params.page, limit: 24 })
        : await this.tmdbService.searchTV(params.q, { page: params.page, limit: 24 })
      : (
          type === 'movie'
            ? await this.tmdbService.discoverMovies({
                page: params.page,
                sortBy: this.mapSortToTmdb(params.sort, type),
                withWatchProviders: params.providerIds,
                withGenres: params.genreIds,
                watchMonetizationTypes: params.monetizationTypes,
              })
            : await this.tmdbService.discoverTV({
                page: params.page,
                sortBy: this.mapSortToTmdb(params.sort, type),
                withWatchProviders: params.providerIds,
                withGenres: params.genreIds,
                watchMonetizationTypes: params.monetizationTypes,
              })
        ).results);

    const withProviders = await Promise.all(
      items.slice(0, params.providerHydrationLimit).map((entry) => span('providers', async () => {
        const whereToWatch =
          type === 'movie'
            ? await this.streamingProvidersService.getMovieProviders(entry.id)
            : await this.streamingProvidersService.getTVProviders(entry.id);
        return this.mapTmdbToCatalogItem(entry, type, whereToWatch || undefined);
      }))
    );

    return withProviders.filter(Boolean) as CatalogItemDTO[];
  }

  private resolveProviderHydrationLimit(
    query: Required<CatalogQueryParams>,
    typeCount: number
  ): number {
    const normalizedTypeCount = Math.max(typeCount, 1);
    // Was clamped to 48/[12,24] — with 2 content types requested (the
    // default movie+series grid), that left only 12 of a TMDB page's ~20
    // results actually hydrated (the rest silently dropped by the
    // `.slice(providerHydrationLimit)` in loadTmdbTypeItems), which is the
    // root cause of "plataformas" pages showing very little content per
    // page. Raised modestly, not unbounded — this still drives one
    // provider-lookup TMDB call per hydrated item.
    const requestedLimit = Math.min(Math.max(query.limit || 24, 1), 96);
    const multiplier =
      query.availability.includes('free') || query.platforms.length ? 2 : 1;
    const perTypeTarget = Math.ceil(
      (requestedLimit * multiplier) / normalizedTypeCount
    );

    return Math.min(Math.max(perTypeTarget, 16), 40);
  }

  /**
   * Critical detail path for an EPG/program-sourced catalogId. Returns only
   * what's needed to render the page: the airing itself (already fetched,
   * free), plus cast/director/synopsis *when already available locally* —
   * never a live TMDB call. Providers, related titles, social summary and
   * user interaction are deliberately left out; the frontend fetches them via
   * `getDetailEnrichment` after the critical response has rendered.
   */
  private async getProgramDetail(
    programId: string,
    _userId?: string
  ): Promise<CatalogDetailDTO> {
    const tvReadDetail = await measureTiming('media', () =>
      this.tvReadQueryService.getItem(programId)
    );
    const item = this.mapTvReadItemToCatalogItem(tvReadDetail.item);
    const tmdbType = this.resolveProgramTmdbType(
      this.inferTvReadContentType(tvReadDetail.item),
      item.tmdbId
    );
    const tmdbDetail =
      tmdbType && item.tmdbId
        ? await measureTiming('tmdb', () => this.fetchLocalTmdbDetail(item.tmdbId as number, tmdbType))
        : null;

    // A URL is not identity: homonymous works can share a slug. Reject explicit identity conflicts before titles.
    const own = this.mapTvReadItemToAiring(tvReadDetail.item);
    const sameWork = (candidate: TvReadItemDTO) => {
      if (this.inferTvReadContentType(candidate) !== item.contentType) return false;
      const original = tvReadDetail.item.program;
      const related = candidate.program;
      if (original.mediaId && related.mediaId && original.mediaId !== related.mediaId) return false;
      if (original.tmdbId && related.tmdbId && original.tmdbId !== related.tmdbId) return false;
      if (original.mediaId && original.mediaId === related.mediaId) return true;
      if (original.tmdbId && original.tmdbId === related.tmdbId) return true;
      const workTitle = (title: string) => this.normalizeToken(
        (item.contentType === 'series' && episodeWorkTitle(title)) || title
      );
      return workTitle(original.title) === workTitle(related.title);
    };
    const airings = this.mergeAirings([own], tvReadDetail.relatedChannelItems.filter(sameWork).map((slot) => this.mapTvReadItemToAiring(slot)));
    const channelAirings = tvReadDetail.relatedChannelItems.filter((slot) => !sameWork(slot)).map((slot) => this.mapTvReadItemToAiring(slot));
    // M10-B: an airing of a programme with an indexable page of its own links it; a failed lookup only omits the link.
    const programmePath = item.tmdbId || item.workPath
      ? undefined
      : await measureTiming('programme', () => this.standaloneProgrammePath(item.title).catch(() => undefined));
    // A read failure only drops the section; the page itself never depends on it.
    const pastAirings = await measureTiming('epg', () => this.tvReadQueryService.getPastAirings(tvReadDetail.item.program.brandKey, new Date()))
      .then((rows) => rows.filter(sameWork).map((row) => this.mapTvReadItemToAiring(row)))
      .catch(() => [] as CatalogAiringDTO[]);
    // A6: the brand's editorial record and (C2) our own copy of its image (A7); a read failure only drops them.
    const brand = await measureTiming('editorial', async () => await TVProgramBrandModel.findOne(
      { brandKey: tvReadDetail.item.program.brandKey }, { _id: 0, editorial: 1, image: 1 }
    ).lean()).catch(() => undefined);
    const stored = brand?.editorial;
    const { computedAt: _computedAt, ...editorial } = stored ?? {};
    const poster = ownPoster(brand?.image);

    return {
      ...item,
      ...(stored ? { editorial: editorial as ProgrammeEditorial } : {}),
      ...(poster ? { poster } : {}),
      programmePath,
      // SEO: an airing whose programme has its own indexable page is a noindex duplicate of it, so the airing URL
      // answers a 301 instead (ssr-server `redirectLegacyCatalog` follows `detailPath`). Every other airing keeps
      // its own route: a TMDB work or an episode/thin page has no better destination.
      detailPath: programmePath || item.detailPath,
      synopsis: tmdbDetail?.overview || item.synopsis,
      image: item.image || this.tmdbService.getImageUrl(tmdbDetail?.poster_path || null),
      backdrop:
        item.backdrop || this.tmdbService.getImageUrl(tmdbDetail?.backdrop_path || null, 'original'),
      cast: this.mapCast(tmdbDetail),
      director: this.extractDirector(tmdbDetail),
      ...this.mapSeriesCredits(tmdbDetail),
      airings,
      channelAirings,
      pastAirings,
      enrichmentPending: true,
    };
  }

  public mapTvReadItemToCatalogItem(
    item: TvReadItemDTO,
    providers?: CatalogWhereToWatchDTO
  ): CatalogItemDTO {
    const contentType = this.inferTvReadContentType(item);
    const slug = this.airingDetailSlug(contentType, item.program.title);
    const image =
      item.assets.poster?.url ||
      (item.assets.primary?.kind === 'poster' || item.assets.primary?.kind === 'backdrop'
        ? item.assets.primary?.url
        : undefined);
    const backdrop =
      item.assets.backdrop?.url ||
      item.assets.poster?.url ||
      (item.assets.primary?.kind === 'poster' || item.assets.primary?.kind === 'backdrop'
        ? item.assets.primary?.url
        : undefined);

    return {
      catalogId: buildProgramCatalogId(item.id),
      source: 'program',
      contentType,
      title: item.program.title,
      slug,
      detailPath: programDetailPath(item.id),
      workPath: item.program.workPath,
      subtitle: item.program.subtitle,
      synopsis: cleanEpgDescription(item.program.description),
      image,
      backdrop,
      assets: item.assets,
      sourceProvenance: item.sourceProvenance,
      timingContext: item.timingContext,
      genres: this.extractTvReadGenres(item),
      tmdbId: item.program.tmdbId,
      durationMinutes: item.airing.durationMinutes,
      start: item.airing.start,
      end: item.airing.end,
      liveNow: item.airing.liveNow,
      primaryPlatforms: this.extractPrimaryPlatforms(providers),
      whereToWatch: providers,
      channel: (() => {
        const channel = this.canonicalChannelOf(item.channel);
        return {
          id: channel.id,
          name: channel.name,
          icon: channel.icon,
          normalizedName: channel.normalizedName,
          aliases: channel.aliases,
          sourceIds: channel.sourceIds,
          type: channel.group,
          region: channel.region,
        };
      })(),
      airings: [this.mapTvReadItemToAiring(item)],
    };
  }

  /**
   * Critical detail path for a TMDB-sourced catalogId (movie/series). The
   * only unavoidable network dependency here is the local-catalog-first
   * `fetchTmdbDetail` — it resolves from L1/Redis/Mongo for any content seen
   * before, and only reaches TMDB on a genuine first-ever view of that id.
   * Providers, related titles, social summary and user interaction are left
   * to `getDetailEnrichment` — none of them are required to render the page.
   */
  private async getTmdbDetail(
    tmdbId: number,
    type: 'movie' | 'tv',
    _userId?: string
  ): Promise<CatalogDetailDTO> {
    const detail = await measureTiming('tmdb', () => this.fetchTmdbDetail(tmdbId, type));
    if (!detail) {
      throw new NotFoundError('TMDB content', String(tmdbId));
    }

    const item = this.mapTmdbToCatalogItem(detail, type);
    const airings = await measureTiming('airings', () =>
      this.loadAiringsForTmdb(detail, item.contentType)
    );
    const original = (detail.original_title || detail.original_name || '').trim();
    const programmePath = airings.length
      ? await measureTiming('programme', () => this.resolveProgrammePath(tmdbId, item.contentType, airings).catch(() => undefined))
      : undefined;

    return {
      ...item,
      programmePath,
      // The full record of this same TMDB id (search results carry none of these). A series' runtime is per
      // episode, so only a film gets a duration.
      genres: (detail.genres ?? []).map((genre) => genre.name).filter(Boolean),
      durationMinutes: type === 'movie' && Number.isInteger(detail.runtime) && (detail.runtime as number) > 0 ? detail.runtime : undefined,
      originalTitle: original && titleIdentityKey(original) !== titleIdentityKey(item.title) ? original : undefined,
      cast: this.mapCast(detail),
      director: this.extractDirector(detail),
      ...this.mapSeriesCredits(detail),
      airings,
      enrichmentPending: true,
    };
  }

  /**
   * Secondary, deferrable data for a detail page: related titles (with their
   * own provider lookups), social summary, where-to-watch providers for the
   * primary item, and the caller's own interaction/watchlist state. Called
   * by the frontend only after the critical response has rendered, and never
   * allowed to fail the whole request — each section degrades to "absent" on
   * its own error so one slow/broken dependency can't take out the others.
   */
  async getDetailEnrichment(
    catalogId: string,
    userId?: string
  ): Promise<CatalogDetailEnrichmentDTO> {
    const parsed = parseCatalogId(catalogId);
    if (!parsed) {
      throw new NotFoundError('Catalog item', catalogId);
    }

    if (parsed.source === 'program' && parsed.programId) {
      return this.getProgramDetailEnrichment(parsed.programId, userId);
    }

    if (parsed.source === 'tmdb' && parsed.tmdbId && parsed.tmdbType) {
      return this.getTmdbDetailEnrichment(parsed.tmdbId, parsed.tmdbType, userId);
    }

    throw new NotFoundError('Catalog item', catalogId);
  }

  private async getProgramDetailEnrichment(
    programId: string,
    userId?: string
  ): Promise<CatalogDetailEnrichmentDTO> {
    const tvReadDetail = await this.tvReadQueryService.getItem(programId);
    const item = this.mapTvReadItemToCatalogItem(tvReadDetail.item);
    const tmdbType = this.resolveProgramTmdbType(
      this.inferTvReadContentType(tvReadDetail.item),
      item.tmdbId
    );

    const [whereToWatch, related, socialSummary, userInteraction] = await Promise.allSettled([
      measureTiming('providers', () => this.resolveTvReadProviders(tvReadDetail.item, tmdbType)),
      measureTiming('related', () => this.loadRelatedForTvReadItem(tvReadDetail.item)),
      measureTiming('social', () => this.loadSocialSummary(userId, item)),
      measureTiming('social', () => this.loadSingleUserInteraction(userId, item.catalogId)),
    ]);

    return {
      related: settledOr(related, []),
      socialSummary: settledOr(socialSummary, undefined),
      whereToWatch: settledOr(whereToWatch, undefined),
      userInteraction: settledOr(userInteraction, undefined),
    };
  }

  private async getTmdbDetailEnrichment(
    tmdbId: number,
    type: 'movie' | 'tv',
    userId?: string
  ): Promise<CatalogDetailEnrichmentDTO> {
    const detail = await this.fetchTmdbDetail(tmdbId, type);
    if (!detail) {
      return { related: [] };
    }

    // `item` here is only used to key the social/interaction lookups
    // (catalogId/title/tmdbId) — none of those depend on providers, so it's
    // built eagerly rather than waiting on the providers call below.
    const item = this.mapTmdbToCatalogItem(detail, type);

    const [providers, related, socialSummary, userInteraction] = await Promise.allSettled([
      measureTiming('providers', () =>
        type === 'movie'
          ? this.streamingProvidersService.getMovieProviders(tmdbId)
          : this.streamingProvidersService.getTVProviders(tmdbId)
      ),
      measureTiming('related', () => this.loadRelatedForTmdb(detail, type)),
      measureTiming('social', () => this.loadSocialSummary(userId, item)),
      measureTiming('social', () => this.loadSingleUserInteraction(userId, item.catalogId)),
    ]);

    const providersValue = settledOr(providers, null);
    return {
      related: settledOr(related, []),
      socialSummary: settledOr(socialSummary, undefined),
      whereToWatch: providersValue ? this.mapWatchProviders(providersValue) : undefined,
      userInteraction: settledOr(userInteraction, undefined),
    };
  }

  private slugify(text: string): string {
    return slugify(text);
  }

  private slugifyTitle(text: string): string {
    return slugifyTitle(text);
  }

  private airingDetailSlug(contentType: CatalogContentType, title: string): string {
    return airingDetailSlug(contentType, title);
  }

  private buildDetailPath(contentType: CatalogContentType, slug: string): string {
    return buildDetailPath(contentType, slug);
  }

  private mapTmdbToCatalogItem(
    entry: TMDBResult,
    type: 'movie' | 'tv',
    providers?: WatchProvidersResult
  ): CatalogItemDTO {
    const whereToWatch = providers ? this.mapWatchProviders(providers) : undefined;
    const contentType: CatalogContentType = type === 'movie' ? 'movie' : 'series';
    const title = entry.title || entry.name || '';
    const slug = this.slugifyTitle(title);
    const primaryPlatform = this.extractPrimaryPlatforms(whereToWatch)[0];
    const assets = buildCatalogAssetSet({
      poster: this.tmdbService.getImageUrl(entry.poster_path),
      backdrop: this.tmdbService.getImageUrl(entry.backdrop_path, 'original'),
      platformLogo: this.resolvePrimaryPlatformLogo(primaryPlatform),
      posterSource: 'tmdb_poster',
      backdropSource: 'tmdb_backdrop',
    });

    return {
      catalogId: buildTmdbCatalogId(type, entry.id),
      source: 'tmdb',
      contentType,
      title,
      slug,
      detailPath: this.buildDetailPath(contentType, slug),
      synopsis: entry.overview || '',
      image: assets.poster?.url,
      backdrop: assets.backdrop?.url,
      assets,
      sourceProvenance: {
        schedule: [],
        metadata: ['tmdb'],
        assets: Array.from(new Set(assets.fallbackChain.map((asset) => asset.source))),
      },
      timingContext: {
        liveNow: false,
        window: 'unknown',
      },
      genres: [],
      tmdbId: entry.id,
      rating: typeof entry.vote_average === 'number' && !isNaN(entry.vote_average) ? entry.vote_average : undefined,
      releaseYear: this.extractYear(entry.release_date || entry.first_air_date),
      liveNow: false,
      primaryPlatforms: this.extractPrimaryPlatforms(whereToWatch),
      whereToWatch,
    };
  }

  private mergeItems(items: CatalogItemDTO[], channelMap: Map<string, any>): CatalogItemDTO[] {
    const merged = new Map<string, CatalogItemDTO>();

    items.forEach((item) => {
      const key = item.tmdbId ? `${item.contentType}:${item.tmdbId}` : item.catalogId;
      const existing = merged.get(key);
      if (!existing) {
        merged.set(key, item);
        return;
      }

      const preferred =
        item.source === 'program' && (item.liveNow || !existing.liveNow)
          ? item
          : existing;
      const secondary = preferred === item ? existing : item;

      merged.set(key, {
        ...preferred,
        image: preferred.image || secondary.image,
        backdrop: preferred.backdrop || secondary.backdrop,
        assets: this.mergeAssetSets(preferred.assets, secondary.assets),
        synopsis: preferred.synopsis || secondary.synopsis,
        sourceProvenance: {
          schedule: Array.from(
            new Set([
              ...(preferred.sourceProvenance?.schedule || []),
              ...(secondary.sourceProvenance?.schedule || []),
            ])
          ),
          metadata: Array.from(
            new Set([
              ...(preferred.sourceProvenance?.metadata || []),
              ...(secondary.sourceProvenance?.metadata || []),
            ])
          ),
          assets: Array.from(
            new Set([
              ...(preferred.sourceProvenance?.assets || []),
              ...(secondary.sourceProvenance?.assets || []),
            ])
          ),
        },
        timingContext: preferred.timingContext || secondary.timingContext,
        genres: Array.from(new Set([...(preferred.genres || []), ...(secondary.genres || [])])),
        primaryPlatforms: Array.from(
          new Set([...(preferred.primaryPlatforms || []), ...(secondary.primaryPlatforms || [])])
        ),
        whereToWatch: preferred.whereToWatch || secondary.whereToWatch,
        airings: this.mergeAirings(preferred.airings, secondary.airings),
        channel:
          preferred.channel ||
          secondary.channel ||
          (preferred.source === 'program' && preferred.airings?.[0]
            ? {
                id: preferred.airings[0].channelId,
                name: preferred.airings[0].channelName,
                icon: preferred.airings[0].channelIcon,
              }
            : undefined),
      });
    });

    return Array.from(merged.values()).map((item) => {
      if (!item.channel && item.airings?.length) {
        const first = item.airings[0];
        const channel = channelMap.get(first.channelId);
        return {
          ...item,
          channel: {
            id: first.channelId,
            name: first.channelName,
            icon: first.channelIcon || channel?.icon || undefined,
          },
        };
      }
      return item;
    });
  }

  private async loadAiringsForTmdb(
    detail: TMDBDetailResult,
    contentType: CatalogContentType
  ): Promise<CatalogAiringDTO[]> {
    const title = detail.title || detail.name || '';
    const matches = await this.findProgramMatches(
      title,
      detail.id,
      contentType === 'series' ? 'series' : 'movie'
    );
    return matches.map((entry) => this.mapTvReadItemToAiring(entry));
  }

  /**
   * M10-B: works of the sitemap set only (RelatedWorks): identity proven, indexable, broadcast by GuíaTV, same kind and
   * a shared genre where possible. Each card links the work's canonical path, never a slug a TMDB search would resolve.
   */
  private async loadRelatedForTmdb(
    detail: TMDBDetailResult,
    type: 'movie' | 'tv'
  ): Promise<CatalogItemDTO[]> {
    const graph = await this.relatedWorks.get();
    if (!graph) return [];
    const genreIds = (detail.genres || []).map((genre) => genre.id);
    const contentType: CatalogContentType = type === 'movie' ? 'movie' : 'series';
    return Promise.all(
      graph.related(type, detail.id, genreIds).map(async (work) => {
        const watch = await (type === 'movie'
          ? this.streamingProvidersService.getMovieProviders(work.tmdbId)
          : this.streamingProvidersService.getTVProviders(work.tmdbId)
        ).catch(() => null);
        const item = this.mapTmdbToCatalogItem(
          { id: work.tmdbId, title: work.title, name: work.title, poster_path: work.posterPath ?? null, backdrop_path: null, overview: '',
            vote_average: work.rating, release_date: work.year, first_air_date: work.year } as unknown as TMDBResult,
          type,
          watch || undefined
        );
        return { ...item, contentType, slug: work.path.split('/').pop()!, detailPath: work.path };
      })
    );
  }

  private async attachUserInteractions(
    items: CatalogItemDTO[],
    userId?: string
  ): Promise<CatalogItemDTO[]> {
    if (!userId || !items.length) {
      return items;
    }

    const interactionMap = await this.loadInteractionMap(
      userId,
      items.map((item) => item.catalogId)
    );

    return items.map((item) => ({
      ...item,
      userInteraction: interactionMap.get(item.catalogId) || item.userInteraction,
    }));
  }

  private async loadSingleUserInteraction(
    userId: string | undefined,
    catalogId: string
  ) {
    if (!userId) {
      return undefined;
    }

    const map = await this.loadInteractionMap(userId, [catalogId]);
    return map.get(catalogId);
  }

  private async loadInteractionMap(userId: string, catalogIds: string[]) {
    const acceptedIds = Array.from(
      new Set(catalogIds.flatMap((catalogId) => this.expandAcceptedContentIds(catalogId)))
    );

    const [interactions, listItems] = await Promise.all([
      UserContentInteractionModel.find({
        userId,
        contentId: { $in: acceptedIds },
      })
        .lean()
        .exec(),
      UserListItemModel.find({
        userId,
        contentId: { $in: acceptedIds },
      })
        .lean()
        .exec(),
    ]);

    const listIds = Array.from(
      new Set(listItems.map((item: any) => String(item.listId || '')).filter(Boolean))
    );
    const lists = listIds.length
      ? await UserListModel.find({ _id: { $in: listIds } }).lean().exec()
      : [];
    const listTitleById = new Map(
      lists.map((list: any) => [String(list._id), String(list.title || '')])
    );

    const result = new Map<string, CatalogItemDTO['userInteraction']>();
    catalogIds.forEach((catalogId) => {
      const aliases = this.expandAcceptedContentIds(catalogId);
      const interaction = interactions.find((entry: any) =>
        aliases.includes(String(entry.contentId || ''))
      );
      const matchingListItems = listItems.filter((entry: any) =>
        aliases.includes(String(entry.contentId || ''))
      );

      if (!interaction && !matchingListItems.length) {
        return;
      }

      result.set(catalogId, {
        status: interaction?.status || (matchingListItems.length ? 'pending' : undefined),
        rating: typeof interaction?.rating === 'number' ? interaction.rating : undefined,
        liked: Boolean(interaction?.liked),
        inWatchlist: matchingListItems.length > 0,
        lists: matchingListItems
          .map((entry: any) => listTitleById.get(String(entry.listId || '')) || '')
          .filter(Boolean),
        watchedAt: interaction?.watchedAt
          ? new Date(interaction.watchedAt).toISOString()
          : undefined,
      });
    });

    return result;
  }

  private async loadSocialSummary(
    userId: string | undefined,
    item: CatalogItemDTO
  ): Promise<CatalogDetailDTO['socialSummary']> {
    if (!userId) {
      return undefined;
    }

    const followeeIds = await findFolloweeIds(userId);
    if (!followeeIds.length) {
      return undefined;
    }

    const acceptedIds = this.expandAcceptedContentIds(item.catalogId);
    const stats = await aggregateFriendActivity(followeeIds, [
      { contentId: { $in: acceptedIds } },
      ...(item.tmdbId ? [{ tmdbId: item.tmdbId }] : []),
      { contentTitle: new RegExp(`^${this.escapeRegex(item.title)}$`, 'i') },
    ]);

    return stats || undefined;
  }

  private mapWatchProviders(providers: WatchProvidersResult): CatalogWhereToWatchDTO {
    const mapProviders = (
      input: WatchProvidersResult['flatrate'],
      type: CatalogProviderDTO['type']
    ): CatalogProviderDTO[] =>
      input.map((provider) => ({
        id: provider.providerId,
        name: provider.providerName,
        logoUrl: provider.logoPath
          ? this.streamingProvidersService.getLogoUrl(provider.logoPath)
          : '',
        type,
        deepLink: providers.link || undefined,
      }));

    return {
      flatrate: mapProviders(providers.flatrate, 'flatrate'),
      rent: mapProviders(providers.rent, 'rent'),
      buy: mapProviders(providers.buy, 'buy'),
      free: mapProviders(providers.free, 'free'),
      tmdbLink: providers.link || '',
    };
  }

  private extractPrimaryPlatforms(
    whereToWatch?: CatalogWhereToWatchDTO
  ): string[] {
    if (!whereToWatch) {
      return [];
    }

    return Array.from(
      new Set(
        [
          ...(whereToWatch.flatrate || []),
          ...(whereToWatch.free || []),
          ...(whereToWatch.rent || []),
          ...(whereToWatch.buy || []),
        ]
          .map((provider) => provider.name)
          .filter(Boolean)
      )
    );
  }

  private resolvePrimaryPlatformLogo(platformName?: string): string | undefined {
    return this.findPlatform(platformName || '')?.logoUrl;
  }

  private mergeAssetSets(
    primary?: CatalogItemDTO['assets'],
    secondary?: CatalogItemDTO['assets']
  ): CatalogItemDTO['assets'] | undefined {
    const fallbackChain = [
      ...(primary?.fallbackChain || []),
      ...(secondary?.fallbackChain || []),
    ].filter(
      (asset, index, assets) =>
        index ===
        assets.findIndex(
          (candidate) =>
            candidate.kind === asset.kind &&
            candidate.url === asset.url &&
            candidate.source === asset.source
        )
    );

    if (!fallbackChain.length) {
      return primary || secondary;
    }

    const primaryVisual =
      primary?.primary?.kind === 'poster' || primary?.primary?.kind === 'backdrop'
        ? primary.primary
        : undefined;
    const secondaryVisual =
      secondary?.primary?.kind === 'poster' || secondary?.primary?.kind === 'backdrop'
        ? secondary.primary
        : undefined;
    const fallbackVisual =
      fallbackChain.find((asset) => asset.kind === 'poster') ||
      fallbackChain.find((asset) => asset.kind === 'backdrop');

    return {
      primary: primaryVisual || secondaryVisual || fallbackVisual,
      poster: primary?.poster || secondary?.poster,
      backdrop: primary?.backdrop || secondary?.backdrop,
      channelLogo: primary?.channelLogo || secondary?.channelLogo,
      platformLogo: primary?.platformLogo || secondary?.platformLogo,
      fallbackChain,
    };
  }

  private mapAvailabilityToWatchTypes(
    availability: string[]
  ): Array<'flatrate' | 'free' | 'rent' | 'buy'> {
    const resolved = new Set<'flatrate' | 'free' | 'rent' | 'buy'>();
    availability.forEach((value) => {
      if (value === 'streaming' || value === 'flatrate') {
        resolved.add('flatrate');
      }
      if (value === 'free') {
        resolved.add('free');
      }
      if (value === 'rent') {
        resolved.add('rent');
      }
      if (value === 'buy') {
        resolved.add('buy');
      }
    });

    return Array.from(resolved);
  }

  private computeScore(
    item: CatalogItemDTO,
    sort: string,
    preferences: CatalogPreferences
  ): number {
    const genreBoost = item.genres.some((genre) =>
      preferences.favoriteGenres.has(this.normalizeToken(genre))
    )
      ? 0.25
      : 0;
    const platformBoost = item.primaryPlatforms.some((platform) =>
      preferences.preferredPlatforms.has(this.normalizeToken(platform))
    )
      ? 0.2
      : 0;
    const ratingScore = Math.min(1, Number(item.rating || 0) / 10);
    const liveBoost = item.liveNow ? 0.4 : item.start ? 0.2 : 0;

    if (sort === 'airtime') {
      return liveBoost + this.computeAirtimeScore(item);
    }
    if (sort === 'rating') {
      return ratingScore + genreBoost + platformBoost;
    }
    if (sort === 'recent') {
      return this.computeRecencyScore(item) + genreBoost + platformBoost;
    }
    if (sort === 'personalized') {
      return genreBoost + platformBoost + ratingScore * 0.35 + liveBoost * 0.2;
    }

    return ratingScore * 0.5 + liveBoost * 0.2 + genreBoost + platformBoost;
  }

  private computeAirtimeScore(item: CatalogItemDTO): number {
    if (!item.start) {
      return 0;
    }
    const start = new Date(item.start).getTime();
    const delta = Math.abs(start - Date.now());
    return Math.max(0, 1 - delta / (1000 * 60 * 60 * 24));
  }

  private computeRecencyScore(item: CatalogItemDTO): number {
    if (!item.releaseYear) {
      return item.start ? this.computeAirtimeScore(item) : 0;
    }
    const deltaYears = Math.max(0, new Date().getFullYear() - item.releaseYear);
    return Math.max(0, 1 - deltaYears / 20);
  }

  private buildHotCatalogCacheKey(
    query: Required<CatalogQueryParams>
  ): string | null {
    if (query.userId || query.q || query.page !== 1 || query.limit > 96) {
      return null;
    }

    const isHotAvailability =
      !query.availability.length ||
      query.availability.every((value) =>
        ['live', 'streaming', 'free', 'flatrate', 'rent', 'buy'].includes(value)
      );
    if (!isHotAvailability) {
      return null;
    }

    return `catalog:hot:v2:${query.date}:${query.timeSlot || 'all'}:${query.sort}:${query.types.join(',')}:${query.platforms.join(',')}:${query.genres.join(',')}:${query.availability.join(',')}`;
  }

  private matchesAvailability(item: CatalogItemDTO, availability: string[]): boolean {
    if (!availability.length) {
      return true;
    }

    if (availability.includes('live') && item.source === 'program') {
      return true;
    }

    if (
      availability.includes('streaming') &&
      (item.primaryPlatforms.length > 0 || item.source === 'tmdb')
    ) {
      return true;
    }

    const whereToWatch = item.whereToWatch;
    if (!whereToWatch) {
      return false;
    }

    return availability.some((value) => {
      if (value === 'free') return Boolean(whereToWatch.free?.length);
      if (value === 'flatrate') return Boolean(whereToWatch.flatrate?.length);
      if (value === 'rent') return Boolean(whereToWatch.rent?.length);
      if (value === 'buy') return Boolean(whereToWatch.buy?.length);
      return false;
    });
  }

  private matchesPlatforms(item: CatalogItemDTO, platforms: string[]): boolean {
    if (!platforms.length) {
      return true;
    }

    // By registry platform, not spelling: TMDB names RTVE Play "rtve" and Movistar+ "Movistar Plus+ Ficción Total".
    const keyOf = (name: string) => this.findPlatform(name)?.key || this.normalizeToken(name);
    const itemPlatforms = new Set(item.primaryPlatforms.map(keyOf));
    return platforms.some((platform) => itemPlatforms.has(keyOf(platform)));
  }

  private matchesGenres(item: CatalogItemDTO, genres: string[]): boolean {
    if (!genres.length) {
      return true;
    }

    // Alias-tolerant: a request for "action"/"accion" matches an item tagged
    // with the canonical "Acción" label, not just an exact string match.
    return genres.some((genre) =>
      item.genres.some((itemGenre) => genreLabelsMatch(itemGenre, genre))
    );
  }

  private matchesSeenFilter(
    item: CatalogItemDTO,
    sort: string,
    preferences: CatalogPreferences
  ): boolean {
    if (sort !== 'personalized') {
      return true;
    }

    if (preferences.excludeSeen.has(item.catalogId)) {
      return false;
    }

    if (
      item.tmdbId &&
      preferences.excludeSeen.has(
        item.contentType === 'series'
          ? buildTmdbCatalogId('tv', item.tmdbId)
          : buildTmdbCatalogId('movie', item.tmdbId)
      )
    ) {
      return false;
    }

    return true;
  }

  private async loadPreferences(userId?: string): Promise<CatalogPreferences> {
    if (!userId) {
      return {
        favoriteGenres: new Set(),
        preferredPlatforms: new Set(),
        excludeSeen: new Set(),
      };
    }

    const [profile, genreProfile, history] = await Promise.all([
      UserProfileModel.findOne({ userId }).lean().exec(),
      this.interactionRepository.getUserGenreProfile(userId),
      this.interactionRepository.findByUser(userId, { limit: 250 }),
    ]);

    const excludeSeen = new Set<string>();
    history
      .filter((entry) => entry.status === 'seen' || entry.status === 'dropped')
      .forEach((entry) => {
        excludeSeen.add(normalizeInteractionContentId(entry));
      });

    return {
      favoriteGenres: new Set(
        [...(profile?.favoriteGenres || []), ...genreProfile.genres.map((item) => item.genre)].map((item) =>
          this.normalizeToken(item)
        )
      ),
      preferredPlatforms: new Set(
        [...(profile?.preferredPlatforms || []), ...genreProfile.preferredPlatforms].map((item) =>
          this.normalizeToken(item)
        )
      ),
      excludeSeen,
    };
  }

  private normalizeQuery(params: CatalogQueryParams): Required<CatalogQueryParams> {
    return {
      userId: params.userId || '',
      q: String(params.q || '').trim(),
      types: this.normalizeTypes(params.types),
      genres: this.normalizeStringArray(params.genres),
      platforms: this.normalizeStringArray(params.platforms),
      availability: this.normalizeAvailability(params.availability),
      date: this.normalizeDate(params.date),
      timeSlot: String(params.timeSlot || '').trim(),
      sort: this.normalizeSort(params.sort),
      page: Math.max(1, Number(params.page || 1)),
      limit: Math.min(1000, Math.max(1, Number(params.limit || 24))),
    };
  }

  private normalizeTypes(value?: string[]): CatalogContentType[] {
    const input = Array.isArray(value) ? value : [];
    const normalized = Array.from(
      new Set(
        input
          .map((item) => String(item || '').trim().toLowerCase())
          .map((item) => {
            if (item === 'movies') return 'movie';
            if (item === 'tv') return 'program';
            if (item === 'programs') return 'program';
            if (item === 'series') return 'series';
            if (item === 'movie') return 'movie';
            if (item === 'program') return 'program';
            return '';
          })
          .filter(Boolean) as CatalogContentType[]
      )
    );

    return normalized.length ? normalized : ['movie', 'series'];
  }

  private normalizeAvailability(value?: string[]): string[] {
    const normalized = this.normalizeStringArray(value);
    return normalized.filter((entry) =>
      ['live', 'streaming', 'free', 'flatrate', 'rent', 'buy'].includes(
        entry
      )
    );
  }

  private normalizeStringArray(value?: string[]): string[] {
    return Array.from(
      new Set(
        (Array.isArray(value) ? value : [])
          .map((item) => String(item || '').trim())
          .filter(Boolean)
      )
    );
  }

  private normalizeDate(value?: string): string {
    const raw = String(value || 'today').trim();
    if (!raw) {
      return DateUtils.getTodayYYYYMMDD();
    }

    try {
      return DateUtils.parseDateAlias(raw);
    } catch {
      return DateUtils.getTodayYYYYMMDD();
    }
  }

  private normalizeSort(value?: string): string {
    const raw = String(value || 'popular').trim().toLowerCase();
    return ['personalized', 'popular', 'rating', 'airtime', 'recent'].includes(raw)
      ? raw
      : 'popular';
  }

  private mapSortToTmdb(
    sort: string,
    type: 'movie' | 'tv'
  ): 'popularity.desc' | 'vote_average.desc' | 'primary_release_date.desc' | 'first_air_date.desc' {
    if (sort === 'rating' || sort === 'personalized') {
      return 'vote_average.desc';
    }
    if (sort === 'recent') {
      return type === 'movie' ? 'primary_release_date.desc' : 'first_air_date.desc';
    }
    return 'popularity.desc';
  }

  private mapGenreNamesToIds(
    genres: string[],
    type: 'movie' | 'tv'
  ): number[] {
    const source = type === 'movie' ? MOVIE_GENRE_IDS : TV_GENRE_IDS;
    return Array.from(
      new Set(
        genres
          .map((genre) => this.normalizeToken(genre))
          .map((genre) => source[genre])
          .filter((genreId): genreId is number => typeof genreId === 'number')
      )
    );
  }

  private inferTvReadContentType(item: TvReadItemDTO): CatalogContentType {
    return this.inferCatalogContentTypeFromValues(
      item.program.editorialCategory,
      item.program.genre,
      item.program.title
    );
  }

  private inferCatalogContentTypeFromValues(editorialCategory?: string, genre?: string, title?: string): CatalogContentType {
    return inferContentType(editorialCategory, genre, title);
  }

  private inferTmdbTypeFromContentType(
    type: CatalogContentType
  ): 'movie' | 'tv' | null {
    if (type === 'movie') return 'movie';
    if (type === 'series') return 'tv';
    return null;
  }

  /**
   * Same as inferTmdbTypeFromContentType, but for the generic 'program'
   * bucket (an EPG item whose genre/category text matched neither the
   * "movie" nor "series" tokens — see inferTvReadContentType) it no longer
   * hard-blocks enrichment: when the item carries a linked tmdbId, default
   * to 'tv' rather than null. Most EPG entertainment programs that get a
   * tmdbId at all are episodic TV formats in TMDB's catalog. This was the
   * actual root cause of "programas" detail pages rendering with no
   * cast/director/backdrop even when a tmdbId was present — getProgramDetail
   * and getProgramDetailEnrichment never attempted the TMDB lookup for
   * plain 'program' content. If the id turns out to be a movie in TMDB,
   * fetchLocalTmdbDetail's existing not-found handling degrades gracefully
   * to "no enrichment", same as before this fix.
   */
  private resolveProgramTmdbType(
    type: CatalogContentType,
    tmdbId: number | undefined
  ): 'movie' | 'tv' | null {
    const inferred = this.inferTmdbTypeFromContentType(type);
    if (inferred) {
      return inferred;
    }
    return tmdbId ? 'tv' : null;
  }

  private extractTvReadGenres(item: TvReadItemDTO): string[] {
    // Normalizes each raw source value (EPG editorial category, TMDB-derived
    // genre/genreTags, composite strings like "Acción/Aventura") against the
    // canonical genre taxonomy. Unrecognized values pass through unchanged.
    return normalizeGenreList([
      item.program.editorialCategory,
      item.program.genre,
      item.program.subgenre,
      ...(item.program.genreTags || []),
    ]);
  }

  private tvReadItemMatchesQuery(item: TvReadItemDTO, q: string): boolean {
    const token = this.normalizeToken(q);
    return [
      item.program.title,
      item.program.subtitle,
      item.program.description,
      item.program.genre,
      item.program.subgenre,
      item.program.editorialCategory,
      item.channel.name,
      ...(item.channel.aliases || []),
    ].some((value) => this.normalizeToken(value || '').includes(token));
  }

  private tvReadItemMatchesTimeSlot(item: TvReadItemDTO, timeSlot: string): boolean {
    const slot = Number(timeSlot);
    if (!Number.isFinite(slot)) {
      return true;
    }
    const hours = new Date(item.airing.start).getHours();
    if (slot === 6) return hours >= 18 && hours < 21;
    if (slot === 7) return hours >= 21 || hours < 3;
    const ranges: Array<[number, number]> = [
      [0, 3],
      [3, 6],
      [6, 9],
      [9, 12],
      [12, 15],
      [15, 18],
    ];
    const range = ranges[slot] || ranges[0];
    return hours >= range[0] && hours < range[1];
  }

  private async loadChannelMap() {
    const cacheKey = 'catalog:channels:v1';
    const cached = l1Cache.get(cacheKey) as Map<string, any> | undefined;
    if (cached) {
      return cached;
    }

    const channels = await this.channelRepository.findAll();
    const channelMap = new Map(channels.map((channel) => [channel.id, channel.toJSON()]));
    l1Cache.set(cacheKey, channelMap, this.channelMapTtlMs);
    return channelMap;
  }

  private async findProgramMatches(
    title: string,
    tmdbId?: number,
    contentType?: 'movie' | 'series'
  ): Promise<TvReadItemDTO[]> {
    const dates = [DateUtils.getTodayYYYYMMDD(), DateUtils.getTomorrowYYYYMMDD()];

    // Identity is known (the common case: this is called from a resolved TMDB
    // detail) — use the indexed program.tmdbId+date query instead of loading
    // every airing for the day and filtering in process. This is the airings
    // lookup on the *critical* detail-page path, so it must stay a bounded,
    // indexed read.
    if (tmdbId) {
      const chunks = await Promise.all(
        dates.map((date) =>
          TVReadAiringModel.find({ date, 'program.tmdbId': tmdbId })
            .sort({ 'airing.start': 1 })
            .limit(12)
            .lean()
            .exec()
        )
      );
      // Film and TV ids are separate TMDB namespaces, and a series airing may still carry a same-titled film's id
      // (M03-L2): an airing of the opposite kind is never a broadcast of this page. Programme-classed airings stay.
      const opposite = contentType === 'movie' ? 'series' : contentType === 'series' ? 'movie' : undefined;
      return chunks
        .flatMap((chunk) => chunk as unknown as TvReadItemDTO[])
        .filter((program) => !opposite || this.inferTvReadContentType(program) !== opposite)
        .slice(0, 12);
    }

    // No tmdbId to key off of (defensive fallback, not exercised by the
    // resolved-TMDB-detail call site): use the searchTokens index to get a
    // bounded candidate set per day rather than scanning the full day.
    const normalizedTitle = this.normalizeToken(title);
    const tokens = buildSearchTokens([title])
      .filter((token) => !token.includes(' ') && !token.includes('_') && token.length >= 3)
      .sort((left, right) => right.length - left.length)
      .slice(0, 6);
    if (!tokens.length) {
      return [];
    }

    const chunks = await Promise.all(
      dates.map((date) =>
        TVReadAiringModel.find({ date, searchTokens: { $in: tokens } })
          .sort({ 'airing.start': 1 })
          .limit(200)
          .lean()
          .exec()
      )
    );
    return chunks
      .flatMap((chunk) => chunk as unknown as TvReadItemDTO[])
      .filter((program) => {
        if (contentType) {
          const inferred = this.inferTvReadContentType(program);
          if (inferred !== contentType) {
            return false;
          }
        }
        return this.normalizeToken(program.program.title) === normalizedTitle;
      })
      .slice(0, 12);
  }

  private async findTvReadItemBySlug(
    searchText: string,
    slug: string,
    date: string | undefined,
    contentType?: CatalogContentType
  ): Promise<TvReadItemDTO | null> {
    // `date` undefined: any recorded day, latest airing first (tv_read_airings keeps the history).
    // Never hydrate the whole day's 20k+ airings for a slug lookup. Bots
    // enumerate distinct missing slugs, so negative caching cannot protect
    // this first lookup and the former day-view fallback retained a large
    // array per concurrent request. searchTokens has a compound Mongo index;
    // use it to obtain a bounded candidate set, then preserve the canonical
    // exact-slug comparison in process. Multiple tokens are intentional:
    // the legacy slugifier drops accented characters ("región" -> "regin"),
    // so another title token may be the one that locates that real program.
    const tokens = slugLookupTokens(searchText);
    if (!tokens.length) {
      return null;
    }

    // Query tokens from most distinctive to least distinctive. searchTokens
    // also holds the editorial category and channel names, so a token such as
    // "deportes" tags thousands of airings: a capped, start-sorted `find`
    // never reaches an exact title like "Deportes". Distinct titles for the
    // token are small and uncapped; only the exact slug match is then loaded.
    for (const token of tokens) {
      const titles = (await TVReadAiringModel.distinct('program.title', {
        ...(date ? { date } : {}),
        searchTokens: token,
      }).exec()) as string[];
      // Every slug airingDetailSlug may have linked: legacy, accent-folded, or the work of an episode title.
      const title = titles.find((candidate) => {
        const work = episodeWorkTitle(candidate);
        return [this.slugify(candidate), this.slugifyTitle(candidate), ...(work ? [this.slugifyTitle(work)] : [])].includes(slug);
      });
      if (!title) continue;
      // The token narrows the lookup to that title's few airings ({searchTokens, date} index) instead of walking
      // the whole day through the date/start index (production 2026-10-21: 11,697 docs, 499 ms -> 2 docs, 2 ms).
      // Only a token of the title itself: every airing of the title carries those (TvReadModelBuilder searchTokens),
      // so the result is the same airing (checked on 32,351 production airings, 41,435 title tokens: 0 differences).
      // distinct() found the title through an airing carrying the token, so the narrowed query matches unless a
      // concurrent rebuildDate replaced the day in between; the title-only query then answers as before.
      const earliest = (filter: Record<string, unknown>) =>
        TVReadAiringModel.findOne(filter).sort(date ? { 'airing.start': 1 } : { 'airing.start': -1 }).lean().exec() as unknown as Promise<TvReadItemDTO | null>;
      const byTitle = { ...(date ? { date } : {}), 'program.title': title };
      const match =
        (buildSearchTokens([title]).includes(token) ? await earliest({ ...byTitle, searchTokens: token }) : null) ??
        (await earliest(byTitle));
      if (match && (!contentType || this.inferTvReadContentType(match) === contentType)) return match;
    }
    return null;
  }

  private async loadTvReadItems(
    query: Required<CatalogQueryParams>
  ): Promise<TvReadItemDTO[]> {
    const view = this.resolveTvReadView(query);
    const limit = query.q ? 240 : view === 'day' ? 2400 : 1200;
    const response = await this.tvReadQueryService.query({
      view,
      date: query.date,
      q: query.q || undefined,
      limit,
      includeChannels: false, // M13-B5b: only `items` is read; the channel summaries were pure overhead (and most of the cached payload)
    });
    return response.items;
  }

  private async resolveTvRecommendation(
    input: ResolveRecommendationInput
  ): Promise<CatalogItemDTO | null> {
    const query = String(input.title || '').trim();
    const dates = [DateUtils.getTodayYYYYMMDD(), DateUtils.getTomorrowYYYYMMDD()];

    for (const date of dates) {
      const response = await this.tvReadQueryService.query({
        view: 'search',
        date,
        q: query,
        limit: 24,
        includeChannels: false,
      });

      const matches = response.items.filter((item) => {
        if (
          input.channel &&
          !String(item.channel.name || '')
            .toLowerCase()
            .includes(String(input.channel || '').toLowerCase())
        ) {
          return false;
        }

        if (input.type && this.inferTvReadContentType(item) !== input.type) {
          return false;
        }

        return this.normalizeToken(item.program.title) === this.normalizeToken(query);
      });

      const picked = matches[0] || response.items[0];
      if (picked) {
        return this.mapTvReadItemToCatalogItem(picked);
      }
    }

    return null;
  }

  private resolveTvReadView(query: Required<CatalogQueryParams>): TvReadView {
    if (query.q) {
      return 'search';
    }
    if (query.timeSlot === '6' || query.timeSlot === '7') {
      return 'night';
    }
    if (
      query.availability.length === 1 &&
      query.availability.includes('live') &&
      !query.timeSlot
    ) {
      return 'now';
    }
    return 'day';
  }

  private mergeAirings(
    primary?: CatalogAiringDTO[],
    secondary?: CatalogAiringDTO[]
  ): CatalogAiringDTO[] | undefined {
    const merged = [...(primary || []), ...(secondary || [])];
    if (!merged.length) {
      return undefined;
    }
    const seen = new Set<string>();
    return merged.filter((airing) => {
      const key = `${airing.channelId}:${airing.start}:${airing.end}`;
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
  }

  private mapTvReadItemToAiring(item: TvReadItemDTO): CatalogAiringDTO {
    const channel = this.canonicalChannelOf(item.channel);
    return {
      channelId: channel.id,
      channelNormalizedName: channel.normalizedName,
      channelName: channel.name,
      channelIcon: channel.icon,
      start: item.airing.start,
      end: item.airing.end,
      title: item.program.title,
      catalogId: buildProgramCatalogId(item.id),
      detailPath: programDetailPath(item.id),
      workPath: item.program.workPath,
      liveNow: item.airing.liveNow,
      // Same fallback chain mapTvReadItemToCatalogItem uses for `image` —
      // without this, "Próximas emisiones"/"A continuación" cards on the
      // detail page had no artwork at all, just text.
      image:
        item.assets.poster?.url ||
        (item.assets.primary?.kind === 'poster' || item.assets.primary?.kind === 'backdrop'
          ? item.assets.primary?.url
          : undefined),
    };
  }

  /**
   * C3: "Programas parecidos": other brands airing within 2 h of this slot on the same kind of channel, related by TMDB
   * genre or editorial category (rankRelatedProgrammes), each linking its own `/programas/` page, which must be
   * indexable (A8). 3 to 8 tiles, or none.
   */
  private async loadRelatedForTvReadItem(
    item: TvReadItemDTO
  ): Promise<CatalogItemDTO[]> {
    const windowMs = 2 * 3_600_000;
    const ownKey = item.program.brandKey;
    // An airing may be a feed copy on a minor channel: the brand's main channel in the window sets the audience.
    const anchor = (ownKey ? await this.tvReadQueryService.getAiringsAround(item.airing.start, windowMs, { brandKey: ownKey }) : [])[0] ?? item;
    const scope = anchor.channel.market?.scope;
    const [rows, indexable] = await Promise.all([
      this.tvReadQueryService.getAiringsAround(item.airing.start, windowMs, scope ? { scope } : {}),
      // A failed read must not open the rail to every brand: it rejects and the rail stays absent.
      this.indexableSlugs ? this.indexableSlugs() : Promise.resolve(null),
    ]);

    const at = new Date(item.airing.start).getTime();
    const gap = (row: TvReadItemDTO) => Math.abs(new Date(row.airing.start).getTime() - at) || 0;
    const closest = new Map<string, TvReadItemDTO>(); // rows come main channels first, so ties keep the main channel
    for (const row of rows) {
      const key = row.program.brandKey;
      const kept = key ? closest.get(key) : undefined;
      if (key && (!kept || gap(row) < gap(kept))) closest.set(key, row);
    }

    const brands = new Map((await TVProgramBrandModel.find(
      { brandKey: { $in: [ownKey, ...closest.keys()].filter(Boolean) } },
      { _id: 0, brandKey: 1, title: 1, editorialCategory: 1, mediaId: 1 }
    ).lean()).map((brand) => [brand.brandKey, brand]));
    const mediaIds = [...brands.values()].map((brand) => brand.mediaId).filter((id): id is string => !!id && mongoose.isValidObjectId(id));
    const genres = new Map((await MediaCatalogModel.find({ _id: { $in: mediaIds } }, { canonicalGenres: 1 }).lean())
      .map((media) => [String(media._id), media.canonicalGenres ?? []]));
    const genresOf = (mediaId?: string) => (mediaId && genres.get(mediaId)) || [];

    const ownBrand = brands.get(ownKey);
    const candidates = [...closest.values()].flatMap((row) => {
      const brand = brands.get(row.program.brandKey);
      const slug = brand?.title ? slugifyTitle(brand.title) : 'sin-titulo';
      if (!brand || slug === 'sin-titulo' || (indexable && !indexable.has(slug))) return [];
      return [{ row, slug, brandKey: brand.brandKey, title: brand.title, genres: genresOf(brand.mediaId),
        category: brand.editorialCategory ?? row.program.editorialCategory, gapMs: gap(row), sortOrder: row.channel.sortOrder ?? 999 }];
    });
    const own = { brandKey: ownKey, title: ownBrand?.title ?? item.program.title, genres: genresOf(ownBrand?.mediaId),
      category: ownBrand?.editorialCategory ?? item.program.editorialCategory };

    return rankRelatedProgrammes(own, candidates).map(({ row, slug, title }) => ({
      ...this.mapTvReadItemToCatalogItem(row),
      title,
      slug,
      detailPath: `/programas/${slug}`,
      workPath: undefined, // the indexable programme page, never an unchecked work page
    }));
  }

  private async resolveTvReadProviders(
    item: TvReadItemDTO,
    tmdbType: 'movie' | 'tv' | null
  ): Promise<CatalogWhereToWatchDTO | undefined> {
    if (!tmdbType || !item.program.tmdbId) {
      return undefined;
    }

    const providers =
      tmdbType === 'movie'
        ? await this.streamingProvidersService.getMovieProviders(item.program.tmdbId)
        : await this.streamingProvidersService.getTVProviders(item.program.tmdbId);

    return providers ? this.mapWatchProviders(providers) : undefined;
  }

  private mapCast(detail: TMDBDetailResult | null | undefined) {
    return (detail?.credits?.cast || []).slice(0, 10).map((person) => ({
      name: person.name,
      character: person.character,
      profile: this.tmdbService.getImageUrl(person.profile_path || null),
    }));
  }

  /** A5: series credits for the detail DTO; each key only when TMDB has a value. */
  private mapSeriesCredits(detail: TMDBDetailResult | null | undefined): Pick<CatalogDetailDTO, 'presenters' | 'creators' | 'seasons' | 'networks' | 'synopsisLanguage'> {
    const names = (list?: Array<{ name: string }>) => (list || []).map((item) => item.name).filter(Boolean);
    const presenters = tmdbPresenters(detail);
    const creators = names(detail?.created_by);
    const networks = names(detail?.networks);
    return {
      ...(presenters.length ? { presenters } : {}),
      ...(creators.length ? { creators } : {}),
      ...(detail?.number_of_seasons ? { seasons: detail.number_of_seasons } : {}),
      ...(networks.length ? { networks } : {}),
      ...(detail?.overview_language === 'en' ? { synopsisLanguage: 'en' as const } : {}),
    };
  }

  private extractDirector(detail: TMDBDetailResult | null | undefined) {
    const crew = detail?.credits?.crew || [];
    const director = crew.find(
      (person) => person.job === 'Director' || person.department === 'Directing'
    );
    return director?.name;
  }

  private extractYear(value?: string): number | undefined {
    if (!value) {
      return undefined;
    }
    const year = Number(String(value).slice(0, 4));
    return Number.isFinite(year) ? year : undefined;
  }

  private findPlatform(name: string) {
    const normalized = this.normalizeToken(name);
    for (const platform of CATALOG_PLATFORM_REGISTRY) {
      if (this.normalizeToken(platform.name) === normalized) {
        return platform;
      }
    }
    return CATALOG_PLATFORM_NAME_MAP.get(String(name || '').trim().toLowerCase()) || null;
  }

  private normalizeToken(value: string): string {
    return normalizeToken(value);
  }

  private expandAcceptedContentIds(catalogId: string): string[] {
    const parsed = parseCatalogId(catalogId);
    if (!parsed) {
      return [catalogId];
    }
    if (parsed.source === 'program' && parsed.programId) {
      return [catalogId, parsed.programId];
    }
    if (parsed.source === 'tmdb' && parsed.tmdbId) {
      return [catalogId, String(parsed.tmdbId)];
    }
    return [catalogId];
  }

  private escapeRegex(value: string): string {
    return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
}

/**
 * Unwraps one leg of a `Promise.allSettled` enrichment batch: a rejected leg
 * degrades to `fallback` (and is logged) instead of taking down the other,
 * unrelated secondary sections in the same response.
 */
function settledOr<T>(result: PromiseSettledResult<T>, fallback: T): T {
  if (result.status === 'fulfilled') {
    return result.value;
  }
  logger.child('CatalogService').warn('Secondary enrichment section failed', {
    error: (result.reason as Error)?.message || String(result.reason),
  });
  return fallback;
}
