/**
 * Roadmap C2: the programme page's poster from our own copy of the brand image (A7), with its dimensions. A channel
 * logo is not a picture of the programme, so it yields nothing; the hero then keeps its previous image.
 */
export interface OwnPoster { url: string; width: number; height: number }

type StoredImage = { url?: string; width?: number; height?: number; source?: string; variants?: Array<{ url?: string; width?: number; height?: number }> };

const valid = (v: { url?: string; width?: number; height?: number } | undefined): v is OwnPoster =>
  !!v?.url?.startsWith('/storage/') && Number(v.width) > 0 && Number(v.height) > 0;

/** The smallest stored variant at least 300 px wide (the hero shows it at ≤ 320 px), else the large one. */
export function ownPoster(image: StoredImage | null | undefined): OwnPoster | undefined {
  if (!image || image.source === 'channel_logo') return undefined;
  const pick = [...(image.variants ?? [])].filter(valid).sort((a, b) => a.width - b.width).find((v) => v.width >= 300)
    ?? (valid(image) ? image : undefined);
  return pick ? { url: pick.url, width: pick.width, height: pick.height } : undefined;
}
