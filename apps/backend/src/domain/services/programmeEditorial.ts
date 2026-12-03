/**
 * Roadmap A6: the editorial record of a programme brand TMDB does not cover (news, sport, magazines). Computed fields
 * (slot, channels, where to watch) come from its airings; curated ones (presenters, format, summary) only from the
 * seed file, and only with a source.
 */
import platforms from '@/shared/data/channel-platforms.json';
import { computeTypicalSlot, type SlotAiring, type TypicalSlot } from './typicalSlot';

export interface WatchOnline { platform: string; url: string }
export interface EditorialChannel { id: string; name: string; airings: number }
export interface CuratedEditorial { presenters?: string[]; format?: string; summary?: string; source?: string }
export interface ProgrammeEditorial extends CuratedEditorial {
  typicalSlot?: TypicalSlot;
  channels: EditorialChannel[];
  watchOnline: WatchOnline[];
}

const PLATFORM_BY_CHANNEL = new Map<string, WatchOnline>(
  (platforms as Array<{ platform: string; url: string; channels: string[] }>).flatMap((p) => p.channels.map((c) => [c, { platform: p.platform, url: p.url }] as const))
);

/** The platform home of each channel the programme airs on; a channel with no known platform adds nothing. */
export function watchOnlineFor(channelIds: string[]): WatchOnline[] {
  const seen = new Map<string, WatchOnline>();
  for (const id of channelIds) {
    const p = PLATFORM_BY_CHANNEL.get(id);
    if (p && !seen.has(p.platform)) seen.set(p.platform, p);
  }
  return [...seen.values()];
}

/** Curated fields are kept only with a source; an empty seed entry contributes nothing. */
export function curatedWithSource(c: CuratedEditorial | undefined): CuratedEditorial {
  if (!c?.source?.trim()) return {};
  return {
    ...(c.presenters?.filter((p) => p.trim()).length ? { presenters: c.presenters.filter((p) => p.trim()) } : {}),
    ...(c.format?.trim() ? { format: c.format.trim() } : {}),
    ...(c.summary?.trim() ? { summary: c.summary.trim() } : {}),
    source: c.source.trim(),
  };
}

export function buildProgrammeEditorial(airings: Array<SlotAiring & { channelName?: string }>, curated?: CuratedEditorial): ProgrammeEditorial {
  const counts = new Map<string, EditorialChannel>();
  for (const a of airings) {
    const c = counts.get(a.channelId) ?? counts.set(a.channelId, { id: a.channelId, name: a.channelName || a.channelId, airings: 0 }).get(a.channelId)!;
    c.airings++;
  }
  const channels = [...counts.values()].sort((x, y) => y.airings - x.airings);
  const typicalSlot = computeTypicalSlot(airings);
  return {
    ...(typicalSlot ? { typicalSlot } : {}),
    channels,
    watchOnline: watchOnlineFor(channels.map((c) => c.id)),
    ...curatedWithSource(curated),
  };
}
