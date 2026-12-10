/**
 * Broadcast reconciliation engine.
 *
 * Relates `FootballMatch` <-> EPG `TvReadAiring` <-> channel so the product can
 * answer "¿dónde puedo verlo?" with real data. Matching never relies on exact
 * titles: the teams must agree, at the match's time and in its competition. Manual overrides are
 * persisted and survive syncs.
 */

import { TVReadAiringModel } from '../../../infrastructure/database/models/TVReadAiring.model';
import { FootballBroadcastMappingModel } from '../../../infrastructure/sports/models/FootballBroadcastMapping.model';
import { ICacheRepository } from '../../../domain/repositories/ICacheRepository';
import { StaleWhileRevalidateCache } from '../../../infrastructure/cache/StaleWhileRevalidateCache';
import {
  BroadcastConfidence,
  FootballMatch,
} from '../../../domain/sports/football/types';
import { sidesInCommon } from '../../../application/sports/services/FootballMatchMerge';
import {
  NormalizedAiringInput,
  canonicalChannelPath,
  isFootballAiring,
  resolveCompetition,
  splitMatchup,
  toNormalizedAiringInput,
} from '../../../application/sports/services/FootballNormalizer';
import { channelPagePath } from '../../../shared/utils/tvMetadata';

const KICKOFF_PROXIMITY_MS = 30 * 60 * 1000; // ±30 minutes

interface Candidate {
  input: NormalizedAiringInput;
  confidence: BroadcastConfidence;
}

export class BroadcastReconciliationService {
  private readonly airingCache: StaleWhileRevalidateCache;

  constructor(cacheRepository?: ICacheRepository) {
    this.airingCache = new StaleWhileRevalidateCache(cacheRepository);
  }

  /** Attach broadcasts to matches by reconciling with the EPG read model. */
  async reconcile(matches: FootballMatch[]): Promise<FootballMatch[]> {
    if (!matches.length) {
      return matches;
    }

    const airings = await this.loadSportsAirings();
    const overrides = await this.loadOverrides(matches.map((match) => match.id));
    const airingsByHour = this.indexAiringsByHour(airings);

    return matches.map((match) => {
      const existing = match.broadcasts.filter((broadcast) => broadcast.provenance === 'airing');

      // 1. Admin overrides always win (they survive syncs).
      const matchOverrides = (overrides.get(match.id) || []).map((override) => ({
        channelId: override.channelId,
        channelName: override.channelName,
        availability: override.availability,
        provenance: 'override' as const,
        confidence: 'high' as const,
        channelPath: override.channelId ? channelPagePath(override.channelId) : undefined,
      }));

      if (matchOverrides.length) {
        return { ...match, broadcasts: matchOverrides };
      }

      // 2. If a provider already links an airing, keep it.
      if (existing.length) {
        return match;
      }

      // 3. Reconcile against EPG airings.
      const candidates = this.matchCandidates(match, this.nearbyAirings(match, airingsByHour));
      if (candidates.length) {
        return {
          ...match,
          broadcasts: candidates.map(({ input, confidence }) => ({
            channelId: input.channelId,
            channelName: input.channelName,
            availability: 'tv' as const,
            provenance: 'reconciliation' as const,
            confidence,
            channelPath: input.channelId ? canonicalChannelPath(input) : undefined,
          })),
        };
      }

      return match;
    });
  }

  async upsertOverride(
    matchId: string,
    matchSlug: string,
    channelId: string,
    channelName: string
  ): Promise<void> {
    await FootballBroadcastMappingModel.updateOne(
      { matchId, channelId },
      {
        $set: {
          matchSlug,
          channelName,
          availability: 'tv',
          provenance: 'override',
          confidence: 'high',
        },
      },
      { upsert: true }
    ).exec();
  }

  async clearOverride(matchId: string, channelId: string): Promise<void> {
    await FootballBroadcastMappingModel.deleteOne({ matchId, channelId }).exec();
  }

  private async loadSportsAirings(): Promise<any[]> {
    const windowKey = new Date().toISOString().slice(0, 10);
    return this.airingCache.getOrLoad(
      `v2:football:reconciliation:airings:es:${windowKey}`,
      { freshSeconds: 5 * 60, staleSeconds: 30 * 60 },
      () => this.querySportsAirings()
    );
  }

  private async querySportsAirings(): Promise<any[]> {
    const now = new Date();
    const from = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);
    const to = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const dateKeys = this.windowDateKeys(from, to);
    const docs = await TVReadAiringModel.find({
      date: { $in: dateKeys },
      'channel.market.scope': { $in: ['national_tdt', 'regional', 'spanish_pay'] },
      $or: [
        { 'program.sportFacet': 'Fútbol' },
        { 'program.editorialCategory': 'Deportes' },
      ],
      'airing.start': { $gte: from.toISOString(), $lte: to.toISOString() },
    })
      .select({ channel: 1, program: 1, airing: 1, availability: 1, sourceProvenance: 1 })
      .lean()
      .exec();
    return (docs as any[]).filter((doc) => isFootballAiring(toNormalizedAiringInput(doc)));
  }

  private windowDateKeys(start: Date, end: Date): string[] {
    const keys: string[] = [];
    const cursor = new Date(start);
    cursor.setHours(0, 0, 0, 0);
    while (cursor.getTime() <= end.getTime()) {
      const y = cursor.getFullYear();
      const m = String(cursor.getMonth() + 1).padStart(2, '0');
      const d = String(cursor.getDate()).padStart(2, '0');
      keys.push(`${y}${m}${d}`);
      cursor.setDate(cursor.getDate() + 1);
      if (keys.length > 12) break;
    }
    return keys;
  }

  private async loadOverrides(matchIds: string[]): Promise<Map<string, any[]>> {
    const docs = await FootballBroadcastMappingModel.find({
      matchId: { $in: matchIds },
      provenance: 'override',
    })
      .lean()
      .exec();
    const map = new Map<string, any[]>();
    for (const doc of docs) {
      const list = map.get(doc.matchId) || [];
      list.push(doc);
      map.set(doc.matchId, list);
    }
    return map;
  }

  /**
   * The channels that announce this match at its time. The competition and the time alone never make a match: they gave
   * Teledeporte every Champions League match of the evening (2026-12-08). One agreeing team is enough when no channel has both.
   */
  private matchCandidates(match: FootballMatch, airings: any[]): Candidate[] {
    const kickoff = new Date(match.kickoffAt).getTime();
    const found = new Map<string, Candidate & { sides: number }>();
    for (const airing of airings) {
      const input = toNormalizedAiringInput(airing);
      const split = splitMatchup(input.title);
      if (!split || Math.abs(new Date(input.start).getTime() - kickoff) > KICKOFF_PROXIMITY_MS) continue;
      const competition = resolveCompetition(input);
      if (competition.type !== 'other' && competition.slug !== match.competition.slug) continue;
      const sides = sidesInCommon(match, split.homeTeam, split.awayTeam);
      if (sides > (found.get(input.channelId)?.sides ?? 0)) found.set(input.channelId, { input, sides, confidence: sides === 2 ? 'high' : 'medium' });
    }
    const best = Math.max(0, ...[...found.values()].map(({ sides }) => sides));
    return [...found.values()].filter(({ sides }) => sides === best);
  }

  private indexAiringsByHour(airings: any[]): Map<number, any[]> {
    const index = new Map<number, any[]>();
    for (const airing of airings) {
      const start = new Date(toNormalizedAiringInput(airing).start).getTime();
      if (!Number.isFinite(start)) continue;
      const bucket = Math.floor(start / (60 * 60 * 1000));
      const entries = index.get(bucket) || [];
      entries.push(airing);
      index.set(bucket, entries);
    }
    return index;
  }

  private nearbyAirings(match: FootballMatch, index: Map<number, any[]>): any[] {
    const kickoff = new Date(match.kickoffAt).getTime();
    if (!Number.isFinite(kickoff)) return [];
    const bucket = Math.floor(kickoff / (60 * 60 * 1000));
    return [bucket - 1, bucket, bucket + 1].flatMap((key) => index.get(key) || []);
  }
}
