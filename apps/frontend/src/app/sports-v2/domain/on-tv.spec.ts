import { OnTvDay, OnTvMatch, filterOnTv, onTvSections } from './on-tv';

const match = (competition: string, ...free: boolean[]) => ({ competition, channels: free.map((f, i) => ({ name: `C${i}`, free: f })) }) as unknown as OnTvMatch;
/** A week from `from`; `empty` are the positions without matches. */
const week = (from: string, empty: number[] = []): OnTvDay[] =>
  Array.from({ length: 7 }, (_, i) => ({ date: new Date(Date.parse(from) + i * 86_400_000).toISOString().slice(0, 10), matches: empty.includes(i) ? [] : [match('LaLiga', false)] }));
const shape = (days: OnTvDay[]) => onTvSections(days).map((s) => [s.title, ...s.days.map((d) => d.date.slice(8))].join(' '));

describe('football on TV sections', () => {
  it('shows today, tomorrow and the weekend', () => {
    expect(shape(week('2026-12-10'))).toEqual(['Hoy 10', 'Mañana 11', 'Este fin de semana 12 13']);
  });

  it('never repeats a day nor jumps to the next weekend', () => {
    expect(shape(week('2026-12-11'))).toEqual(['Hoy 11', 'Mañana 12', 'Este fin de semana 13']);
    expect(shape(week('2026-12-13'))).toEqual(['Hoy 13', 'Mañana 14']);
  });

  it('shows the next day with matches when today is empty', () => {
    expect(shape(week('2026-12-14', [0, 1, 5, 6]))).toEqual(['Próximos partidos 16']);
    expect(shape(week('2026-12-10', [0, 1]))).toEqual(['Este fin de semana 12 13']);
    expect(shape(week('2026-12-10', [0, 1, 2, 3, 4, 5, 6]))).toEqual([]);
  });

  it('filters by access and competition; a match without a channel is neither free nor pay', () => {
    const all = [match('LaLiga', false), match('Liga F', true, false), match('LaLiga')];
    expect(filterOnTv(all, 'all', '').length).toBe(3);
    expect(filterOnTv(all, 'free', '')).toEqual([all[1]]);
    expect(filterOnTv(all, 'pay', '')).toEqual([all[0], all[1]]);
    expect(filterOnTv(all, 'pay', 'LaLiga')).toEqual([all[0]]);
  });
});
