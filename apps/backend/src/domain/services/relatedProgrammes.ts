/**
 * C3: the "Programas parecidos" rail of a programme page. A candidate is another brand airing near the programme's slot
 * on the same kind of channel (the caller's window). It must have the same editorial category, or, when either side has
 * none, share a TMDB genre. More shared TMDB genres rank first, then the closest slot, then the main channels.
 */
export interface RelatedProgramme {
  brandKey: string;
  title: string;
  /** media_catalog.canonicalGenres of the brand's TMDB work; empty without one. */
  genres: string[];
  category?: string;
}

export interface RelatedCandidate extends RelatedProgramme {
  gapMs: number;
  sortOrder: number;
}

export const RELATED_MIN = 3;
export const RELATED_MAX = 8;

const norm = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function rankRelatedProgrammes<T extends RelatedCandidate>(own: RelatedProgramme, candidates: T[]): T[] {
  const ownTitle = norm(own.title);
  const ownGenres = new Set(own.genres);
  const shared = (c: RelatedCandidate) => c.genres.filter((g) => ownGenres.has(g)).length;
  // TMDB genres alone are too broad ("Comedia" joins a late show and a cartoon): the category gates, genres rank.
  const relevant = (c: RelatedCandidate) => (own.category && c.category ? c.category === own.category : shared(c) > 0);
  // The programme itself and its variants ("Telediario 2 Fin de Semana", "El hormiguero: especial") are not "parecidos".
  const sameProgramme = (c: RelatedCandidate) => c.brandKey === own.brandKey || `${norm(c.title)} `.startsWith(`${ownTitle} `);

  const seen = new Set<string>();
  const picked = candidates
    .filter((c) => !sameProgramme(c) && relevant(c))
    .sort((a, b) => shared(b) - shared(a) || a.gapMs - b.gapMs || a.sortOrder - b.sortOrder)
    .filter((c) => !seen.has(norm(c.title)) && !!seen.add(norm(c.title)))
    .slice(0, RELATED_MAX);
  return picked.length >= RELATED_MIN ? picked : [];
}
