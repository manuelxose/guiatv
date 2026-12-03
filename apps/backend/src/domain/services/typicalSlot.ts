/**
 * Roadmap A6: when a programme usually airs ("lunes a viernes, 21:00–21:40"), from its recent airings on its main
 * channel. Peninsular time. No pattern (irregular schedule, too few weeks) → null: the page then shows no slot, never
 * a guess.
 */
export interface SlotAiring {
  start: string; // ISO instant
  durationMinutes?: number;
  channelId: string;
  /** A1 market scope; national channels are read first (regional simulcasts repeat their programmes). */
  scope?: string;
}

export interface TypicalSlot {
  channelId: string;
  days: number[]; // 1 = Monday … 7 = Sunday
  start: string; // HH:MM
  end: string;
  durationMinutes: number;
  label: string;
}

const TOLERANCE_MINUTES = 15;
const MIN_SHARE_IN_SLOT = 0.6; // of the main channel's airings
const MIN_DAY_SHARE = 0.5; // of the weeks observed
const MIN_AIRINGS = 3;
const DAY_NAMES = ['', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados', 'domingos'];

const madrid = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit' });
const WEEKDAY: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

function local(iso: string): { day: number; minute: number; date: string } | null {
  const t = new Date(iso);
  if (Number.isNaN(t.getTime())) return null;
  const p = Object.fromEntries(madrid.formatToParts(t).map((x) => [x.type, x.value]));
  return { day: WEEKDAY[p.weekday], minute: Number(p.hour) * 60 + Number(p.minute), date: `${p.year}-${p.month}-${p.day}` };
}

const hhmm = (m: number) => `${String(Math.floor(((m % 1440) + 1440) % 1440 / 60)).padStart(2, '0')}:${String(((m % 60) + 60) % 60).padStart(2, '0')}`;
const round5 = (m: number) => Math.round(m / 5) * 5;
// Circular distance on the clock: 23:55 and 00:05 are 10 minutes apart.
const gap = (a: number, b: number) => Math.min(Math.abs(a - b), 1440 - Math.abs(a - b));

function daysLabel(days: number[]): string {
  const key = days.join('');
  if (key === '1234567') return 'todos los días';
  if (key === '12345') return 'lunes a viernes';
  if (key === '67') return 'fines de semana';
  if (key === '1234') return 'lunes a jueves';
  const names = days.map((d) => DAY_NAMES[d]);
  if (names.length === 1) return `los ${names[0]}`;
  return `${names.slice(0, -1).join(', ')} y ${names[names.length - 1]}`;
}

export function computeTypicalSlot(airings: SlotAiring[]): TypicalSlot | null {
  const byChannel = new Map<string, SlotAiring[]>();
  for (const a of airings) (byChannel.get(a.channelId) ?? byChannel.set(a.channelId, []).get(a.channelId)!).push(a);
  // Candidates: channels with at least half the busiest one's airings (a handful of stray repeats never sets the slot).
  // National first, then the busiest; an irregular feed (a simulcast) yields to the next candidate with a pattern.
  const busiest = Math.max(...[...byChannel.values()].map((a) => a.length));
  const national = (a: SlotAiring[]) => (a[0].scope === 'national_tdt' ? 1 : 0);
  const candidates = [...byChannel].filter(([, a]) => a.length * 2 >= busiest).sort((x, y) => national(y[1]) - national(x[1]) || y[1].length - x[1].length);
  for (const [channelId, own] of candidates) {
    const slot = channelSlot(channelId, own);
    if (slot) return slot;
  }
  return null;
}

// Back-to-back episodes (21:30 + 22:00) are one block: the gap between them is at most this.
const BACK_TO_BACK_MINUTES = 5;

function mergeBackToBack(own: SlotAiring[]): SlotAiring[] {
  const out: SlotAiring[] = [];
  for (const a of [...own].sort((x, y) => Date.parse(x.start) - Date.parse(y.start))) {
    const prev = out[out.length - 1];
    const prevEnd = prev ? Date.parse(prev.start) + (Number(prev.durationMinutes) || 0) * 6e4 : NaN;
    const startsAt = Date.parse(a.start);
    if (prev && startsAt >= prevEnd - 6e4 && startsAt - prevEnd <= BACK_TO_BACK_MINUTES * 6e4) {
      out[out.length - 1] = { ...prev, durationMinutes: Math.round((startsAt + (Number(a.durationMinutes) || 0) * 6e4 - Date.parse(prev.start)) / 6e4) };
    } else out.push(a);
  }
  return out;
}

function channelSlot(channelId: string, airings: SlotAiring[]): TypicalSlot | null {
  const own = mergeBackToBack(airings);
  if (own.length < MIN_AIRINGS) return null;

  const points = own.map((a) => ({ ...local(a.start)!, duration: Number(a.durationMinutes) || 0 })).filter((p) => p.day);
  // Modal start: the 5-minute start time with the most airings within the tolerance.
  const starts = [...new Set(points.map((p) => round5(p.minute)))];
  const near = (m: number) => points.filter((p) => gap(p.minute, m) <= TOLERANCE_MINUTES).length;
  const exact = (m: number) => points.filter((p) => round5(p.minute) === m).length;
  // Ties (one outlier start pulls the same neighbours) go to the start most airings actually share.
  const mode = starts.sort((a, b) => near(b) - near(a) || exact(b) - exact(a) || a - b)[0];
  const inSlot = points.filter((p) => gap(p.minute, mode) <= TOLERANCE_MINUTES);
  if (inSlot.length / points.length < MIN_SHARE_IN_SLOT) return null;

  const dates = points.map((p) => p.date).sort();
  const weeks = Math.floor((Date.parse(dates[dates.length - 1]) - Date.parse(dates[0])) / (7 * 864e5)) + 1;
  const days = [1, 2, 3, 4, 5, 6, 7].filter((d) => new Set(inSlot.filter((p) => p.day === d).map((p) => p.date)).size >= Math.max(1, weeks * MIN_DAY_SHARE));
  if (!days.length) return null;

  const durations = inSlot.map((p) => p.duration).filter((d) => d > 0).sort((a, b) => a - b);
  const durationMinutes = durations.length ? Math.max(5, round5(durations[Math.floor(durations.length / 2)])) : 0;
  if (!durationMinutes) return null;
  const start = hhmm(mode);
  const end = hhmm(mode + durationMinutes);
  return { channelId, days, start, end, durationMinutes, label: `${daysLabel(days)}, ${start}–${end}` };
}
