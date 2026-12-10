import { FilmDTO } from '../../api/models';
import { madridMinutesSinceMidnight } from '../../utils/madrid-time';

export type FilmBandId = 'noche' | 'madrugada' | 'manana' | 'tarde';
export interface FilmBand {
  id: FilmBandId;
  label: string;
  /** Each film once per band, with only the airings that fall in it. */
  films: FilmDTO[];
}

/** Prime time first: the order people look for a film, not the clock's. */
const BANDS: ReadonlyArray<{ id: FilmBandId; label: string }> = [
  { id: 'noche', label: 'Esta noche (20:30–00:30)' },
  { id: 'madrugada', label: 'Madrugada (00:30–07:00)' },
  { id: 'manana', label: 'Mañana (07:00–14:00)' },
  { id: 'tarde', label: 'Tarde (14:00–20:30)' },
];

const madridDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' });
/** yyyy-mm-dd of an instant in Madrid. */
export const madridDate = (instant: number | string): string => madridDay.format(new Date(instant));

function bandOf(start: string, today: string): FilmBandId | null {
  const day = madridDate(start);
  const minute = madridMinutesSinceMidnight(new Date(start));
  if (day === today) {
    if (minute >= 20 * 60 + 30) return 'noche';
    if (minute >= 14 * 60) return 'tarde';
    if (minute >= 7 * 60) return 'manana';
    return 'madrugada';
  }
  // Tonight's prime time and late night end in tomorrow's small hours.
  if (day > today && minute < 7 * 60) return minute < 30 ? 'noche' : 'madrugada';
  return null;
}

/**
 * Today's films (and tomorrow's until 07:00) by time band, prime time first. Airings that
 * have ended are dropped; `freeOnly` keeps free-to-air airings only.
 */
export function filmBands(films: FilmDTO[], now: number, freeOnly = false): FilmBand[] {
  const today = madridDate(now);
  const bands = new Map<FilmBandId, Map<string, FilmDTO>>();
  for (const film of films) {
    for (const airing of film.airings) {
      if ((freeOnly && !airing.free) || Date.parse(airing.end) <= now) continue;
      const band = bandOf(airing.start, today);
      if (!band) continue;
      const byFilm = bands.get(band) ?? new Map<string, FilmDTO>();
      bands.set(band, byFilm);
      const key = film.path || film.title;
      const entry = byFilm.get(key) ?? { ...film, airings: [] };
      entry.airings = [...entry.airings, airing].sort((a, b) => a.start.localeCompare(b.start));
      entry.free = entry.airings.some((a) => a.free);
      byFilm.set(key, entry);
    }
  }
  return BANDS.map((band) => ({
    ...band,
    films: [...(bands.get(band.id)?.values() ?? [])].sort((a, b) => a.airings[0].start.localeCompare(b.airings[0].start)),
  })).filter((band) => band.films.length);
}

/** Every film of the bands once, in page order. */
export const uniqueFilms = (bands: FilmBand[]): FilmDTO[] => [
  ...new Map(bands.flatMap((band) => band.films).map((film) => [film.path || film.title, film] as const)).values(),
];
