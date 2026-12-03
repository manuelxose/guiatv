import overrides from '../data/channel-market-overrides.json';

export type ChannelMarketScope =
  | 'national_tdt'
  | 'regional'
  | 'spanish_pay'
  | 'spanish_ott'
  | 'foreign'
  | 'local';

export const CHANNEL_MARKET_SCOPES: readonly ChannelMarketScope[] = [
  'national_tdt', 'regional', 'spanish_pay', 'spanish_ott', 'foreign', 'local',
];

export interface ChannelMarketInput {
  id?: string | null;
  name?: string | null;
  type?: string | null;
  sourceIds?: Array<string | null | undefined>;
}

const OVERRIDES = overrides as Record<string, ChannelMarketScope>;

// Explicit country markers like "FRANCE24 (FR)" or foreign news/public broadcasters seen in our feeds.
const FOREIGN = /\((fr|uk|de|it|pt|us|ar|mx)\)|france ?24|tv5 ?monde|euronews|\bcnn|deutsche welle|\bdw\b|al ?jazeera|\baljq\b|cgtn|telesur|cubavision|arirang|medi ?1|\bla7\b|\brai\b|\bnhk\b|\bbbc (news|world)\b|\brt\b|\bewtn\b/;
const REGIONAL = /\btv ?3\b|canal 33|\bc33\b|24h cat|\btvc\b|la[12] cat|\betb|telemadrid|canal ?sur|super 3|esport 3|\b8 tv\b|andalucia tv|a punt|\btvg\b|aragon tv|\bcmm\b|7 ?rm|\bib3\b|\btpa\b|24h can|television canaria|la8 ?cyl|cyl ?tv|8 ?madrid|navarra tv|\bnatv\b|extremadura|melilla ?tv|ceuta tv/;
const LOCAL = /\bxarxa\b|\bbtv\b|levante tv|informacion tv|onda cadiz|interalmeria|alacanti|pirineus|televigo|condavision|\bptv\b|bondiatv|\b8m\b|popularmu|estutele|laotra|solidaria/;
const SPANISH_OTT = /\brtve\b|\btve\b|\brne\b|\bclan\b|24 ?horas|mitele|mtmad|atres|\bpluto\b|\bdkiss\b|\bdmax\b|\benergy\b|\bten\b|\bneox\b|\bnova\b|\bmega\b|hola play|elpais|elconfidencial|energeek|squirrel|veo7|\be3\b|divinity|\brmtv\b|^laliga /;

const haystack = (c: ChannelMarketInput) =>
  [c.name, c.id, ...(c.sourceIds || [])]
    .filter(Boolean)
    .join(' ')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[_.]/g, ' ');

/** Market scope of a channel: decides whether its programmes can ever be indexable (roadmap A1). */
export function classifyChannelMarket(channel: ChannelMarketInput): ChannelMarketScope {
  const override = channel.id ? OVERRIDES[channel.id] : undefined;
  if (override) return override;
  const h = haystack(channel);
  if (FOREIGN.test(h)) return 'foreign';
  if (channel.type === 'TDT') return 'national_tdt';
  if (channel.type === 'Autonomico' || REGIONAL.test(h)) return 'regional';
  if (channel.type === 'Movistar' || channel.type === 'Cable') return 'spanish_pay';
  if (LOCAL.test(h)) return 'local';
  // Local-stream feeds name channels "<Name>.TV"; only known Spanish broadcaster brands are real OTT.
  const isStream = (channel.sourceIds || []).some((s) => /\.TV$/i.test(String(s))) || /\.tv$/i.test(channel.name || '');
  if (isStream) return SPANISH_OTT.test(h) ? 'spanish_ott' : 'local';
  // Non-stream OTT feeds with a Spanish (_es) id are the pay-TV thematic channels (Disney Channel, Historia, BBC Earth…).
  if ((channel.sourceIds || []).some((s) => /_es$/i.test(String(s)))) return 'spanish_pay';
  return SPANISH_OTT.test(h) ? 'spanish_ott' : 'local';
}
