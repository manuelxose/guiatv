import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { CanalCompletoComponent, channelBroadcastService, daypartOf, scheduleSpan } from './canal-completo.component';
import { TvDataService } from '../../state/tv-data.service';
import { MetaService } from '../../services/meta.service';
import { AffiliateService } from '../../services/affiliate.service';
import { ChannelMetaDTO, TvChannelSurfaceDTO, TvReadItemDTO } from '../../api/models';
import { renderDeferred } from '../../testing/render-deferred';

// D4: channel pages. Antena 3 on 9 Dec 2026 (production sample): the day's list opens with the 23:00 airing of the 8th.
const DAY = '2026-12-09';

describe('D4 scheduleSpan', () => {
  it('runs from the first start to the last end, across midnight on both sides', () => {
    expect(scheduleSpan({ title: 'En tierra lejana', start: '2026-12-08T22:00:00Z' }, { title: 'La Mesa', end: '2026-12-09T23:30:00Z' }, DAY))
      .toBe('desde las 23:00 del día anterior («En tierra lejana») hasta las 00:30 del día siguiente, cuando termina «La Mesa»');
  });

  it('names no date when both ends fall on the page day', () => {
    expect(scheduleSpan({ title: 'Noticias', start: '2026-12-09T05:00:00Z' }, { title: 'Cine', end: '2026-12-09T22:00:00Z' }, DAY))
      .toBe('desde las 06:00 («Noticias») hasta las 23:00, cuando termina «Cine»');
  });
});

describe('D4 daypartOf', () => {
  it('places airings in madrugada, mañana, tarde, prime time (to 00:30) and the next madrugada, in Madrid time', () => {
    expect(daypartOf('2026-12-08T22:00:00Z', DAY)).toBe('madrugada'); // 23:00 the night before
    expect(daypartOf('2026-12-09T03:00:00Z', DAY)).toBe('madrugada'); // 04:00
    expect(daypartOf('2026-12-09T05:00:00Z', DAY)).toBe('manana'); // 06:00
    expect(daypartOf('2026-12-09T12:59:00Z', DAY)).toBe('manana'); // 13:59
    expect(daypartOf('2026-12-09T13:00:00Z', DAY)).toBe('tarde'); // 14:00
    expect(daypartOf('2026-12-09T19:30:00Z', DAY)).toBe('prime'); // 20:30
    expect(daypartOf('2026-12-09T23:15:00Z', DAY)).toBe('prime'); // 00:15 next date
    expect(daypartOf('2026-12-09T23:45:00Z', DAY)).toBe('despues'); // 00:45 next date
    expect(daypartOf('2026-07-01T18:29:00Z', '2026-07-01')).toBe('tarde'); // 20:29 summer time
  });
});

describe('D4 channelBroadcastService', () => {
  const channel = (market?: ChannelMetaDTO['market']) => ({ id: 'antena_3', name: 'Antena 3', market } as ChannelMetaDTO);

  it('declares the @id programme pages point to, an absolute logo and Spain for a national channel', () => {
    expect(channelBroadcastService(channel({ country: 'unknown', countryCode: 'unknown', region: 'unknown', scope: 'national_tdt' }), 'Antena 3', '/canales/antena-3', '/storage/channel_icons/antena_3.webp')).toEqual({
      '@context': 'https://schema.org', '@type': 'BroadcastService', '@id': 'https://guiaprogramaciontv.com/canales/antena-3#channel',
      name: 'Antena 3', broadcastDisplayName: 'Antena 3', url: 'https://guiaprogramaciontv.com/canales/antena-3',
      logo: 'https://guiaprogramaciontv.com/storage/channel_icons/antena_3.webp', areaServed: { '@type': 'Country', name: 'España' },
    });
  });

  it('a regional channel serves its region when known; an unknown or foreign scope states no area', () => {
    const tv3 = channelBroadcastService(channel({ country: 'ES', countryCode: 'ES', region: 'Cataluña', scope: 'regional' }), 'TV3', '/canales/tv3', '');
    expect(tv3['areaServed']).toEqual({ '@type': 'AdministrativeArea', name: 'Cataluña' });
    expect(tv3['logo']).toBeUndefined();
    expect(channelBroadcastService(channel({ country: 'unknown', countryCode: 'unknown', region: 'unknown', scope: 'regional' }), 'X', '/canales/x', '')['areaServed']).toBeUndefined();
    expect(channelBroadcastService(channel({ country: 'FR', countryCode: 'FR', region: 'unknown', scope: 'foreign' }), 'X', '/canales/x', '')['areaServed']).toBeUndefined();
    expect(channelBroadcastService(channel(), 'X', '/canales/x', '')['areaServed']).toBeUndefined();
  });
});

describe('D4 channel page', () => {
  const series = 'Una doctora que vive en Canadá cuya vida da un giro inesperado.';
  const airing = (id: string, title: string, start: string, end: string, description?: string, programmePath?: string): TvReadItemDTO => ({
    id, program: { title, editorialCategory: 'Series', description, programmePath }, airing: { start, end }, channel: { id: 'antena_3', name: 'Antena 3' }, availability: {}, assets: {}, timingContext: {},
  } as unknown as TvReadItemDTO);
  const surface = {
    channel: { id: 'antena_3', name: 'Antena 3', normalizedName: 'antena-3', icon: '/storage/channel_icons/antena_3.webp', market: { country: 'unknown', countryCode: 'unknown', region: 'unknown', scope: 'national_tdt' } },
    scheduleItems: [
      airing('a1', 'En tierra lejana', '2026-12-08T22:00:00Z', '2026-12-08T23:38:00Z', series, '/programas/en-tierra-lejana'),
      airing('a2', 'En tierra lejana', '2026-12-08T23:38:00Z', '2026-12-09T01:15:00Z', series, '/programas/en-tierra-lejana'),
      airing('a3', 'Espejo público', '2026-12-09T07:00:00Z', '2026-12-09T11:00:00Z', 'Magacín matinal.'),
      airing('a4', 'Pasapalabra', '2026-12-09T19:00:00Z', '2026-12-09T20:00:00Z', 'Concurso.', '/programas/pasapalabra'),
      airing('a5', 'La Mesa', '2026-12-09T22:00:00Z', '2026-12-09T23:30:00Z', 'Tertulia.', '/programas/la-mesa'),
    ],
  } as unknown as TvChannelSurfaceDTO;

  beforeEach(() => {
    spyOn(Date, 'now').and.returnValue(Date.parse('2026-12-09T10:00:00Z'));
    TestBed.configureTestingModule({
      imports: [CanalCompletoComponent],
      providers: [
        provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
        { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: 'antena-3' })), queryParamMap: of(convertToParamMap({})), fragment: of(null) } },
        { provide: TvDataService, useValue: { loadChannelSurface: () => of(surface) } },
        { provide: MetaService, useValue: { setMetaTags: () => undefined } },
        { provide: AffiliateService, useValue: { resolveMany: () => of([]) } },
      ],
    });
  });
  afterEach(() => TestBed.resetTestingModule());

  function render() {
    const fixture = TestBed.createComponent(CanalCompletoComponent);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement, c: fixture.componentInstance };
  }
  const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const ld = (el: HTMLElement) => Array.from(el.querySelectorAll('script[type="application/ld+json"]')).flatMap((s) => [JSON.parse(s.textContent || '[]')].flat());

  it('lists the schedule under daypart headings, each synopsis once', async () => {
    const { el, fixture } = render();
    await renderDeferred(fixture);
    expect(Array.from(el.querySelectorAll('h2.cp__daypart')).map(text)).toEqual(['Madrugada', 'Mañana', 'Tarde', 'Prime time (20:30–00:30)']);
    expect(Array.from(el.querySelectorAll('.tl__desc')).map(text)).toEqual([series, 'Magacín matinal.', 'Concurso.', 'Tertulia.']);
    expect(el.querySelector('.cx__desc')).toBeNull();
  });

  it('answers the day range from the first start to the last end', () => {
    const { c } = render();
    expect(c.faq.find((f) => f.question.startsWith('¿Cuál es la programación'))?.answer)
      .toContain('desde las 23:00 del día anterior («En tierra lejana») hasta las 00:30 del día siguiente, cuando termina «La Mesa»');
  });

  it('declares the BroadcastService and an ItemList of permanent pages only, once each; the FAQ only as JSON-LD', () => {
    const { el } = render();
    const schemas = ld(el);
    expect(schemas.find((s) => s['@type'] === 'BroadcastService')?.['@id']).toBe('https://guiaprogramaciontv.com/canales/antena-3#channel');
    expect(schemas.some((s) => s['@type'] === 'TelevisionChannel')).toBeFalse();
    const list = schemas.find((s) => s['@type'] === 'ItemList');
    expect(list.itemListElement.map((i: { url: string }) => i.url)).toEqual([
      'https://guiaprogramaciontv.com/programas/en-tierra-lejana', 'https://guiaprogramaciontv.com/programas/pasapalabra', 'https://guiaprogramaciontv.com/programas/la-mesa',
    ]);
    expect(list.numberOfItems).toBe(3);
    expect(schemas.filter((s) => s['@type'] === 'FAQPage').length).toBe(1);
    expect(el.querySelector('[itemprop], [itemscope]')).toBeNull();
  });
});
