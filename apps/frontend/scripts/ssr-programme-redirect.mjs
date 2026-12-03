// B2: one 301 for a `/programas/:slug` page that moved, decided after the render so a live page costs no extra call.
// - 200 whose canonical is its work page (`/peliculas|/series`, verified indexable by the API): the same title under
//   two templates; the programme URL now redirects instead of only declaring the canonical.
// - 404 whose slug A2 merged into a canonical brand: the API (`lookup`) names the brand's page, or its work page.
const PROGRAMME = /^\/programas\/([a-z0-9]+(?:-[a-z0-9]+)*)$/;
const WORK = /^\/(?:peliculas|series)\/[a-z0-9]+(?:-[a-z0-9]+)*$/;

function canonicalPath(html) {
  const href = /<link[^>]+rel="canonical"[^>]*href="([^"]+)"/i.exec(html)?.[1] ?? /<link[^>]+href="([^"]+)"[^>]*rel="canonical"/i.exec(html)?.[1];
  if (!href) return null;
  try {
    return new URL(href, 'https://x.invalid').pathname;
  } catch {
    return null;
  }
}

/** The path to 301 to, or null to serve the render as it is. `lookup(slug)` resolves to a path or null. */
export async function programmeRedirectTarget({ path, statusCode, html, lookup }) {
  const slug = PROGRAMME.exec(path)?.[1];
  if (!slug) return null;
  if (statusCode === 200) {
    const canonical = canonicalPath(html);
    if (canonical && WORK.test(canonical)) return canonical;
    // An airing still titled as its episode ("Rosalinda T1 E3") renders a noindex page under the merged slug.
    if (!/<meta[^>]+name="robots"[^>]+content="noindex/i.test(html)) return null;
  } else if (statusCode !== 404) return null;
  const target = await lookup(slug).catch(() => null);
  // Same-site content paths only, never the page itself.
  return typeof target === 'string' && (WORK.test(target) || PROGRAMME.test(target)) && target !== path ? target : null;
}

export function createProgrammeRedirectLookup(backendOrigin) {
  return async (slug) => {
    const r = await fetch(`${backendOrigin}/v2/catalog/programme-redirect/${encodeURIComponent(slug)}`, { signal: AbortSignal.timeout(5000) });
    if (!r.ok) return null;
    return (await r.json())?.data?.redirect ?? null;
  };
}
