import { embedWidgetAttrs, madridInstant } from './embed-widget-params';

const params = (query: string) => new URLSearchParams(query);
const NOW = new Date('2026-12-03T17:40:00Z'); // 18:40 in Madrid (winter, UTC+1)

describe('embedWidgetAttrs (legacy /embed/programacion query → <epg-grid>)', () => {
  it('defaults: light theme, 5 channels, now', () => {
    expect(embedWidgetAttrs(params(''), NOW)).toEqual({
      src: '/v2/widget/grid',
      theme: 'light',
      limit: '5',
      hours: '6',
      refresh: '300',
      from: null,
      channels: null,
    });
  });

  it('maps channel ids, theme, limit and autorefresh', () => {
    const attrs = embedWidgetAttrs(params('theme=dark&channels=8&channelIds=la_1,antena_3&autorefresh=30'), NOW);
    expect([attrs.theme, attrs.limit, attrs.channels, attrs.refresh]).toEqual(['dark', '8', 'la_1,antena_3', '60']);
  });

  it('maps channel types and category aliases to backend groups', () => {
    expect(embedWidgetAttrs(params('category=tvpago'), NOW).src).toBe('/v2/widget/grid?group=movistar%2Conline%2Ccable');
    expect(embedWidgetAttrs(params('category=tvpago&channelTypes=TDT'), NOW).src).toBe('/v2/widget/grid?group=tdt');
  });

  it('turns date + timeSlot into the window start in Madrid time', () => {
    expect(embedWidgetAttrs(params('timeSlot=7'), NOW).from).toBe('2026-12-03T20:00:00.000Z');
    expect(embedWidgetAttrs(params('date=tomorrow&timeSlot=2'), NOW).from).toBe('2026-12-04T05:00:00.000Z');
    expect(embedWidgetAttrs(params('date=20260715&timeSlot=7'), NOW).from).toBe('2026-07-15T19:00:00.000Z');
    expect(embedWidgetAttrs(params('date=tomorrow'), NOW).from).toBe('2026-12-04T17:00:00.000Z');
    expect(embedWidgetAttrs(params('timeSlot=9'), NOW).from).toBeNull();
  });

  it('madridInstant is DST-aware', () => {
    expect(madridInstant(2026, 1, 10, 21).toISOString()).toBe('2026-01-10T20:00:00.000Z');
    expect(madridInstant(2026, 8, 10, 21).toISOString()).toBe('2026-08-10T19:00:00.000Z');
  });
});
