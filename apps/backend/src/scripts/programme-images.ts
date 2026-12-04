/**
 * Roadmap A7: our own WebP copy (342 and 780 px wide) of the image of every brand with an upcoming airing, so programme
 * pages stop hotlinking third-party hosts. Choice: TMDB poster > TMDB backdrop > EPG image (200, an image, >= 300 px wide)
 * > the channel logo we already store. Files go to <storage>/programmes/<brandKey>-<w>.webp; the brand gets `image`.
 * Incremental: a brand is redone only when its candidate list changed. Idempotent and resumable.
 *   node dist/scripts/programme-images.js --dry-run [--sample=40]   (downloads a sample to measure; writes nothing)
 *   node dist/scripts/programme-images.js [--limit=10000] [--concurrency=8] [--per-host=2]
 */
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import { connectMongoDB, disconnectMongoDB } from '../config/mongodb';
import { ChannelModel } from '../infrastructure/database/models/Channel.model';
import { MediaCatalogModel } from '../infrastructure/database/models/MediaCatalogEntry.model';
import { TVProgramBrandModel, type ProgrammeImage, type ProgrammeImageVariant } from '../infrastructure/database/models/TVProgramBrand.model';
import { TVReadAiringModel } from '../infrastructure/database/models/TVReadAiring.model';
import { storageRoot } from '../presentation/middlewares/editorialMediaGate';
import { installReadOnlyGuard } from './readOnlyGuard';

export const WIDTHS = [342, 780] as const;
export const MIN_WIDTH = 300;
const WINDOW_DAYS = 14;
const MAX_BYTES = 15 * 1024 * 1024;
const TMDB_IMAGE = 'https://image.tmdb.org/t/p/w780';

export interface Candidate { url: string; source: 'tmdb' | 'epg'; rank: number }
interface AssetLike { url?: unknown; source?: unknown; kind?: unknown }
interface BrandAssets { primary?: AssetLike | null; poster?: AssetLike | null; backdrop?: AssetLike | null; candidates?: AssetLike[]; fallbackChain?: AssetLike[]; channelLogo?: AssetLike | null }
interface CatalogueImages { posterPath?: string | null; backdropPath?: string | null }

const isHttp = (url: unknown): url is string => typeof url === 'string' && /^https?:\/\//i.test(url);
/** A TMDB URL at any size is fetched at w780, enough for the large variant. */
const tmdbAt780 = (url: string) => url.replace(/^https?:\/\/image\.tmdb\.org\/t\/p\/[^/]+\//i, `${TMDB_IMAGE}/`);

/** Ordered, de-duplicated image candidates: TMDB poster, TMDB backdrop, then EPG images. Channel logos are not candidates. */
export function imageCandidates(assets: BrandAssets | undefined, catalogue: CatalogueImages | undefined): Candidate[] {
  const found: Candidate[] = [];
  const add = (url: unknown, kind: unknown) => {
    if (!isHttp(url)) return;
    const tmdb = /^https?:\/\/image\.tmdb\.org\//i.test(url);
    found.push({ url: tmdb ? tmdbAt780(url) : url, source: tmdb ? 'tmdb' : 'epg', rank: tmdb ? (kind === 'backdrop' ? 1 : 0) : 2 });
  };
  if (catalogue?.posterPath) add(`${TMDB_IMAGE}${catalogue.posterPath}`, 'poster');
  if (catalogue?.backdropPath) add(`${TMDB_IMAGE}${catalogue.backdropPath}`, 'backdrop');
  const assetList = [assets?.primary, assets?.poster, assets?.backdrop, ...(assets?.candidates ?? []), ...(assets?.fallbackChain ?? [])];
  for (const asset of assetList) {
    if (!asset || asset.source === 'channel_icon' || asset.kind === 'channelLogo') continue;
    add(asset.url, asset === assets?.backdrop ? 'backdrop' : asset.kind);
  }
  const seen = new Set<string>();
  return found
    .filter((c) => !seen.has(c.url) && Boolean(seen.add(c.url)))
    .sort((a, b) => a.rank - b.rank); // stable: keeps the order within a rank
}

export const candidatesKey = (candidates: Candidate[], channelLogo: string | undefined) =>
  createHash('sha1').update([...candidates.map((c) => c.url), channelLogo ?? ''].join('\n')).digest('hex').slice(0, 16);

/** A brand needs work when it has no image yet or its candidate list changed since the stored one was chosen. */
export const needsImage = (stored: Pick<ProgrammeImage, 'candidatesKey'> | undefined, key: string) => stored?.candidatesKey !== key;

/** The fallback image: the brand's own channel logo, else the logo of a channel it airs on; only logos we already store. */
export const storedLogo = (...logos: unknown[]): string | undefined =>
  logos.find((logo): logo is string => typeof logo === 'string' && logo.startsWith('/storage/'));

export const safeKey = (brandKey: string) => brandKey.toLowerCase().replace(/[^a-z0-9_-]+/g, '_').slice(0, 120);

/** Decodes the bytes and renders both widths (never upscaled). Refuses what is not an image or is narrower than MIN_WIDTH. */
export async function renderVariants(bytes: Buffer): Promise<Array<{ width: number; height: number; webp: Buffer }> | null> {
  const sharp = (await import('sharp')).default;
  const meta = await sharp(bytes).metadata().catch(() => null);
  if (!meta?.width || !meta.height || meta.width < MIN_WIDTH) return null;
  return Promise.all(WIDTHS.map(async (w) => {
    const { data, info } = await sharp(bytes).rotate().resize({ width: w, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer({ resolveWithObject: true });
    return { width: info.width, height: info.height, webp: data };
  }));
}

/** At most `perHost` downloads at once against one remote host. */
export function hostLimiter(perHost: number) {
  const active = new Map<string, number>();
  const waiting = new Map<string, Array<() => void>>();
  return async <T>(url: string, task: () => Promise<T>): Promise<T> => {
    const host = new URL(url).host;
    while ((active.get(host) ?? 0) >= perHost) {
      await new Promise<void>((resolve) => { const q = waiting.get(host) ?? []; q.push(resolve); waiting.set(host, q); });
    }
    active.set(host, (active.get(host) ?? 0) + 1);
    try {
      return await task();
    } finally {
      active.set(host, (active.get(host) ?? 1) - 1);
      waiting.get(host)?.shift()?.();
    }
  };
}

/** EPG URLs come from third-party feeds: never fetch the host itself or a private network from the server. */
// shortcut: checks the literal host only (not DNS or redirects); resolve and pin the address if feeds become untrusted input.
export const isPublicHost = (url: string) => {
  const host = new URL(url).hostname.toLowerCase();
  return !/^(localhost|0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[)|\.local$|\.internal$/.test(host);
};

async function download(url: string): Promise<Buffer | null> {
  if (!isPublicHost(url)) return null;
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(15_000),
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; GuiaTV/1.0)', Accept: 'image/avif,image/webp,image/*,*/*;q=0.8' },
    });
    if (!res.ok || !String(res.headers.get('content-type')).startsWith('image/')) return null;
    if (Number(res.headers.get('content-length')) > MAX_BYTES) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    return bytes.length && bytes.length <= MAX_BYTES ? bytes : null;
  } catch {
    return null;
  }
}

const ymd = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, '');
const arg = (name: string, fallback: number) => Number(process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1]) || fallback;
const mb = (bytes: number) => Math.round((bytes / 1024 / 1024) * 10) / 10;

export async function programmeImages(opts: { dryRun: boolean; sample: number; limit: number; concurrency: number; perHost: number }): Promise<void> {
  if (opts.dryRun) installReadOnlyGuard();
  await connectMongoDB();
  try {
    const now = new Date();
    const window = { date: { $gte: ymd(now), $lte: ymd(new Date(now.getTime() + WINDOW_DAYS * 864e5)) }, 'program.brandKey': { $ne: null } };
    const keys = await TVReadAiringModel.distinct('program.brandKey', window);
    // Channels each brand airs on, for the logo fallback: most brands carry no channel logo in their assets.
    const channelsOf = new Map<string, string[]>(
      (await TVReadAiringModel.aggregate([{ $match: window }, { $group: { _id: '$program.brandKey', ch: { $addToSet: '$channel.id' } } }]).allowDiskUse(true))
        .map((r: { _id: string; ch: string[] }) => [r._id, r.ch])
    );
    const channelLogo = new Map<string, unknown>(
      (await ChannelModel.find({ id: { $in: [...new Set([...channelsOf.values()].flat())] } }, { _id: 0, id: 1, logo: 1 }).lean()).map((c) => [c.id, c.logo])
    );
    const brands = await TVProgramBrandModel.find({ brandKey: { $in: keys } }, { _id: 0, brandKey: 1, tmdbId: 1, mediaId: 1, assets: 1, image: 1 }).lean();

    // The catalogue row of a brand: its mediaId, or its tmdbId when exactly one row carries it (as in A5).
    const byId = new Map<string, CatalogueImages>();
    const mediaIds = brands.map((b) => b.mediaId).filter((id): id is string => Boolean(id) && mongoose.isValidObjectId(id));
    for (const row of await MediaCatalogModel.find({ _id: { $in: mediaIds } }, { posterPath: 1, backdropPath: 1 }).lean()) byId.set(String(row._id), row as CatalogueImages);
    const byTmdb = new Map<number, CatalogueImages>();
    const tmdbIds = [...new Set(brands.filter((b) => b.tmdbId).map((b) => b.tmdbId as number))];
    for (const r of await MediaCatalogModel.aggregate([
      { $match: { tmdbId: { $in: tmdbIds } } },
      { $group: { _id: '$tmdbId', rows: { $push: { posterPath: '$posterPath', backdropPath: '$backdropPath' } } } },
      { $match: { 'rows.1': { $exists: false } } },
    ]).allowDiskUse(true)) byTmdb.set(r._id, r.rows[0]);

    const due = brands.map((b) => {
      const catalogue = (b.mediaId && byId.get(String(b.mediaId))) || (b.tmdbId ? byTmdb.get(b.tmdbId) : undefined);
      const candidates = imageCandidates(b.assets as BrandAssets, catalogue);
      const own = storedLogo((b.assets as BrandAssets | undefined)?.channelLogo?.url);
      const logo = own ?? storedLogo(...(channelsOf.get(b.brandKey) ?? []).map((id) => channelLogo.get(id)));
      // The key keeps the brand's own logo as before, so brands already stored are not redone; the channel's logo enters it
      // only for a brand with nothing else, which had no key before.
      return { brandKey: b.brandKey, candidates, channelLogo: logo, key: candidatesKey(candidates, own ?? (candidates.length ? undefined : logo)), stored: b.image };
    }).filter((b) => (b.candidates.length || b.channelLogo) && needsImage(b.stored, b.key));

    const bySource = due.reduce<Record<string, number>>((acc, b) => {
      const s = b.candidates[0] ? `${b.candidates[0].source}${b.candidates[0].rank === 1 ? '_backdrop' : ''}` : 'channel_logo_only';
      acc[s] = (acc[s] ?? 0) + 1;
      return acc;
    }, {});
    const withOwn = brands.filter((b) => (b.image as ProgrammeImage | undefined)?.url?.startsWith('/storage/')).length;
    console.log(JSON.stringify({ targetBrands: keys.length, brandsFound: brands.length, alreadyOwnImage: withOwn, due: due.length, firstCandidateSource: bySource }));

    const work = opts.dryRun ? due.slice(0, opts.sample) : due.slice(0, opts.limit);
    const limit = hostLimiter(opts.perHost);
    const root = storageRoot();
    const tally: Record<string, number> = { tmdb: 0, epg: 0, channel_logo: 0, none: 0 };
    let bytesWritten = 0;
    let next = 0;

    const processOne = async (b: (typeof due)[number]) => {
      for (const c of b.candidates) {
        const bytes = await limit(c.url, () => download(c.url));
        const variants = bytes && (await renderVariants(bytes).catch(() => null));
        if (!variants) continue;
        const name = safeKey(b.brandKey);
        // ?v= changes with the bytes, so a replaced image is not served stale from the CDN under the same path.
        const version = createHash('sha1').update(variants[variants.length - 1].webp).digest('hex').slice(0, 8);
        const stored: ProgrammeImageVariant[] = [];
        for (const v of variants) {
          const rel = `programmes/${name}-${WIDTHS[variants.indexOf(v)]}.webp`;
          if (!opts.dryRun) {
            await fs.mkdir(path.join(root, 'programmes'), { recursive: true });
            await fs.writeFile(path.join(root, rel), v.webp);
          }
          bytesWritten += v.webp.length;
          stored.push({ url: `/storage/${rel}?v=${version}`, width: v.width, height: v.height });
        }
        const large = stored[stored.length - 1];
        tally[c.source] += 1;
        return { ...large, source: c.source, originalUrl: c.url, variants: stored, candidatesKey: b.key, storedAt: new Date() } as ProgrammeImage;
      }
      if (b.channelLogo) {
        const sharp = (await import('sharp')).default;
        const meta = await sharp(path.join(root, b.channelLogo.replace(/^\/storage\//, '').split('?')[0])).metadata().catch(() => null);
        if (meta?.width && meta.height) {
          tally.channel_logo += 1;
          const logo = { url: b.channelLogo, width: meta.width, height: meta.height };
          return { ...logo, source: 'channel_logo', originalUrl: b.channelLogo, variants: [logo], candidatesKey: b.key, storedAt: new Date() } as ProgrammeImage;
        }
      }
      tally.none += 1;
      return null;
    };

    await Promise.all(Array.from({ length: Math.max(1, opts.concurrency) }, async () => {
      while (next < work.length) {
        const b = work[next++];
        const image = await processOne(b);
        if (image && !opts.dryRun) await TVProgramBrandModel.updateOne({ brandKey: b.brandKey }, { $set: { image } });
        if (next % 250 === 0) console.log(JSON.stringify({ progress: next, of: work.length, ...tally, mb: mb(bytesWritten) }));
      }
    }));

    const done = work.length;
    const perBrand = done ? bytesWritten / done : 0;
    console.log(JSON.stringify({
      mode: opts.dryRun ? 'dry-run' : 'write',
      processed: done,
      result: tally,
      ownImageRate: done ? Math.round(((tally.tmdb + tally.epg) / done) * 1000) / 10 : 0,
      mbWritten: opts.dryRun ? 0 : mb(bytesWritten),
      ...(opts.dryRun ? { avgKbPerBrand: Math.round(perBrand / 1024), estimatedMbForDue: mb(perBrand * due.length) } : {}),
    }));
  } finally {
    await disconnectMongoDB();
  }
}

if (require.main === module) {
  programmeImages({
    dryRun: process.argv.includes('--dry-run'),
    sample: arg('sample', 40),
    limit: arg('limit', 10_000),
    concurrency: arg('concurrency', 8),
    perHost: arg('per-host', 2),
  }).catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
