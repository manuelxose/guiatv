import { FilmDTO } from '../../api/models';
import { filmBands, uniqueFilms } from './film-bands';

// 10 Dec 2026, 11:00 in Madrid (UTC+1).
const NOW = Date.parse('2026-12-10T10:00:00Z');
const HOUR = 3_600_000;

function film(title: string, starts: Array<[string, boolean?]>): FilmDTO {
  return {
    title,
    path: `/peliculas/${title.toLowerCase()}`,
    category: 'Cine',
    free: false,
    featured: false,
    airings: starts.map(([start, free = false]) => ({
      start,
      end: new Date(Date.parse(start) + 2 * HOUR).toISOString(),
      channel: free ? 'La 1' : 'Movistar Cine',
      channelPath: free ? '/canales/la-1' : '/canales/movistar-cine',
      free,
    })),
  };
}

describe('filmBands', () => {
  const films = [
    film('Tarde', [['2026-12-10T15:00:00Z', true]]), // 16:00
    film('Noche', [['2026-12-10T21:00:00Z'], ['2026-12-11T00:30:00Z']]), // 22:00 and 01:30 tomorrow
    film('Medianoche', [['2026-12-10T23:10:00Z']]), // 00:10 tomorrow, still prime time
    film('Manana', [['2026-12-10T10:30:00Z']]), // 11:30
    film('Acabada', [['2026-12-10T05:00:00Z']]), // 06:00–08:00, already over
    film('ManianaDeManana', [['2026-12-11T08:00:00Z']]), // tomorrow 09:00, another day
  ];

  it('puts prime time first, then late night, morning and afternoon', () => {
    const bands = filmBands(films, NOW);

    expect(bands.map((b) => [b.id, b.films.map((f) => f.title)])).toEqual([
      ['noche', ['Noche', 'Medianoche']],
      ['madrugada', ['Noche']],
      ['manana', ['Manana']],
      ['tarde', ['Tarde']],
    ]);
  });

  it('keeps in each band only the airings that fall in it', () => {
    const [noche, madrugada] = filmBands(films, NOW);

    expect(noche.films[0].airings.map((a) => a.start)).toEqual(['2026-12-10T21:00:00Z']);
    expect(madrugada.films[0].airings.map((a) => a.start)).toEqual(['2026-12-11T00:30:00Z']);
  });

  it('keeps only free-to-air airings when asked', () => {
    const bands = filmBands(films, NOW, true);

    expect(bands.map((b) => [b.id, b.films.map((f) => f.title)])).toEqual([['tarde', ['Tarde']]]);
    expect(bands[0].films[0].free).toBeTrue();
  });

  it('lists every film once, in page order', () => {
    expect(uniqueFilms(filmBands(films, NOW)).map((f) => f.title)).toEqual(['Noche', 'Medianoche', 'Manana', 'Tarde']);
  });
});
