/**
 * F1: what the "esta noche" pages show (`/programacion-tv/esta-noche`, `/programacion-tv/peliculas/esta-noche`,
 * `/programacion-tv/peliculas/<yyyy-mm-dd>` and `/canales/<slug>/esta-noche`). The pages and the sitemap read the same
 * answers, so a page is listed exactly while it exists: no airings, no page.
 */
import type { ICacheRepository } from '@/domain/repositories/ICacheRepository';
import type { IMediaCatalogRepository } from '@/domain/repositories/IMediaCatalogRepository';
import type { MediaCatalogEntry } from '@/domain/entities/MediaCatalogEntry';
import { freeFootballMatches, type FootballAiring, type FreeMatch } from '@/domain/services/freeFootball';
import { programDetailPath } from '@/domain/services/detailPath';
import { DateUtils } from '@/shared/utils/dateUtils';
import { channelPagePath } from '@/shared/utils/tvMetadata';
import type { TvReadItemDTO } from '../dto/TvReadDTO';
import { programmePathFor, type ProgrammeEligibility } from './ProgrammeEligibility';
import type { TvReadQueryService } from './TvReadQueryService';

/** A dated films page with fewer films than this would be a thin page: it does not exist. */
export const MIN_FILMS = 5;
/** Dated films pages reach this many days ahead, if the EPG does (today it covers two). */
export const FILM_DAYS_AHEAD = 7;
/** Trailers, interviews and extras are also filed under "Cine". */
const MIN_FILM_MS = 60 * 60_000;
const MIN_VOTES = 50;
const FEATURED_FILMS = 6;
const CACHE_TTL_SECONDS = 300;
/** F4: free-to-air football, for today and this many days more (all the EPG covers). */
const FOOTBALL_DAYS_AHEAD = 2;
/** The past days that tell a repeat from a first airing and which channels show football. */
const FOOTBALL_DAYS_BACK = 28;
const SAME_SLOT_MS = 10 * 60_000;
const OPEN_SCOPES = ['national_tdt', 'regional'];
/** Satellite and international versions of a regional channel: they repeat it and are not on its region's TDT. */
const INTERNATIONAL_FEEDS = new Set(['aragon_tv_int', 'canal_extremadura_sat', 'eitb_basque', 'tvg_europa']);

/** TMDB data, only for a programme whose identity is verified (`workPath`). */
export interface TonightFactsDTO {
  year?: string;
  runtimeMinutes?: number;
  /** Only with enough votes to mean something. */
  rating?: number;
  genres: string[];
  directors: string[];
  cast: string[];
}

export interface TonightProgrammeDTO {
  title: string;
  path: string;
  start: string;
  end: string;
  category: string;
  description?: string;
  image?: string;
  facts?: TonightFactsDTO;
}

export interface TonightChannelDTO {
  id: string;
  name: string;
  path: string;
  icon?: string;
  scope: 'national' | 'regional';
  region?: string;
  /** The programme that fills most of the evening. */
  main: TonightProgrammeDTO;
  items: TonightProgrammeDTO[];
}

export interface TonightDTO {
  date: string;
  channels: TonightChannelDTO[];
}

export interface TonightChannelPageDTO {
  date: string;
  channel: TonightChannelDTO;
  /** What the other national channels air at the same time. */
  others: Array<Pick<TonightChannelDTO, 'name' | 'path' | 'icon' | 'main'>>;
}

export interface FilmDTO extends Omit<TonightProgrammeDTO, 'start' | 'end'> {
  /** At least one airing is on a free-to-air channel. */
  free: boolean;
  /** One of the best rated of the list. Only featured and free films carry synopsis and image: a day has ~240 films. */
  featured: boolean;
  airings: Array<{ start: string; end: string; channel: string; channelPath: string; free: boolean }>;
}

export interface FilmsDTO {
  date: string;
  night: boolean;
  films: FilmDTO[];
  /** The days (yyyy-mm-dd) that have a films page. */
  dates: string[];
}

export interface FreeFootballDTO {
  /** Today and the next days, also the ones without matches. */
  days: Array<{ date: string; matches: FreeMatch[] }>;
  /** The channels that announced football in the last `recentDays` days, most matches first. */
  recentDays: number;
  channels: Array<{ channel: FootballAiring['channel']; matches: number; competitions: string[] }>;
}

const ms = (iso: string) => new Date(iso).getTime();
const dashed = (ymd: string) => `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6)}`;

/** At most 320 characters, cut between words. */
const shorten = (text?: string) => (text && text.length > 320 ? `${text.slice(0, 319).replace(/\s+\S*$/, '')}…` : text);

/** Madrid wall-clock time of a day (the process runs with TZ=Europe/Madrid). Hours past 24 fall on the next day. */
function at(ymd: string, hours: number, minutes = 0): Date {
  const day = DateUtils.parseYYYYMMDD(ymd);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), hours, minutes);
}

/** Same evening as the channel page's "prime" part of the day. */
const evening = (ymd: string) => ({ from: at(ymd, 20, 30), to: at(ymd, 24, 30) });

const isNational = (item: TvReadItemDTO) => item.channel.market?.scope === 'national_tdt';

/** The provider repeats most regional channels in a `.TV` feed and adds loop channels there; the `.es` one is the channel. */
const isSecondFeed = ({ channel }: TvReadItemDTO) =>
  channel.market?.scope === 'regional' && (channel.group !== 'autonomico' || INTERNATIONAL_FEEDS.has(channel.id) || !channel.sourceIds?.some((id) => /\.es$/i.test(id)));

/** One channel's airings in order, without the copies that a second source adds for the same slot. */
export function oneTimeline(items: TvReadItemDTO[]): TvReadItemDTO[] {
  const kept: TvReadItemDTO[] = [];
  for (const item of [...items].sort((a, b) => ms(a.airing.start) - ms(b.airing.start))) {
    const last = kept[kept.length - 1];
    const overlap = last ? Math.min(ms(last.airing.end), ms(item.airing.end)) - ms(item.airing.start) : 0;
    if (overlap > (ms(item.airing.end) - ms(item.airing.start)) / 2) continue;
    if (last && last.airing.start === item.airing.start) continue;
    kept.push(item);
  }
  return kept;
}

/** The programme with most minutes between 21:30 and midnight; the longest one when none airs then. */
export function mainProgramme(items: TvReadItemDTO[], ymd: string): TvReadItemDTO {
  const from = at(ymd, 21, 30).getTime();
  const to = at(ymd, 24).getTime();
  const minutes = (item: TvReadItemDTO) => Math.max(0, Math.min(ms(item.airing.end), to) - Math.max(ms(item.airing.start), from));
  const length = (item: TvReadItemDTO) => ms(item.airing.end) - ms(item.airing.start);
  return items.reduce((best, item) => ((minutes(item) - minutes(best)) || (length(item) - length(best))) > 0 ? item : best);
}

export class TonightService {
  constructor(
    private readonly tvRead: Pick<TvReadQueryService, 'getAiringsStarting'>,
    private readonly catalog: Pick<IMediaCatalogRepository, 'findManyByTmdbIds'>,
    private readonly cache: Pick<ICacheRepository, 'get' | 'set'>,
    private readonly programmeEligibility?: Pick<ProgrammeEligibility, 'current'>,
    private readonly now: () => Date = () => new Date()
  ) {}

  private today(): string {
    return DateUtils.formatYYYYMMDD(this.now());
  }

  private async cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    const hit = await this.cache.get<T>(key);
    if (hit) return hit;
    const value = await load();
    await this.cache.set(key, value, CACHE_TTL_SECONDS);
    return value;
  }

  /** The evening on every national channel and on one feed of each regional channel. */
  async tonight(): Promise<TonightDTO> {
    const { date, channels } = await this.evening();
    const brief = ({ description: _d, image: _i, facts: _f, ...programme }: TonightProgrammeDTO) => programme;
    return { date, channels: channels.map((channel) => ({ ...channel, items: channel.items.map(brief) })) };
  }

  /** The evening of one national channel, by its page slug. Null: that page does not exist. */
  async tonightChannel(slug: string): Promise<TonightChannelPageDTO | null> {
    const { date, channels } = await this.evening();
    const national = channels.filter((channel) => channel.scope === 'national');
    const channel = national.find((entry) => entry.path === channelPagePath(slug));
    if (!channel) return null;
    const others = national.filter((entry) => entry !== channel).map(({ name, path, icon, main }) => ({ name, path, icon, main }));
    return { date, channel, others };
  }

  private async evening(): Promise<TonightDTO> {
    const tonight = await this.loadEvening();
    return {
      ...tonight,
      channels: tonight.channels.map((channel) => ({ ...channel, main: this.linked(channel.main), items: channel.items.map((item) => this.linked(item)) })),
    };
  }

  /** The programme's own page when it has one. Applied on every read: the eligibility list is built minutes after a start. */
  private linked<T extends { title: string; path: string }>(item: T): T {
    if (!item.path.startsWith('/contenido/')) return item;
    try {
      return { ...item, path: programmePathFor(this.programmeEligibility?.current(), item) ?? item.path };
    } catch {
      return item;
    }
  }

  private loadEvening(): Promise<TonightDTO> {
    const ymd = this.today();
    return this.cached(`tv:tonight:${ymd}`, async () => {
      const { from, to } = evening(ymd);
      const rows = await this.airings(from, to, { scopes: OPEN_SCOPES });
      const byChannel = new Map<string, TvReadItemDTO[]>();
      for (const row of rows) byChannel.set(row.channel.id, [...(byChannel.get(row.channel.id) || []), row]);

      // An evening with no national channel is a missing schedule, not a fact: fail, so the pages answer 503 and not 404.
      if (!rows.some(isNational)) throw new Error(`No national airings for the evening of ${ymd}`);

      const picked: Array<{ items: TvReadItemDTO[]; main: TvReadItemDTO }> = [];
      for (const list of byChannel.values()) {
        const items = oneTimeline(list);
        const main = mainProgramme(items, ymd);
        const repeated = !isNational(main) && picked.some((other) =>
          other.main.channel.region === main.channel.region &&
          other.main.program.normalizedTitle === main.program.normalizedTitle &&
          Math.abs(ms(other.main.airing.start) - ms(main.airing.start)) <= SAME_SLOT_MS);
        if (!repeated) picked.push({ items, main });
      }

      const facts = await this.facts(picked.flatMap(({ items }) => items));
      const channels = picked.map(({ items, main }): TonightChannelDTO => {
        const { channel } = main;
        const programmes = items.map((item) => this.programme(item, facts));
        return {
          id: channel.id,
          name: channel.name,
          path: channelPagePath(channel.normalizedName || channel.id),
          icon: channel.icon,
          scope: isNational(main) ? 'national' : 'regional',
          region: channel.region,
          main: programmes[items.indexOf(main)],
          items: programmes,
        };
      });
      return { date: dashed(ymd), channels };
    });
  }

  /** Films of a day (yyyy-mm-dd, from today to +7) or of tonight. Null: that page does not exist. */
  async films(date?: string): Promise<FilmsDTO | null> {
    const today = this.today();
    const dates = await this.filmDates();
    if (!dates.includes(dashed(today))) await this.tonight(); // throws when the whole schedule is missing
    if (date) return dates.includes(date) ? { ...(await this.filmList(date.replace(/-/g, ''), false)), dates } : null;
    const list = await this.filmList(today, true);
    return list.films.length ? { ...list, dates } : null;
  }

  async filmDates(): Promise<string[]> {
    const today = this.today();
    return this.cached(`tv:films:dates:${today}`, async () => {
      const days = Array.from({ length: FILM_DAYS_AHEAD + 1 }, (_, i) => DateUtils.formatYYYYMMDD(at(today, i * 24 + 12)));
      const lists = await Promise.all(days.map((day) => this.filmList(day, false)));
      return days.filter((_, i) => lists[i].films.length >= MIN_FILMS).map(dashed);
    });
  }

  private filmList(ymd: string, night: boolean): Promise<Omit<FilmsDTO, 'dates'>> {
    return this.cached(`tv:films:${ymd}:${night ? 'night' : 'day'}`, async () => {
      const { from, to } = night ? evening(ymd) : { from: at(ymd, 0), to: at(ymd, 24) };
      const rows = await this.airings(from, to, { scopes: [...OPEN_SCOPES, 'spanish_pay'], category: 'Cine' });
      // "Cine" is the slot's name on some regional channels, not a film.
      const named = rows.filter((row) => row.program.normalizedTitle !== 'cine' && ms(row.airing.end) - ms(row.airing.start) >= MIN_FILM_MS);
      const facts = await this.facts(named);

      const films = new Map<string, FilmDTO>();
      for (const row of named) {
        const { start, end, ...programme } = this.programme(row, facts);
        const key = row.program.workPath || row.program.normalizedTitle;
        const free = OPEN_SCOPES.includes(String(row.channel.market?.scope));
        const film = films.get(key) ?? { ...programme, free: false, featured: false, airings: [] };
        if (!film.airings.some((other) => other.start === start && other.channel === row.channel.name)) {
          film.airings.push({ start, end, channel: row.channel.name, channelPath: channelPagePath(row.channel.normalizedName || row.channel.id), free });
        }
        film.free ||= free;
        films.set(key, film);
      }
      const list = [...films.values()];
      const featured = new Set(list.filter((film) => film.facts?.rating && film.image && film.description)
        .sort((a, b) => b.facts!.rating! - a.facts!.rating!).slice(0, FEATURED_FILMS));
      return {
        date: dashed(ymd),
        night,
        films: list.map((film) => featured.has(film)
          ? { ...film, featured: true }
          : film.free ? film : { ...film, description: undefined, image: undefined, facts: film.facts && { ...film.facts, cast: [] } }),
      };
    });
  }

  /** The football matches of the guide, from four weeks ago to `days` days from today; first airings only. */
  private async footballMatches(scopes: string[], days: number): Promise<FreeMatch[]> {
    const today = this.today();
    // The category has an index; without it this reads every airing of the month (11 s).
    const filter = { scopes, category: ['Deportes', 'Sin clasificar'], title: / - | vs\.? /i };
    const rows = await this.airings(at(today, -24 * FOOTBALL_DAYS_BACK), at(today, 24 * days), filter, 'esport_3');
    // A month without a single "A - B" title is a missing schedule: fail, so the page answers 503.
    if (!rows.length) throw new Error(`No matchups in the guide around ${today}`);
    // TV3 Cat is TV3 for abroad.
    const scopeOf = (scope?: string) => (scope === 'national_tdt' ? 'national' : scope === 'spanish_pay' ? 'pay' : 'regional');
    return freeFootballMatches(rows.filter((row) => row.channel.id !== 'tv3_cat').map(({ channel, program, airing }) => ({
      channel: {
        id: channel.id,
        name: channel.name,
        path: channelPagePath(channel.normalizedName || channel.id),
        icon: channel.icon,
        scope: scopeOf(channel.market?.scope),
        region: channel.market?.scope === 'regional' ? channel.region : undefined,
      },
      title: program.title,
      description: program.description,
      start: airing.start,
      end: airing.end,
    })));
  }

  /** D3: the same on every Spanish channel, pay channels too, from today on; `recent` are the matches of the last weeks. */
  footballInGuide(days: number): Promise<{ matches: FreeMatch[]; recent: FreeMatch[] }> {
    const today = this.today();
    return this.cached(`tv:football-guide:${today}:${days}`, async () => {
      const all = await this.footballMatches([...OPEN_SCOPES, 'spanish_pay'], days);
      const isPast = (match: FreeMatch) => ms(match.start) < at(today, 0).getTime();
      return { matches: all.filter((match) => !isPast(match)), recent: all.filter(isPast) };
    });
  }

  /** F4: the matches on free-to-air channels from today on, and who showed football lately. */
  freeFootball(): Promise<FreeFootballDTO> {
    const today = this.today();
    return this.cached(`tv:free-football:${today}`, async () => {
      const matches = await this.footballMatches(OPEN_SCOPES, FOOTBALL_DAYS_AHEAD + 1);
      const dayOf = (match: FreeMatch) => DateUtils.formatYYYYMMDD(new Date(match.start));
      const days = Array.from({ length: FOOTBALL_DAYS_AHEAD + 1 }, (_, i) => DateUtils.formatYYYYMMDD(at(today, i * 24 + 12)));
      const channels = new Map<string, FreeFootballDTO['channels'][number]>();
      for (const match of matches.filter((entry) => dayOf(entry) < today)) {
        for (const channel of match.channels) {
          const entry = channels.get(channel.id) ?? { channel, matches: 0, competitions: [] };
          entry.matches++;
          if (!entry.competitions.includes(match.competition)) entry.competitions.push(match.competition);
          channels.set(channel.id, entry);
        }
      }
      return {
        days: days.map((day) => ({ date: dashed(day), matches: matches.filter((match) => dayOf(match) === day) })),
        recentDays: FOOTBALL_DAYS_BACK,
        channels: [...channels.values()].sort((a, b) => b.matches - a.matches),
      };
    });
  }

  private async airings(from: Date, to: Date, filter: { scopes: string[]; category?: string | string[]; title?: RegExp }, keep?: string): Promise<TvReadItemDTO[]> {
    const rows = await this.tvRead.getAiringsStarting(from, to, filter);
    const seen = new Set<string>();
    return rows.filter((row) => {
      // An airing that crosses midnight is stored under both days; a feed error is titled "[object Object]"; a programme
      // titled like its channel ("Real Madrid TV" on Real Madrid TV) is a filler for an unknown schedule.
      const key = `${row.channel.id}|${row.airing.start}|${row.program.normalizedTitle}`;
      if (seen.has(key) || (isSecondFeed(row) && row.channel.id !== keep) || !row.program.title || row.program.title.includes('[object Object]') ||
        row.program.title.toLowerCase() === row.channel.name.toLowerCase()) return false;
      seen.add(key);
      return true;
    });
  }

  private async facts(rows: TvReadItemDTO[]): Promise<Map<string, MediaCatalogEntry>> {
    const ids = (prefix: string) =>
      [...new Set(rows.filter((row) => row.program.workPath?.startsWith(prefix) && row.program.tmdbId).map((row) => row.program.tmdbId!))];
    const [films, series] = await Promise.all([
      this.catalog.findManyByTmdbIds('movie', ids('/peliculas/')),
      this.catalog.findManyByTmdbIds('tv', ids('/series/')),
    ]);
    return new Map([
      ...films.map((entry) => [`/peliculas/:${entry.tmdbId}`, entry] as const),
      ...series.map((entry) => [`/series/:${entry.tmdbId}`, entry] as const),
    ]);
  }

  private programme(item: TvReadItemDTO, facts: Map<string, MediaCatalogEntry>): TonightProgrammeDTO {
    const { program, airing, assets } = item;
    const entry = program.workPath ? facts.get(`${program.workPath.replace(/[^/]+$/, '')}:${program.tmdbId}`) : undefined;
    const synopsis = entry?.synopsisLanguage === 'en' ? undefined : entry?.synopsis;
    return {
      title: program.title,
      path: program.workPath || programDetailPath(item.id),
      start: airing.start,
      end: airing.end,
      category: program.editorialCategory,
      description: shorten(synopsis || program.description),
      image: (assets?.backdrop || assets?.poster || assets?.primary)?.url,
      ...(entry ? {
        facts: {
          year: entry.year,
          runtimeMinutes: entry.runtimeMinutes,
          rating: (entry.voteCount ?? 0) >= MIN_VOTES ? entry.rating : undefined,
          genres: entry.canonicalGenres.slice(0, 3),
          directors: entry.directors.slice(0, 2),
          cast: entry.castSummary.slice(0, 4).map((person) => person.name),
        },
      } : {}),
    };
  }
}
