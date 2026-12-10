/**
 * F4: "Lo más programado en la TDT", one month of tv_broadcast_observations summed up for a public report.
 * The history says what was ANNOUNCED, never what aired, so the report counts "pases programados".
 */
import type { BroadcastObservation } from './BroadcastObservation';
import { buildCanonicalBrandKey, parseEpisodeTitle } from './canonicalBrand';

export type ReportObservation = Pick<BroadcastObservation, 'channelId' | 'startUtc' | 'endUtc' | 'title' | 'sources'>;

export interface ReportRow {
  title: string;
  airings: number;
  hours: number;
  /** Channel names, the one with most airings first. */
  channels: string[];
  path?: string;
}

export interface ReportChannel {
  name: string;
  path: string;
  hours: number;
  /** The title with most scheduled hours on the channel, and its share of them. */
  top: { title: string; airings: number; hours: number; percent: number };
}

export interface MonthlyTvReport {
  month: string;
  airings: number;
  hours: number;
  films: number;
  series: ReportRow[];
  kids: ReportRow[];
  shows: ReportRow[];
  topFilms: ReportRow[];
  channels: ReportChannel[];
}

export interface ReportContext {
  month: string;
  channels: Array<{ id: string; name: string; path: string }>;
  /** Editorial category of a brand key. */
  categoryOf: (brandKey: string) => string | undefined;
  /** Public page of a title, if it has one. */
  pathOf: (title: string, category: string) => string | undefined;
}

/** Shorter "Cine" slots are trailers and interviews; longer ones are a gap in the guide stretched over one film. */
const MIN_FILM_MS = 70 * 60_000;
const MAX_FILM_MS = 5 * 3_600_000;
const HOUR = 3_600_000;
/** Fewer airings than this and the order between films is a tie, not a ranking. */
const MIN_FILM_AIRINGS = 4;
/** Slot names the guides use when they do not know the film, and paid programming: neither is a programme. */
const NOT_A_PROGRAMME = /^((cine|pel[ií]cula)$|(galer[ií]a del coleccionista|de compras|la tienda|teletienda|pazy|sportium|love shopping)\b)/i;
/** Checked against their synopses: the guides file a reality show about storage auctions and a quiz about series as "Series". */
const CATEGORY_FIXES: Record<string, string> = { quien_da_mas: 'Entretenimiento', la_chica_de_las_series: 'Entretenimiento' };
/** "Gumball Single Story" is how one guide lists the same series. */
const FEED_SUFFIX = /\s+single story$/i;

const span = (o: ReportObservation) => o.endUtc.getTime() - o.startUtc.getTime();

/**
 * One channel's schedule without the copies that a second guide adds a few minutes earlier or later. The airing that
 * more guides agree on wins; another one that overlaps it by more than half of the shorter of the two is dropped.
 */
export function singleSchedule<T extends ReportObservation>(rows: T[]): T[] {
  const kept: T[] = [];
  const ranked = [...rows].sort((a, b) => b.sources.length - a.sources.length || a.startUtc.getTime() - b.startUtc.getTime());
  for (const row of ranked) {
    const clashes = kept.some((k) => {
      const shared = Math.min(k.endUtc.getTime(), row.endUtc.getTime()) - Math.max(k.startUtc.getTime(), row.startUtc.getTime());
      return shared > Math.min(span(k), span(row)) / 2;
    });
    if (!clashes) kept.push(row);
  }
  return kept;
}

export function singleSchedules<T extends ReportObservation>(rows: T[]): T[] {
  const byChannel = new Map<string, T[]>();
  for (const o of rows) (byChannel.get(o.channelId) ?? byChannel.set(o.channelId, []).get(o.channelId)!).push(o);
  return [...byChannel.values()].flatMap(singleSchedule);
}

/** The title parser drops a closing mark together with the episode: "¿Quién da más" → "¿Quién da más?". */
const closeMarks = (title: string) =>
  title.startsWith('¿') && !title.includes('?') ? `${title}?` : title.startsWith('¡') && !title.includes('!') ? `${title}!` : title;

const seriesTitle = (title: string) => parseEpisodeTitle(title).seriesTitle.replace(FEED_SUFFIX, '');
const mostUsed = (counts: Map<string, number>) => [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'es'))[0][0];
const bump = (counts: Map<string, number>, key: string, by = 1) => counts.set(key, (counts.get(key) ?? 0) + by);

interface Tally { titles: Map<string, number>; channels: Map<string, number>; time: Map<string, number>; category?: string; airings: number; ms: number }

export function buildMonthlyTvReport(observations: ReportObservation[], ctx: ReportContext): MonthlyTvReport {
  const names = new Map(ctx.channels.map((c) => [c.id, c.name]));

  const brands = new Map<string, Tally>();
  const channelMs = new Map<string, number>();
  for (const o of singleSchedules(observations.filter((row) => names.has(row.channelId)))) {
    bump(channelMs, o.channelId, span(o));
    const key = buildCanonicalBrandKey(seriesTitle(o.title));
    let t = brands.get(key);
    if (!t) brands.set(key, (t = { titles: new Map(), channels: new Map(), time: new Map(), category: CATEGORY_FIXES[key] ?? ctx.categoryOf(key), airings: 0, ms: 0 }));
    if (t.category === 'Cine' && (span(o) < MIN_FILM_MS || span(o) > MAX_FILM_MS)) continue;
    bump(t.titles, seriesTitle(o.title));
    bump(t.channels, o.channelId);
    bump(t.time, o.channelId, span(o));
    t.airings++;
    t.ms += span(o);
  }

  const tallies = [...brands.values()].filter((t) => t.airings > 0).map((t) => ({ ...t, title: closeMarks(mostUsed(t.titles)) }));
  const channelNames = new Set(ctx.channels.map((c) => c.name.toLowerCase()));
  const programmes = tallies.filter((t) => !NOT_A_PROGRAMME.test(t.title) && !channelNames.has(t.title.toLowerCase()));
  const ranking = (categories: string[], size: number, minAirings = 1): ReportRow[] =>
    programmes
      .filter((t) => categories.includes(t.category ?? '') && t.airings >= minAirings)
      .sort((a, b) => b.airings - a.airings || b.ms - a.ms || a.title.localeCompare(b.title, 'es'))
      .slice(0, size)
      .map((t) => {
        // A film title is not enough to tell two films apart, so films carry no link.
        const path = t.category === 'Cine' ? undefined : ctx.pathOf(t.title, t.category!);
        return {
          title: t.title,
          airings: t.airings,
          hours: Math.round(t.ms / HOUR),
          channels: [...t.channels].sort((a, b) => b[1] - a[1]).map(([id]) => names.get(id)!),
          ...(path ? { path } : {}),
        };
      });

  const total = [...channelMs.values()].reduce((a, b) => a + b, 0);
  return {
    month: ctx.month,
    airings: tallies.reduce((n, t) => n + t.airings, 0),
    hours: Math.round(total / HOUR),
    films: programmes.filter((t) => t.category === 'Cine').length,
    series: ranking(['Series'], 25),
    kids: ranking(['Infantil'], 10),
    shows: ranking(['Entretenimiento', 'Documental'], 15),
    topFilms: ranking(['Cine'], 10, MIN_FILM_AIRINGS),
    channels: ctx.channels.flatMap((c) => {
      const ms = channelMs.get(c.id)!;
      const top = programmes.filter((t) => t.time.has(c.id)).sort((a, b) => b.time.get(c.id)! - a.time.get(c.id)!)[0];
      if (!top) return [];
      return [{
        name: c.name,
        path: c.path,
        hours: Math.round(ms / HOUR),
        top: { title: top.title, airings: top.channels.get(c.id)!, hours: Math.round(top.time.get(c.id)! / HOUR), percent: Math.round((top.time.get(c.id)! / ms) * 100) },
      }];
    }),
  };
}

const LISTS = [['series', 'Series'], ['kids', 'Infantil'], ['shows', 'Programas'], ['topFilms', 'Películas']] as const;
const cell = (value: string | number) => (/[",\n]/.test(String(value)) ? `"${String(value).replace(/"/g, '""')}"` : String(value));

/** The same rankings as the page, one row per title. */
export function reportCsv(report: MonthlyTvReport): string {
  const rows = LISTS.flatMap(([key, label]) => report[key].map((r, i) => [label, i + 1, r.title, r.airings, r.hours, r.channels.join(' / ')]));
  // The BOM makes Excel read the accents.
  return '\uFEFF' + [['lista', 'puesto', 'titulo', 'pases_programados', 'horas', 'canales'], ...rows].map((r) => r.map(cell).join(',')).join('\n') + '\n';
}
