/**
 * D3: "Partidos de fútbol hoy en TV" (`/deportes/futbol`). The providers know which matches are played and when; the
 * Spanish TV guide knows the channels and the Spanish names, but it is full of repeats. Each one corrects the other.
 */
import type { TonightService } from '@/application/services/TonightService';
import type { FreeMatch } from '@/domain/services/freeFootball';
import type { FootballMatch, FootballTeam } from '@/domain/sports/football/types';
import { DateUtils } from '@/shared/utils/dateUtils';
import { isTimeUnknown, sameName, sameTeam, sidesInCommon } from './FootballMatchMerge';
import type { FootballQueryService } from './FootballQueryService';

export interface OnTvTeamDTO { name: string; crest?: string }
export interface OnTvMatchDTO {
  /** The match page, when a provider has the match. */
  slug?: string;
  home: OnTvTeamDTO;
  away: OnTvTeamDTO;
  competition: string;
  round?: string;
  start: string;
  /** Empty: no channel has announced it. */
  channels: Array<{ name: string; path?: string; /** Absent: not known. */ free?: boolean }>;
}
export interface OnTvDTO {
  /** A week from today, also the days without matches. */
  days: Array<{ date: string; matches: OnTvMatchDTO[] }>;
}

export const ON_TV_DAYS = 7;
const SAME_KICKOFF_MS = 30 * 60_000;

/** The guide's competitions that the providers cover whole: there, a match without a fixture at that time is a repeat. */
const COVERED: Record<string, string> = {
  'LaLiga EA Sports': 'laliga', 'Champions League': 'champions-league', 'Europa League': 'europa-league', 'Conference League': 'conference-league',
  'Premier League': 'premier-league', Championship: 'championship', 'Serie A': 'serie-a', Bundesliga: 'bundesliga', 'Liga francesa': 'ligue-1',
  'Liga portuguesa': 'primeira-liga', Eredivisie: 'eredivisie',
};
/** Covered only in part, so the guide is also right on its own. */
const PARTLY_COVERED: Record<string, string> = { 'Copa de Alemania': 'dfb-pokal', 'Nations League': 'nations-league', 'Copa del Rey': 'copa-del-rey' };
/** The order within one kick-off time. */
const MAIN = ['seleccion-espanola', 'mundial', 'eurocopa', 'nations-league', 'laliga', 'copa-del-rey', 'champions-league', 'europa-league', 'conference-league', 'premier-league'];
/** Listed also before a channel announces them. */
const ALWAYS = MAIN.filter((slug) => slug !== 'europa-league' && slug !== 'conference-league');
const MAIN_NAMES = Object.fromEntries(Object.entries({ ...COVERED, ...PARTLY_COVERED }).map(([name, slug]) => [slug, name]));

const ms = (iso: string) => new Date(iso).getTime();

/** The name the Spanish guide gives a team, if it can only be that team of the competition. */
function guideName(team: FootballTeam, names: string[], rivals: FootballTeam[]): string {
  const uses = new Map<string, number>();
  for (const name of names) if (sameName(name, team.name)) uses.set(name, (uses.get(name) ?? 0) + 1);
  const clear = [...uses].filter(([name]) => !rivals.some((rival) => rival.slug !== team.slug && sameName(name, rival.name)));
  return clear.sort((a, b) => b[1] - a[1])[0]?.[0] ?? team.name;
}

/**
 * `guide` and `recent`: first airings only. `tables`: the teams of each league, by slug. A fixture that no channel
 * confirms is listed only if both teams are in its league's table.
 */
export function matchesOnTv(guide: FreeMatch[], fixtures: FootballMatch[], recent: FreeMatch[] = [], tables: Record<string, FootballTeam[]> = {}): OnTvMatchDTO[] {
  const rows: Array<OnTvMatchDTO & { rank: number }> = [];
  const rank = (slug?: string) => (slug && MAIN.includes(slug) ? MAIN.indexOf(slug) : MAIN.length);
  const playable = fixtures.filter((f) => !isTimeUnknown(f) && !['postponed', 'suspended', 'cancelled'].includes(f.status));
  const used = new Map<FootballMatch, OnTvMatchDTO>();

  for (const match of guide) {
    const slug = COVERED[match.competition] ?? PARTLY_COVERED[match.competition];
    const [first, second] = playable
      .filter((f) => f.competition.slug === slug && Math.abs(ms(f.kickoffAt) - ms(match.start)) <= SAME_KICKOFF_MS)
      .map((f) => ({ f, sides: sidesInCommon(f, match.home, match.away) }))
      .filter(({ sides }) => sides > 0)
      .sort((a, b) => b.sides - a.sides);
    // A tie means the names do not tell which match it is.
    const fixture = first && first.sides > (second?.sides ?? 0) ? first.f : undefined;
    if (!fixture && COVERED[match.competition]) continue;
    const channels = match.channels.map((c) => ({ name: c.name, path: c.path, free: c.scope !== 'pay' }));
    const known = fixture && used.get(fixture);
    if (known) {
      known.channels.push(...channels.filter((c) => !known.channels.some((other) => other.name === c.name)));
      continue;
    }
    const row = {
      slug: fixture?.slug,
      home: { name: match.home, crest: fixture?.homeTeam.crest ?? undefined },
      away: { name: match.away, crest: fixture?.awayTeam.crest ?? undefined },
      competition: match.competition,
      round: match.round,
      start: fixture?.kickoffAt ?? match.start,
      channels,
      rank: rank(slug),
    };
    rows.push(row);
    if (fixture) used.set(fixture, row);
  }

  for (const fixture of playable) {
    // A channel set by hand in the admin counts even if the guide does not name the match.
    const channels = fixture.broadcasts.filter((b) => b.provenance === 'override').map((b) => ({ name: b.channelName, path: b.channelPath }));
    if (used.has(fixture) || (!channels.length && !ALWAYS.includes(fixture.competition.slug))) continue;
    const { slug } = fixture.competition;
    const table = tables[slug] ?? [];
    if (table.length && ![fixture.homeTeam, fixture.awayTeam].every((team) => table.some((row) => sameTeam(row, team)))) continue;
    const competition = MAIN_NAMES[slug] ?? fixture.competition.name;
    const names = [...recent, ...guide].filter((match) => match.competition === competition).flatMap((match) => [match.home, match.away]);
    const rivals = fixtures.filter((f) => f.competition.slug === slug).flatMap((f) => [f.homeTeam, f.awayTeam]);
    rows.push({
      slug: fixture.slug,
      home: { name: guideName(fixture.homeTeam, names, rivals), crest: fixture.homeTeam.crest ?? undefined },
      away: { name: guideName(fixture.awayTeam, names, rivals), crest: fixture.awayTeam.crest ?? undefined },
      competition,
      start: fixture.kickoffAt,
      channels,
      rank: rank(slug),
    });
  }
  return rows
    .sort((a, b) => ms(a.start) - ms(b.start) || Number(!a.channels.length) - Number(!b.channels.length) || a.rank - b.rank)
    .map(({ rank: _rank, ...row }) => row);
}

export class FootballOnTvService {
  constructor(
    private readonly football: Pick<FootballQueryService, 'getMatches' | 'getCompetition'>,
    private readonly tonight: Pick<TonightService, 'footballInGuide'>,
    private readonly now: () => Date = () => new Date()
  ) {}

  async onTv(): Promise<OnTvDTO> {
    const today = DateUtils.formatYYYYMMDD(this.now());
    const noon = Date.parse(`${today.slice(0, 4)}-${today.slice(4, 6)}-${today.slice(6)}T12:00:00Z`);
    const days = Array.from({ length: ON_TV_DAYS }, (_, i) => new Date(noon + i * 86_400_000).toISOString().slice(0, 10));
    const [guide, { matches }] = await Promise.all([
      this.tonight.footballInGuide(ON_TV_DAYS),
      this.football.getMatches({ dateFrom: days[0], dateTo: days[ON_TV_DAYS - 1], limit: 500 }),
    ]);
    const tables = await Promise.all(['laliga', 'premier-league', 'champions-league'].map(async (slug) => {
      // The table is only a check: without it the list is still good.
      const standings = await this.football.getCompetition(slug).then((c) => c.standings, () => []);
      return [slug, standings.map((row) => row.team)] as const;
    }));
    const rows = matchesOnTv(guide.matches, matches, guide.recent, Object.fromEntries(tables));
    const dayOf = (row: OnTvMatchDTO) => DateUtils.formatYYYYMMDD(new Date(row.start));
    return { days: days.map((date) => ({ date, matches: rows.filter((row) => dayOf(row) === date.replace(/-/g, '')) })) };
  }
}
