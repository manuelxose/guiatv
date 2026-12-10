import { Team } from './models';

export interface OnTvChannel {
  readonly name: string;
  readonly path?: string;
  /** Absent: not known. */
  readonly free?: boolean;
}
export interface OnTvMatch {
  /** The match page, when there is one. */
  readonly slug?: string;
  readonly home: Team;
  readonly away: Team;
  readonly competition: string;
  readonly round?: string;
  readonly start: string;
  readonly channels: readonly OnTvChannel[];
}
/** One Madrid day (yyyy-mm-dd). */
export interface OnTvDay { readonly date: string; readonly matches: readonly OnTvMatch[] }

export type OnTvAccess = 'all' | 'free' | 'pay';
export interface OnTvSection { readonly title: string; readonly days: readonly OnTvDay[] }

const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();

/** Today, tomorrow, what is left of this weekend and, when today is empty, the next day with matches. `week` starts today. */
export function onTvSections(week: readonly OnTvDay[]): OnTvSection[] {
  const [today, tomorrow, ...rest] = week;
  if (!today) return [];
  // On a Sunday, the Saturday six days later is another weekend.
  const weekend = weekday(today.date) === 0 ? [] : rest.filter((day) => [0, 6].includes(weekday(day.date)));
  const next = today.matches.length ? undefined : nextDay(week);
  return [
    { title: 'Hoy', days: [today] },
    { title: 'Mañana', days: tomorrow ? [tomorrow] : [] },
    { title: 'Próximos partidos', days: next && next !== tomorrow && !weekend.includes(next) ? [next] : [] },
    { title: 'Este fin de semana', days: weekend },
  ].map((section) => ({ ...section, days: section.days.filter((day) => day.matches.length) })).filter((section) => section.days.length);
}

export const nextDay = (week: readonly OnTvDay[]): OnTvDay | undefined => week.find((day) => day.matches.length);

export function filterOnTv(matches: readonly OnTvMatch[], access: OnTvAccess, competition: string): OnTvMatch[] {
  return matches.filter((match) =>
    (!competition || match.competition === competition) &&
    (access === 'all' || match.channels.some((channel) => channel.free === (access === 'free'))));
}
