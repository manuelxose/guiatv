import { Request, Response } from 'express';
import { successResponse } from '@/shared/types/ApiResponse';
import {
  normalizeTvReadView,
  TvReadQueryService,
} from '@/application/services/TvReadQueryService';
import { TvSurfaceService } from '@/application/services/TvSurfaceService';
import type { TonightService } from '@/application/services/TonightService';
import { NotFoundError } from '@/shared/errors';
import type { ChannelFeedAliasResolver } from '@/application/services/ChannelFeedAliases';

const HOUR_MS = 3_600_000;
const madridDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' });
/** YYYYMMDD of an instant in Madrid: the key the guide's broadcast days use. */
export const madridDateKey = (ms: number): string => madridDay.format(new Date(ms)).replace(/-/g, '');

/** Synopsis for the widget panel: trimmed and capped so a full grid stays light. */
const widgetText = (value: unknown, max = 320): string | null => {
  const text = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
};

export interface WidgetGridQuery {
  from: Date;
  hours: number;
  limit: number;
  page: number;
  channels?: string[];
  /** One or more channel groups (tdt, autonomico, movistar, cable, online…). */
  groups?: string[];
  category?: string;
}

/** Validates the public widget query; null means 400. */
export function parseWidgetGridQuery(raw: Record<string, unknown>): WidgetGridQuery | null {
  const text = (key: string) => (typeof raw[key] === 'string' && raw[key] !== '' ? String(raw[key]) : undefined);
  const int = (key: string, min: number, max: number, fallback: number) => {
    const value = text(key);
    if (value === undefined) return fallback;
    const n = Number(value);
    return Number.isInteger(n) && n >= min && n <= max ? n : NaN;
  };
  const from = text('from') ? new Date(text('from')!) : new Date();
  const hours = int('hours', 1, 24, 6);
  const limit = int('limit', 1, 100, 30);
  const page = int('page', 1, 1000, 1);
  const channels = text('channels')?.split(',').map((id) => id.trim()).filter(Boolean);
  const token = /^[\w-]{1,60}$/;
  if (Number.isNaN(from.getTime()) || [hours, limit, page].some(Number.isNaN)) return null;
  if (channels && (channels.length > 100 || !channels.every((id) => token.test(id)))) return null;
  const groups = text('group')?.split(',').map((g) => g.trim()).filter(Boolean);
  if (groups && (groups.length > 10 || !groups.every((g) => token.test(g)))) return null;
  if (text('category') !== undefined && !token.test(text('category')!)) return null;
  return { from, hours, limit, page, channels: channels?.length ? channels : undefined, groups: groups?.length ? groups : undefined, category: text('category') };
}

export class TvController {
  constructor(
    private readonly tvReadQueryService: TvReadQueryService,
    private readonly tvSurfaceService: TvSurfaceService,
    /** M10-C: lists never show a verified second feed of a channel (it repeats that channel and its page is a 301). */
    private readonly channelFeedAliases?: Pick<ChannelFeedAliasResolver, 'current'>,
    private readonly tonightService?: Pick<TonightService, 'tonight' | 'tonightChannel' | 'films' | 'freeFootball'>
  ) {}

  /** Never waits nor fails a request: without the alias list every channel is listed, as before M10-C. */
  private isAlias(): (channelId: string | undefined) => boolean {
    let aliases: Map<string, unknown>;
    try {
      aliases = this.channelFeedAliases?.current('today') ?? new Map();
    } catch {
      aliases = new Map();
    }
    return (channelId) => Boolean(channelId && aliases.has(channelId));
  }

  async read(req: Request, res: Response): Promise<void> {
    const result = await this.tvReadQueryService.query({
      view: normalizeTvReadView(req.query.view),
      date: req.query.date ? String(req.query.date) : undefined,
      group: req.query.group ? String(req.query.group) : undefined,
      category: req.query.category ? String(req.query.category) : undefined,
      sport: req.query.sport ? String(req.query.sport) : undefined,
      channelId: req.query.channelId ? String(req.query.channelId) : undefined,
      q: req.query.q ? String(req.query.q) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : undefined,
      cursor: req.query.cursor ? String(req.query.cursor) : undefined,
      includeChannels: String(req.query.includeChannels || 'true') !== 'false',
    });
    // An explicit channel filter is a request for that channel's own rows: kept.
    const alias = req.query.channelId ? () => false : this.isAlias();
    const shown = {
      ...result,
      items: result.items.filter((item) => !alias(item.channel?.id)),
      channels: (result.channels || []).filter((entry) => !alias(entry.channel?.id)),
    };

    res.status(200).json(successResponse(shown, result.meta));
  }

  async readChannels(req: Request, res: Response): Promise<void> {
    const date = req.query.date ? String(req.query.date) : 'today';
    const group = req.query.group ? String(req.query.group) : undefined;
    const limit = req.query.limit ? Number(req.query.limit) : undefined;
    const result = await this.tvReadQueryService.getChannels(date, group, limit);
    const alias = this.isAlias();
    const shown = { ...result, channels: result.channels.filter((entry) => !alias(entry.channel?.id)) };
    res.status(200).json(successResponse(shown, result.meta));
  }

  async readSchedule(req: Request, res: Response): Promise<void> {
    const result = await this.tvReadQueryService.getSchedule({
      date: req.query.date ? String(req.query.date) : 'today',
      group: req.query.group ? String(req.query.group) : undefined,
      category: req.query.category ? String(req.query.category) : undefined,
      channelId: req.query.channelId ? String(req.query.channelId) : undefined,
      q: req.query.q ? String(req.query.q) : undefined,
      itemsPerChannel: req.query.itemsPerChannel
        ? Number(req.query.itemsPerChannel)
        : undefined,
      fields: req.query.fields === 'grid' ? 'grid' : undefined,
      country: req.query.country ? String(req.query.country) : undefined,
    });
    const alias = req.query.channelId ? () => false : this.isAlias();
    const shown = { ...result, channels: result.channels.filter((entry) => !alias(entry.channel?.id)) };
    res.status(200).json(successResponse(shown, result.meta));
  }

  /**
   * Embeddable grid (<epg-grid>, Widget Grid contract v1): one time window across channels.
   * Reads the same broadcast-day schedules as the guide; a window can straddle two of them.
   */
  async widgetGrid(req: Request, res: Response): Promise<void> {
    const query = parseWidgetGridQuery(req.query as Record<string, unknown>);
    if (!query) {
      res.status(400).json({ error: { code: 'validation_failed', message: 'Parámetros del widget no válidos.' } });
      return;
    }
    const start = new Date(Math.floor(query.from.getTime() / HOUR_MS) * HOUR_MS);
    const end = new Date(start.getTime() + query.hours * HOUR_MS);
    // The day before too: a broadcast day starts late at night of the previous calendar day.
    const dates = [...new Set([start.getTime() - 24 * HOUR_MS, start.getTime(), end.getTime()].map(madridDateKey))];
    const schedules = await Promise.all(
      dates.map((date) =>
        // One group is filtered by the service (cached per group); several are filtered here.
        this.tvReadQueryService.getSchedule({ date, group: query.groups?.length === 1 ? query.groups[0] : undefined, category: query.category, itemsPerChannel: 200 })
      )
    );

    const alias = this.isAlias();
    const rows = new Map<string, { channel: any; items: Map<string, any> }>();
    for (const schedule of schedules) {
      for (const entry of schedule.channels as any[]) {
        const id = entry.channel?.id;
        if (!id || alias(id) || (query.channels && !query.channels.includes(id))) continue;
        if (query.groups && query.groups.length > 1 && !query.groups.includes(entry.channel.group)) continue;
        const row = rows.get(id) ?? { channel: entry.channel, items: new Map() };
        for (const item of entry.items || []) {
          const s = Date.parse(item.airing?.start);
          const e = Date.parse(item.airing?.end);
          if (s < end.getTime() && e > start.getTime()) row.items.set(item.id, item);
        }
        rows.set(id, row);
      }
    }
    let channels = [...rows.values()].filter((row) => row.items.size > 0);
    if (query.channels) channels.sort((a, b) => query.channels!.indexOf(a.channel.id) - query.channels!.indexOf(b.channel.id));
    const total = channels.length;
    channels = channels.slice((query.page - 1) * query.limit, query.page * query.limit);

    res.setHeader('Cache-Control', 'public, max-age=60');
    res.status(200).json({
      version: 1,
      window: { start: start.toISOString(), end: end.toISOString() },
      channels: channels.map(({ channel, items }) => ({
        id: channel.id,
        name: channel.name,
        logo: channel.icon || null,
        country: null,
        // Same canonical as the frontend's channelCanonicalPath (/canales/<normalizedName>).
        url: `/canales/${encodeURIComponent(String(channel.normalizedName || channel.id).replace(/_/g, '-'))}`,
        programmes: [...items.values()]
          .sort((a, b) => Date.parse(a.airing.start) - Date.parse(b.airing.start))
          .map((item) => ({
            title: item.program?.title ?? '',
            start: item.airing.start,
            end: item.airing.end,
            genre: item.program?.genre || item.program?.editorialCategory || null,
            url: item.program?.workPath || item.program?.programmePath || item.detailPath || null,
            // For the widget's own detail panel; full items (no 'grid' projection) carry them at no extra read cost.
            description: widgetText(item.program?.description),
            image: (item.assets?.backdrop || item.assets?.poster || item.assets?.primary)?.url || null,
          })),
      })),
      page: { page: query.page, limit: query.limit, hasMore: query.page * query.limit < total },
      attribution: null,
    });
  }

  async readChannelDetail(req: Request, res: Response): Promise<void> {
    const result = await this.tvReadQueryService.getChannelDetail(
      String(req.params.channelId),
      req.query.date ? String(req.query.date) : 'today',
      normalizeTvReadView(req.query.view)
    );
    res.status(200).json(successResponse(result, result.meta));
  }

  async readItem(req: Request, res: Response): Promise<void> {
    const result = await this.tvReadQueryService.getItem(String(req.params.airingId));
    res.status(200).json(successResponse(result, result.meta));
  }

  async guideSurface(req: Request, res: Response): Promise<void> {
    const result = await this.tvSurfaceService.getGuideSurface({
      date: req.query.date ? String(req.query.date) : undefined,
      group: req.query.group ? String(req.query.group) : undefined,
      category: req.query.category ? String(req.query.category) : undefined,
      sport: req.query.sport ? String(req.query.sport) : undefined,
    });

    res.status(200).json(successResponse(result, result.meta));
  }

  /** F1: the evening of the national and regional channels. */
  async tonight(_req: Request, res: Response): Promise<void> {
    res.status(200).json(successResponse(await this.tonightService!.tonight()));
  }

  /** F1: the evening of one national channel; 404 for any other channel or without airings. */
  async tonightChannel(req: Request, res: Response): Promise<void> {
    const page = await this.tonightService!.tonightChannel(String(req.params.slug));
    if (!page) throw new NotFoundError('Tonight page', String(req.params.slug));
    res.status(200).json(successResponse(page));
  }

  /** F4: football on free-to-air channels, today and the next two days. */
  async freeFootball(_req: Request, res: Response): Promise<void> {
    res.status(200).json(successResponse(await this.tonightService!.freeFootball()));
  }

  /** F1: the films of `?date=yyyy-mm-dd`, or of tonight; 404 when that page does not exist. */
  async films(req: Request, res: Response): Promise<void> {
    const films = await this.tonightService!.films(req.query.date ? String(req.query.date) : undefined);
    if (!films) throw new NotFoundError('Films page', String(req.query.date || 'tonight'));
    res.status(200).json(successResponse(films));
  }

  async channelSurface(req: Request, res: Response): Promise<void> {
    const result = await this.tvSurfaceService.getChannelSurface(
      String(req.params.channelId),
      req.query.date ? String(req.query.date) : undefined
    );

    res.status(200).json(successResponse(result, result.meta));
  }
}
