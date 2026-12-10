/**
 * F4: the football matches that free-to-air channels announce. The guides file summaries, futsal, basketball and old
 * matches under football (some even "en directo"), so a match is listed only if all of it holds: a known football
 * competition, this season, a slot long enough for a whole match, at match time, and no earlier airing of the same match.
 */
export interface FootballAiring {
  channel: { id: string; name: string; path: string; icon?: string; scope: 'national' | 'regional' | 'pay'; region?: string };
  title: string;
  description?: string;
  start: string;
  end: string;
}

export interface FreeMatch {
  home: string;
  away: string;
  competition: string;
  round?: string;
  start: string;
  /** The guide itself marks it "DIRECTO". Its absence says nothing. */
  live: boolean;
  channels: FootballAiring['channel'][];
}

/** A whole match with its break; the repeats are cut to 100 minutes or less. */
const MIN_MATCH_MS = 105 * 60_000;
const MAX_MATCH_MS = 240 * 60_000;
/** shortcut: kick-offs from 11:00 to 22:59 in Madrid; widen it for a tournament played in America. */
const FIRST_HOUR = 11;
const LAST_HOUR = 22;
/** shortcut: the federation leagues' rounds are from Friday to Sunday, and pay channels repeat them on the other days; a midweek round there is lost. */
const isMidweek = (iso: string) => ['Mon', 'Tue', 'Wed', 'Thu'].includes(new Date(iso).toLocaleDateString('en-US', { timeZone: 'Europe/Madrid', weekday: 'short' }));
const SAME_KICKOFF_MS = 45 * 60_000;

const OTHER_SPORT = /sala\b|futsal|balon[cm]|basquet|basket|\bfiba\b|endesa|handbol|handball|vole[yi]|hockey|hoquei|hoqui|patines|padel|dardos|darts|rugby|waterpolo|futbol playa|esports/;
const NOT_A_MATCH = /resumen|mejores momentos|historia|clasicos|vintage|leyenda/;

const COMPETITIONS: Array<[RegExp, string]> = [
  [/^laliga ea sports/, 'LaLiga EA Sports'],
  [/^laliga hypermotion/, 'LaLiga Hypermotion'],
  [/^(primera division femenina|liga f\b)/, 'Liga F'],
  [/^primera (federacion|rfef)/, 'Primera Federación'],
  [/^segunda (federacion|rfef)/, 'Segunda Federación'],
  [/^tercera (federacion|rfef)/, 'Tercera Federación'],
  [/^copa del rey/, 'Copa del Rey'],
  [/^copa de la reina/, 'Copa de la Reina'],
  [/^supercopa de espana f/, 'Supercopa de España femenina'],
  [/^supercopa de espana/, 'Supercopa de España'],
  [/^(uefa )?(women'?s champions league|champions league f|liga de campeones f)/, 'Champions League femenina'],
  [/^(uefa )?(champions league|liga de campeones)/, 'Champions League'],
  [/^(uefa )?europa league/, 'Europa League'],
  [/^(uefa )?(europa )?conference league/, 'Conference League'],
  [/^(uefa )?youth league/, 'Youth League'],
  [/^(uefa )?(women'?s nations league|nations league f|liga de naciones f)/, 'Nations League femenina'],
  [/^(uefa )?(nations league|liga de naciones)/, 'Nations League'],
  [/^(clasificacion|clasificatorio\w*|fase de clasificacion).*mundial|^mundial.*clasifica/, 'Clasificación para el Mundial'],
  [/^(clasificacion|clasificatorio\w*|fase de clasificacion).*euro|^euro.*clasifica/, 'Clasificación para la Eurocopa'],
  [/^mundial sub-?17 f/, 'Mundial Sub-17 femenino'],
  [/^mundial sub-?17/, 'Mundial Sub-17'],
  [/^mundial sub-?20 f/, 'Mundial Sub-20 femenino'],
  [/^mundial sub-?20/, 'Mundial Sub-20'],
  [/^(mundial de futbol|copa mundial de la fifa|copa mundial fifa)/, 'Mundial'],
  [/^eurocopa f/, 'Eurocopa femenina'],
  [/^(eurocopa|europeo) sub-?21/, 'Eurocopa Sub-21'],
  [/^eurocopa/, 'Eurocopa'],
  [/^amistosos? internacional(es)? f/, 'Amistoso internacional femenino'],
  [/^amistosos? internacional/, 'Amistoso internacional'],
  [/^liga francesa \(?f/, 'Liga francesa femenina'],
  [/^liga francesa|^ligue 1/, 'Liga francesa'],
  [/^copa de alemania|^dfb.pokal/, 'Copa de Alemania'],
  [/^bundesliga/, 'Bundesliga'],
  [/^premier league/, 'Premier League'],
  [/^(efl )?championship/, 'Championship'],
  [/^(fa cup|copa de inglaterra)/, 'FA Cup'],
  [/^(carabao cup|efl cup|copa de la liga inglesa)/, 'Carabao Cup'],
  [/^serie a\b/, 'Serie A'],
  [/^(coppa italia|copa de italia)/, 'Copa de Italia'],
  [/^(liga portugal|liga portuguesa|primeira liga)/, 'Liga portuguesa'],
  [/^eredivisie/, 'Eredivisie'],
  [/^(liga saudi|saudi pro league)/, 'Liga Saudí'],
  [/^liga argentina/, 'Liga argentina'],
  [/^copa de brasil/, 'Copa de Brasil'],
  [/^(copa )?libertadores/, 'Copa Libertadores'],
  [/^(copa )?sudamericana/, 'Copa Sudamericana'],
];
const ROUND = /^(jornada|dieciseisavos|octavos|cuartos|semifinal|final|tercer|primera ronda|segunda ronda|tercera ronda|fase de|grupo|ida|vuelta)/;
const SEASON = /\(?\bT(\d{2}\/\d{2}|20\d{2})\b\)?/i;

const ms = (iso: string) => new Date(iso).getTime();
const plain = (text?: string) => String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const madridHour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', hour: '2-digit', hourCycle: 'h23' });

/** "T26/27" from July 2026 to June 2027; "T2026" in 2026. */
function isCurrentSeason(season: string, start: string): boolean {
  const date = new Date(start);
  if (season.length === 4) return Number(season) === date.getFullYear();
  const first = date.getFullYear() - (date.getMonth() < 6 ? 1 : 0);
  return season === `${String(first).slice(2)}/${String(first + 1).slice(2)}`;
}

interface Parsed { home: string; away: string; competition: string; round?: string; season?: string; live: boolean }

/** "Liga F T26/27 · Jornada 13: A - B", "Liga F (T26/27): A - B" and "DIRECTO Jornada 5: A - B T26/27 · Nations League". */
export function parseMatchTitle(title: string): Parsed | null {
  const live = /^\s*directo\b/i.test(title);
  const season = title.match(SEASON)?.[1];
  const segments = title.replace(/^\s*directo\b/i, '').replace(SEASON, '').split(/·|:/).map((part) => part.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const matchup = segments.find((segment) => segment.split(/ - | vs\.? /i).length === 2);
  const rest = segments.filter((segment) => segment !== matchup);
  const competition = rest.map((segment) => COMPETITIONS.find(([pattern]) => pattern.test(plain(segment)))).find(Boolean)?.[1];
  if (!matchup || !competition) return null;
  const [home, away] = matchup.split(/ - | vs\.? /i).map((team) => team.trim());
  return { home, away, competition, round: rest.find((segment) => ROUND.test(plain(segment))), season, live };
}

const GENERIC = /\b(fc|cf|cd|ud|rc|rcd|sd|ce|ca|ad|club|women|femenino)\b/g;
/** The guides write "Athletic" and "Athletic Bilbao", "Mallorca" and "RCD Mallorca". */
function sameTeam(a: string, b: string): boolean {
  const [x, y] = [a, b].map((name) => plain(name));
  if (x === y) return true;
  // "Barcelona B" is not "Barcelona": a reserve team only equals itself.
  if (/ b$| castilla$/.test(x) !== / b$| castilla$/.test(y)) return false;
  const [s, t] = [x, y].map((name) => name.replace(GENERIC, '').replace(/\s+/g, ' ').trim());
  return !!s && !!t && [[s, t], [t, s]].some(([long, short]) => long === short || long.startsWith(`${short} `) || long.endsWith(` ${short}`));
}
const sameMatch = (a: Parsed, b: Parsed) => a.competition === b.competition && sameTeam(a.home, b.home) && sameTeam(a.away, b.away);

/** First airings only, in order, with the channels that show the same match at the same time together. */
export function freeFootballMatches(airings: FootballAiring[]): FreeMatch[] {
  const parsed = airings
    .flatMap((airing) => {
      const match = parseMatchTitle(airing.title);
      const text = plain(`${airing.title} ${airing.description || ''}`);
      // GOL titles both leagues "Liga francesa"; only the description tells them apart.
      if (match?.competition === 'Liga francesa' && /femenin/.test(text)) match.competition = 'Liga francesa femenina';
      return match && !OTHER_SPORT.test(text) && !NOT_A_MATCH.test(plain(airing.title)) ? [{ airing, match }] : [];
    })
    .sort((a, b) => ms(a.airing.start) - ms(b.airing.start) || Number(b.airing.channel.scope === 'national') - Number(a.airing.channel.scope === 'national'));

  const matches: Array<{ match: Parsed; result: FreeMatch }> = [];
  for (const [index, { airing, match }] of parsed.entries()) {
    const length = ms(airing.end) - ms(airing.start);
    const hour = Number(madridHour.format(new Date(airing.start)));
    if (length < MIN_MATCH_MS || length > MAX_MATCH_MS || hour < FIRST_HOUR || hour > LAST_HOUR) continue;
    if (match.season && !isCurrentSeason(match.season, airing.start)) continue;
    // The cup's old matches are repeated without a season; this one's carry its sponsor.
    if (!match.season && match.competition === 'Copa del Rey' && !/mapfre/i.test(airing.title)) continue;
    // The club's channel shows its first teams' matches recorded, days later.
    if (airing.channel.id === 'real_madrid_tv' && !/^(Youth League|(Primera|Segunda) Federación)$/.test(match.competition)) continue;
    if (airing.channel.scope === 'pay' && /Federación$/.test(match.competition) && isMidweek(airing.start)) continue;
    if (parsed.slice(0, index).some((other) => sameMatch(other.match, match) && ms(airing.start) >= ms(other.airing.end))) continue;

    const known = matches.find((other) => sameMatch(other.match, match));
    if (!known) {
      const { home, away, competition, round, live } = match;
      matches.push({ match, result: { home, away, competition, round, start: airing.start, live, channels: [airing.channel] } });
      continue;
    }
    // Two guides place the same match at different times: a national channel's time wins.
    if (ms(airing.start) - ms(known.result.start) > SAME_KICKOFF_MS) {
      if (airing.channel.scope !== 'national' || known.result.channels.some((channel) => channel.scope === 'national')) continue;
      Object.assign(known.result, { start: airing.start, channels: [] });
    }
    known.result.live ||= match.live;
    known.result.round ??= match.round;
    if (!known.result.channels.some((channel) => channel.id === airing.channel.id)) known.result.channels.push(airing.channel);
  }
  for (const { result } of matches) result.channels.sort((a, b) => Number(b.scope === 'national') - Number(a.scope === 'national'));
  return matches.map(({ result }) => result).sort((a, b) => ms(a.start) - ms(b.start));
}
