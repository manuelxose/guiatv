import { Request, Response } from 'express';
import { successResponse } from '@/shared/types/ApiResponse';
import type { StreamingPlatformClient } from '@/infrastructure/external/StreamingPlatformClient';

const SLUG = /^[\w-]{1,80}$/;

/**
 * Live playback for GuíaTV's online streaming service, backed by the streaming
 * platform (D-027). Always 200: when the platform is unreachable the page keeps
 * its guide and simply shows no player (`available: false`).
 */
export class TvLiveController {
  constructor(private readonly streaming: StreamingPlatformClient) {}

  /** GET /v2/tv/live/channels — GuíaTV slugs that can be watched online now. */
  async channels(_req: Request, res: Response): Promise<void> {
    const channels = await this.streaming.liveChannels();
    res.setHeader('Cache-Control', 'public, max-age=60');
    res.json(successResponse({
      serviceAvailable: channels !== null,
      channels: (channels ?? [])
        .filter((row) => row.playbackStatus === 'available' || row.playbackStatus === 'degraded')
        .map((row) => ({ id: row.guiatvSlug, status: row.playbackStatus })),
    }));
  }

  /** GET /v2/tv/channels/:id/live — the player descriptor for one channel. */
  async channel(req: Request, res: Response): Promise<void> {
    const id = String(req.params.id ?? '');
    if (!SLUG.test(id)) {
      res.status(400).json({ success: false, error: { code: 'invalid_channel', message: 'Canal no válido.' } });
      return;
    }
    const playback = await this.streaming.livePlayback(id);
    // Stream URLs can be short-lived: let browsers reuse them briefly, never for long.
    res.setHeader('Cache-Control', 'public, max-age=30');
    const available = playback !== null && playback.options.length > 0 &&
      (playback.status === 'available' || playback.status === 'degraded');
    res.json(successResponse({
      id,
      available,
      status: playback?.status ?? 'unavailable',
      externalUrl: playback?.externalUrl ?? null,
      options: available ? playback!.options : [],
      attribution: playback?.attribution ?? null,
    }));
  }
}
