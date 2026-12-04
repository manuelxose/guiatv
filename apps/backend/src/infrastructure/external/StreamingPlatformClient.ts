/**
 * Client of the streaming platform (D-027): a separate service on this host,
 * reached server to server on loopback with GuíaTV's service key.
 *
 * Availability contract: the guide must never break because the player's
 * backend is down. Every call is bounded (timeout), short-circuited after
 * repeated failures (circuit breaker), and cached in GuíaTV's own cache; a
 * failure becomes `null`, which the caller renders as "no player".
 */
import type { ICacheRepository } from '@/domain/repositories/ICacheRepository';

export interface StreamingConfig {
  /** e.g. http://127.0.0.1:4020/api/v1 — unset disables live playback. */
  baseUrl?: string;
  apiKey?: string;
  timeoutMs?: number;
}

/** What the player needs; mirrors the platform's playback descriptor, trimmed. */
export interface LivePlayback {
  status: 'available' | 'degraded' | 'external' | 'unavailable' | string;
  engine: string;
  externalUrl: string | null;
  options: Array<{ type: string; engine: string; url: string; label: string; geoRestricted: boolean; externalUrl: string | null }>;
  attribution: string | null;
}

export interface LiveChannelRef {
  guiatvSlug: string;
  slug: string;
  playbackStatus: string;
}

const IDENTITY_TTL_S = 600;
const PLAYBACK_TTL_S = 45;
const FAILURES_TO_OPEN = 5;
const OPEN_MS = 30_000;
/** The admin summary aggregates the whole catalogue (~5 s); it must not trip the player's breaker. */
const ADMIN_TIMEOUT_MS = 20_000;

export class StreamingPlatformClient {
  private failures = 0;
  private openUntil = 0;

  constructor(
    private readonly config: StreamingConfig,
    private readonly cache: ICacheRepository | null,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  get enabled(): boolean {
    return Boolean(this.config.baseUrl);
  }

  /** GuíaTV slug → platform channel, for every published channel linked to GuíaTV. */
  async liveChannels(): Promise<LiveChannelRef[] | null> {
    return this.cached('streaming:live-channels', IDENTITY_TTL_S, async () => {
      const [identity, catalogue] = await Promise.all([
        this.allPages<{ slug: string; guiatvSlug: string | null }>('/integration/guiatv/identity-map', 500),
        this.allPages<{ slug: string; playbackStatus: string }>('/integration/guiatv/channels', 200),
      ]);
      if (!identity || !catalogue) return null;
      const status = new Map(catalogue.map((row) => [row.slug, row.playbackStatus]));
      return identity
        .filter((row): row is { slug: string; guiatvSlug: string } => typeof row.guiatvSlug === 'string')
        .map((row) => ({ guiatvSlug: row.guiatvSlug, slug: row.slug, playbackStatus: status.get(row.slug) ?? 'unavailable' }));
    });
  }

  /** Playback descriptor for one GuíaTV channel; `null` when unlinked or unreachable. */
  async livePlayback(guiatvSlug: string): Promise<LivePlayback | null> {
    const channels = await this.liveChannels();
    const ref = channels?.find((row) => row.guiatvSlug === guiatvSlug);
    if (!ref) return null;
    return this.cached(`streaming:playback:${ref.slug}`, PLAYBACK_TTL_S, async () => {
      const body = await this.get<{ data?: { playback?: Record<string, unknown> }; attribution?: unknown }>(
        `/channels/${encodeURIComponent(ref.slug)}/playback`,
      );
      const playback = body?.data?.playback;
      if (!playback) return null;
      const options = Array.isArray(playback['options']) ? (playback['options'] as Array<Record<string, unknown>>) : [];
      return {
        status: String(playback['status'] ?? 'unavailable'),
        engine: String(playback['engine'] ?? 'none'),
        externalUrl: typeof playback['externalUrl'] === 'string' ? playback['externalUrl'] : null,
        options: options
          .filter((option) => typeof option['url'] === 'string')
          .map((option) => ({
            type: String(option['type']),
            engine: String(option['engine']),
            url: String(option['url']),
            label: String(option['label'] ?? ''),
            geoRestricted: option['geoRestricted'] === true,
            externalUrl: typeof option['externalUrl'] === 'string' ? option['externalUrl'] : null,
          })),
        attribution: typeof body?.attribution === 'string' ? body.attribution : null,
      };
    });
  }

  /** Read-only operations summary for GuíaTV's admin (platform D-028); never cached, `null` when unreachable. */
  async adminOverview(): Promise<unknown | null> {
    if (!this.enabled) return null;
    const body = await this.get<{ data?: unknown }>('/integration/guiatv/admin-overview', { timeoutMs: ADMIN_TIMEOUT_MS, breaker: false });
    return body?.data ?? null;
  }

  private async cached<T>(key: string, ttl: number, load: () => Promise<T | null>): Promise<T | null> {
    if (!this.enabled) return null;
    const hit = await this.cache?.get<T>(key).catch(() => null);
    if (hit) return hit;
    const value = await load();
    // Failures are not cached: the breaker already spares the platform.
    if (value !== null) await this.cache?.set(key, value, ttl).catch(() => undefined);
    return value;
  }

  private async allPages<T>(path: string, pageSize: number): Promise<T[] | null> {
    const rows: T[] = [];
    for (let page = 1; page <= 100; page += 1) {
      const body = await this.get<{ data?: T[]; total?: number; pagination?: { total?: number } }>(
        `${path}?page=${page}&pageSize=${pageSize}`,
      );
      if (!body || !Array.isArray(body.data)) return null;
      rows.push(...body.data);
      const total = body.pagination?.total ?? body.total ?? 0;
      if (body.data.length < pageSize || rows.length >= total) break;
    }
    return rows;
  }

  private async get<T>(path: string, options: { timeoutMs?: number; breaker?: boolean } = {}): Promise<T | null> {
    const breaker = options.breaker !== false;
    if (breaker && this.now() < this.openUntil) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? this.config.timeoutMs ?? 2500);
    try {
      const response = await this.fetchImpl(`${this.config.baseUrl!.replace(/\/$/, '')}${path}`, {
        signal: controller.signal,
        headers: { accept: 'application/json', ...(this.config.apiKey ? { authorization: `Bearer ${this.config.apiKey}` } : {}) },
      });
      // A 404 is an answer (unknown channel), not an outage.
      if (response.status === 404) { if (breaker) this.failures = 0; return null; }
      if (!response.ok) throw new Error(`streaming ${response.status}`);
      if (breaker) this.failures = 0;
      return (await response.json()) as T;
    } catch {
      if (!breaker) return null;
      this.failures += 1;
      if (this.failures >= FAILURES_TO_OPEN) this.openUntil = this.now() + OPEN_MS;
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}
