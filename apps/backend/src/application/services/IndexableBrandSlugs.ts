/**
 * B1: the `/programas/:slug` slugs of brands stored as indexable (A8, scripts/brand-indexability.ts). The sitemap, the
 * channel schedule links (ProgrammeEligibility) and the airing page link (CatalogService.standaloneProgrammePath) list
 * only these. `null` while no brand carries the flag yet (A8 never ran): callers then keep their own rule.
 */
import { slugifyTitle } from '@/domain/services/detailPath';
import { TVProgramBrandModel } from '@/infrastructure/database/models/TVProgramBrand.model';

export type IndexableSlugs = () => Promise<ReadonlySet<string> | null>;

const TTL_MS = 10 * 60_000;
let cached: { slugs: ReadonlySet<string> | null; until: number } | undefined;
let inflight: Promise<ReadonlySet<string> | null> | undefined;

export async function loadIndexableSlugs(): Promise<ReadonlySet<string> | null> {
  const rows = await TVProgramBrandModel.find({ indexable: true }, { _id: 0, title: 1 }).lean();
  if (!rows.length && !(await TVProgramBrandModel.exists({ indexable: { $exists: true } }))) return null;
  return new Set(rows.map((r) => slugifyTitle(r.title)).filter((slug) => slug !== 'sin-titulo'));
}

/** Shared, cached for 10 minutes; one load at a time. A failed load rejects (callers must not read it as "none"). */
export const indexableBrandSlugs: IndexableSlugs = async () => {
  if (cached && cached.until > Date.now()) return cached.slugs;
  inflight ??= loadIndexableSlugs()
    .then((slugs) => {
      cached = { slugs, until: Date.now() + TTL_MS };
      return slugs;
    })
    .finally(() => {
      inflight = undefined;
    });
  return inflight;
};
