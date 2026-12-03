/**
 * Maps the public /embed/programacion query (the iframe contract already embedded on third-party sites)
 * to the attributes of the <epg-grid> widget, so every existing snippet keeps working.
 */
export interface EpgGridAttrs {
  src: string;
  theme: 'light' | 'dark';
  limit: string;
  hours: string;
  refresh: string;
  from: string | null;
  channels: string | null;
}

type Params = { get(name: string): string | null };

/** Legacy `channelTypes` (and their `category` aliases) → backend channel groups. */
const TYPE_GROUPS: Record<string, string> = {
  TDT: 'tdt',
  AUTONOMICO: 'autonomico',
  MOVISTAR: 'movistar',
  CABLE: 'cable',
  OTT: 'online',
};
const CATEGORY_TYPES: Record<string, string[] | undefined> = {
  tdt: ['TDT'],
  autonomicos: ['AUTONOMICO'],
  autonomicas: ['AUTONOMICO'],
  tvpago: ['MOVISTAR', 'OTT', 'CABLE'],
  tematicos: ['MOVISTAR', 'OTT', 'CABLE'],
};
const DAY_OFFSET: Record<string, number> = { yesterday: -1, today: 0, tomorrow: 1, after_tomorrow: 2 };
const DAY_MS = 86_400_000;

const madridParts = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Madrid',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  hourCycle: 'h23',
});

function partsOf(date: Date): { y: number; m: number; d: number; h: number } {
  const p = Object.fromEntries(madridParts.formatToParts(date).map((part) => [part.type, part.value]));
  return { y: Number(p['year']), m: Number(p['month']), d: Number(p['day']), h: Number(p['hour']) };
}

/** The instant of `hour`:00 on a Madrid calendar day (DST-safe: corrects by Madrid's offset at that time). */
export function madridInstant(y: number, m: number, d: number, hour: number): Date {
  const guess = Date.UTC(y, m - 1, d, hour);
  const seen = partsOf(new Date(guess));
  const offsetHours = (Date.UTC(seen.y, seen.m - 1, seen.d, seen.h) - guess) / 3_600_000;
  return new Date(guess - offsetHours * 3_600_000);
}

const clamp = (raw: string | null, min: number, max: number, fallback: number): number => {
  const n = Number(raw);
  return raw !== null && raw.trim() !== '' && Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
};
const csv = (raw: string | null): string[] =>
  String(raw ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);

export function embedWidgetAttrs(params: Params, now = new Date()): EpgGridAttrs {
  // Channel groups: explicit channelTypes win over the category alias.
  const types = csv(params.get('channelTypes')).map((t) => t.toUpperCase());
  const groups = (types.length ? types : CATEGORY_TYPES[String(params.get('category') ?? '').toLowerCase()] ?? [])
    .map((type) => TYPE_GROUPS[type])
    .filter(Boolean);
  const src = groups.length ? `/v2/widget/grid?group=${encodeURIComponent(groups.join(','))}` : '/v2/widget/grid';

  // date (alias or YYYYMMDD) + timeSlot (0-7, three-hour slots) → window start; without either, "now".
  const rawDate = String(params.get('date') ?? 'today').trim().toLowerCase();
  const rawSlot = params.get('timeSlot');
  const slot = rawSlot !== null && /^[0-7]$/.test(rawSlot.trim()) ? Number(rawSlot) : null;
  let from: string | null = null;
  const today = partsOf(now);
  let day: { y: number; m: number; d: number } | null = null;
  if (/^\d{8}$/.test(rawDate)) {
    day = { y: Number(rawDate.slice(0, 4)), m: Number(rawDate.slice(4, 6)), d: Number(rawDate.slice(6, 8)) };
  } else if (rawDate in DAY_OFFSET && rawDate !== 'today') {
    day = partsOf(new Date(now.getTime() + DAY_OFFSET[rawDate] * DAY_MS));
  }
  if (day || slot !== null) {
    const base = day ?? today;
    from = madridInstant(base.y, base.m, base.d, slot !== null ? slot * 3 : today.h).toISOString();
  }

  return {
    src,
    theme: params.get('theme') === 'dark' ? 'dark' : 'light',
    limit: String(clamp(params.get('channels'), 1, 100, 5)),
    hours: String(clamp(params.get('hours'), 1, 24, 6)),
    refresh: String(clamp(params.get('autorefresh'), 60, 3600, 300)),
    from,
    channels: csv(params.get('channelIds')).join(',') || null,
  };
}
