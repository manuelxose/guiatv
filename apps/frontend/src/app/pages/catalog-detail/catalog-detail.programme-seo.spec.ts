import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { PLATFORM_ID } from '@angular/core';
import { Meta } from '@angular/platform-browser';
import { of } from 'rxjs';
import { CatalogItem, CatalogService } from '../../services/catalog.service';
import { CatalogDetailComponent } from './catalog-detail.component';
import { renderDeferred } from '../../testing/render-deferred';

// M09-B: a /programas/ page declares the canonical and robots of its API payload (backend ProgrammeSeoPolicy).
const programme = (over: Partial<CatalogItem> = {}): CatalogItem => ({
  catalogId: 'program:a1', source: 'program', contentType: 'movie', title: 'El último sol', slug: 'el-ultimo-sol', detailPath: '/contenido/program:a1',
  synopsis: 'Sinopsis', genres: [], tmdbId: 9, primaryPlatforms: [], airings: [], ...over,
});

describe('CatalogDetailComponent: M09-B programme SEO signals', () => {
  function render(item: CatalogItem, path: string) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
        { provide: PLATFORM_ID, useValue: 'browser' },
        { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ slug: path.split('/').pop() })), data: of({ contentType: 'program' }), fragment: of(null), snapshot: { data: {} } } },
        { provide: CatalogService, useValue: { getBySlugState: () => of({ data: item, unavailable: false, stale: false }), getDetailEnrichment: () => of({ related: [] }), query: () => of({ items: [] }) } },
      ],
    });
    spyOnProperty(TestBed.inject(Router), 'url', 'get').and.returnValue(path);
    const fixture = TestBed.createComponent(CatalogDetailComponent);
    fixture.detectChanges();
    fixture.detectChanges();
    return fixture;
  }
  const robots = () => TestBed.inject(Meta).getTag('name="robots"')?.content;
  // MetaService prefixes the page origin (localhost under Karma): the path is the declared canonical.
  const canonical = () => new URL(document.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? '', 'https://x').pathname;
  const ld = (el: HTMLElement) => Array.from(el.querySelectorAll('script[type="application/ld+json"]')).flatMap((s) => [JSON.parse(s.textContent || '[]')].flat());

  afterEach(() => TestBed.resetTestingModule());

  it('a verified work twin declares the work page as canonical, stays indexable, and keeps its own anchors', () => {
    const fixture = render(programme({ seo: { canonicalPath: '/peliculas/el-ultimo-sol', disposition: 'work', applied: true } }), '/programas/el-ltimo-sol');
    expect(canonical()).toBe('/peliculas/el-ultimo-sol');
    expect(document.querySelectorAll('link[rel="canonical"]').length).toBe(1);
    expect(robots()).toContain('index, follow');
    expect(robots()).not.toContain('noindex');
    const movie = ld(fixture.nativeElement).find((s: { '@type'?: string }) => s['@type'] === 'Movie');
    expect(movie?.url).toBe('https://guiaprogramaciontv.com/peliculas/el-ultimo-sol');
    expect(fixture.componentInstance.broadcastHref).toBe('/programas/el-ltimo-sol#emisiones');
    fixture.destroy();
  });

  it('an episode or thin page is noindex, follow with its own canonical', () => {
    const fixture = render(programme({ title: 'Fallen T1 E3', seo: { canonicalPath: '/programas/fallen-t1-e3', robots: 'noindex, follow', disposition: 'episode', applied: true } }), '/programas/fallen-t1-e3');
    expect(robots()).toBe('noindex, follow');
    expect(canonical()).toBe('/programas/fallen-t1-e3');
    fixture.destroy();
  });

  it('B3: a brand stored as not indexable is noindex, follow with its own canonical; indexable or no flag stays indexable', () => {
    const page = (indexable?: boolean) => programme({ contentType: 'program', tmdbId: undefined, slug: 'creadoras', title: 'Creadoras', seo: { canonicalPath: '/programas/creadoras', disposition: 'standalone', applied: true, ...(indexable === undefined ? {} : { indexable }) } });
    const off = render(page(false), '/programas/creadoras');
    expect(robots()).toBe('noindex, follow');
    expect(canonical()).toBe('/programas/creadoras');
    off.destroy();
    TestBed.resetTestingModule();
    for (const flag of [true, undefined]) {
      const on = render(page(flag), '/programas/creadoras');
      expect(robots()).toContain('index, follow');
      expect(robots()).not.toContain('noindex');
      expect(canonical()).toBe('/programas/creadoras');
      on.destroy();
      TestBed.resetTestingModule();
    }
  });

  it('a legacy accent-dropping slug declares the folded slug', () => {
    const fixture = render(programme({ seo: { canonicalPath: '/programas/el-ultimo-sol', disposition: 'ambiguous', applied: false } }), '/programas/el-ltimo-sol');
    expect(canonical()).toBe('/programas/el-ultimo-sol');
    fixture.destroy();
  });

  it('M09-C: a verified film with no broadcast is indexable with its own canonical; a thin one is noindex, follow', () => {
    const film = (robots?: 'noindex, follow') => programme({ source: 'tmdb', catalogId: 'tmdb:movie:9', airings: [], seo: { canonicalPath: '/peliculas/el-ultimo-sol', disposition: robots ? 'thin' : 'indexable', applied: true, robots } });
    const ok = render(film(), '/peliculas/el-ultimo-sol');
    expect(robots()).toContain('index, follow');
    expect(robots()).not.toContain('noindex');
    expect(canonical()).toBe('/peliculas/el-ultimo-sol');
    expect(document.querySelectorAll('link[rel="canonical"]').length).toBe(1);
    ok.destroy();
    TestBed.resetTestingModule();
    const thin = render(film('noindex, follow'), '/peliculas/el-ultimo-sol');
    expect(robots()).toBe('noindex, follow');
    thin.destroy();
  });

  it('ignores a malformed declared canonical, and any declaration outside /programas/', () => {
    const bad = render(programme({ seo: { canonicalPath: 'https://example.com/peliculas/x' } }), '/programas/el-ultimo-sol');
    expect(canonical()).toBe('/programas/el-ultimo-sol');
    bad.destroy();
    TestBed.resetTestingModule();
    const work = render(programme({ source: 'tmdb', airings: [{ channelId: 'la1', channelName: 'La 1', start: new Date(Date.now() + 3_600_000).toISOString(), end: new Date(Date.now() + 7_200_000).toISOString(), title: 'El último sol', catalogId: 'program:a1', detailPath: '/contenido/program:a1' }], seo: { canonicalPath: '/series/otra' } }), '/peliculas/el-ultimo-sol');
    expect(canonical()).toBe('/peliculas/el-ultimo-sol');
    work.destroy();
  });
  it('a programme page answers when it airs in one sentence: top of the synopsis, start of the meta description, title intent', () => {
    const airing = { channelId: 'antena3', channelName: 'Antena 3', start: new Date(Date.now() + 3_600_000).toISOString(), end: new Date(Date.now() + 7_200_000).toISOString(), title: 'El hormiguero', catalogId: 'program:a1', detailPath: '/contenido/program:a1' };
    const fixture = render(programme({ contentType: 'program', tmdbId: undefined, title: 'El hormiguero', synopsis: 'Pablo Motos y sus invitados.', airings: [airing] }), '/programas/el-hormiguero');
    const lead = /^El hormiguero se emite (hoy|mañana) a las \d\d:\d\d en Antena 3 \(horario peninsular\)\.$/;
    expect(fixture.nativeElement.querySelector('.fd__lead')?.textContent.trim()).toMatch(lead);
    const description = TestBed.inject(Meta).getTag('name="description"')?.content ?? '';
    expect(description).toMatch(/^El hormiguero se emite (hoy|mañana) a las \d\d:\d\d en Antena 3/);
    expect(description).toContain('Pablo Motos y sus invitados.');
    // The airing starts in an hour: after 23:00 Madrid that is tomorrow, and the title no longer says "hoy".
    const day = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Europe/Madrid' });
    const today = day(new Date()) === day(new Date(airing.start));
    expect(document.title).toBe(today ? 'El hormiguero hoy: hora y canal | Guía TV' : 'El hormiguero: próxima emisión y canal | Guía TV');
    fixture.destroy();
  });

  it('with no upcoming airing there is no lead and the synopsis is the description', () => {
    const fixture = render(programme({ contentType: 'program', tmdbId: undefined, title: 'El comité', synopsis: 'Tertulia.', airings: [] }), '/programas/el-comite');
    expect(fixture.nativeElement.querySelector('.fd__lead')).toBeNull();
    expect(TestBed.inject(Meta).getTag('name="description"')?.content).toBe('Tertulia.');
    fixture.destroy();
  });

  it('lists the latest ended broadcasts with their day, time and channel link; no section without any', async () => {
    const past = (start: string, title = 'El hormiguero') => ({ channelId: 'antena3', channelNormalizedName: 'antena-3', channelName: 'Antena 3', start, end: start, title, catalogId: `program:${start}`, detailPath: '/contenido/x' });
    const fixture = render(programme({ contentType: 'program', tmdbId: undefined, title: 'El hormiguero', pastAirings: [past('2026-12-01T20:45:00.000Z'), past('2026-11-30T20:45:00.000Z', 'El hormiguero: especial')] }), '/programas/el-hormiguero');
    await renderDeferred(fixture);
    const items = Array.from(fixture.nativeElement.querySelectorAll('#ultimas-emisiones li')) as HTMLElement[];
    expect(fixture.nativeElement.querySelector('#fd-past')?.textContent.trim()).toBe('Últimas emisiones de El hormiguero');
    expect(items.length).toBe(2);
    expect(items[0].querySelector('time')?.getAttribute('datetime')).toBe('2026-12-01T20:45:00.000Z');
    expect(items[0].textContent).toContain('1 de diciembre · 21:45');
    expect(items[0].querySelector('a')?.getAttribute('href')).toBe('/canales/antena-3');
    expect(items[0].querySelector('.fd__past-ep')).toBeNull();
    expect(items[1].querySelector('.fd__past-ep')?.textContent).toContain('El hormiguero: especial');
    fixture.destroy();
    TestBed.resetTestingModule();
    const none = render(programme({ contentType: 'program', tmdbId: undefined, pastAirings: [] }), '/programas/el-ultimo-sol');
    expect(none.nativeElement.querySelector('#ultimas-emisiones')).toBeNull();
    none.destroy();
  });

  it('an indexable programme page declares a TVSeries whose next broadcasts are BroadcastEvents; a noindex page none', () => {
    const start = new Date(Date.now() + 3_600_000).toISOString();
    const airing = { channelId: 'antena3', channelNormalizedName: 'antena-3', channelName: 'Antena 3', start, end: new Date(Date.now() + 7_200_000).toISOString(), title: 'El hormiguero', catalogId: 'program:a1', detailPath: '/contenido/program:a1' };
    const show = programme({ contentType: 'program', tmdbId: undefined, title: 'El hormiguero', synopsis: 'Pablo Motos.', airings: [airing] });
    const fixture = render(show, '/programas/el-hormiguero');
    const series = ld(fixture.nativeElement).find((s: { '@type'?: string }) => s['@type'] === 'TVSeries');
    expect(series?.url).toBe('https://guiaprogramaciontv.com/programas/el-hormiguero');
    expect(series?.['@id']).toBe('https://guiaprogramaciontv.com/programas/el-hormiguero#series');
    expect(series?.description).toBe('Pablo Motos.');
    expect(series?.publication?.length).toBe(1);
    expect(series.publication[0]['@type']).toBe('BroadcastEvent');
    expect(series.publication[0].publishedOn).toEqual(jasmine.objectContaining({ '@type': 'BroadcastService', name: 'Antena 3' }));
    expect(series.publication[0].publishedOn.url).toContain('/canales/antena-3');
    fixture.destroy();
    TestBed.resetTestingModule();
    const thin = render(programme({ contentType: 'program', tmdbId: undefined, seo: { canonicalPath: '/programas/x', robots: 'noindex, follow', disposition: 'thin', applied: true } }), '/programas/x');
    expect(ld(thin.nativeElement).some((s: { '@type'?: string }) => s['@type'] === 'TVSeries')).toBeFalse();
    thin.destroy();
  });

  // C4: the programme JSON-LD carries the facts the page shows and links each broadcast to its channel and work.
  const hour = 3_600_000;
  const airingAt = (offset: number, title: string) => ({ channelId: 'antena_3', channelNormalizedName: 'antena-3', channelName: 'Antena 3',
    start: new Date(Date.now() + offset).toISOString(), end: new Date(Date.now() + offset + hour).toISOString(), title, catalogId: `program:${offset}`, detailPath: '/contenido/x' });
  const rich = (over: Partial<CatalogItem> = {}) => programme({
    contentType: 'program', tmdbId: undefined, title: 'El hormiguero', slug: 'el-hormiguero', genres: ['Entretenimiento'], releaseYear: 2006, seasons: 21,
    presenters: ['Pablo Motos'], creators: ['Pablo Motos', 'Jorge Salvador'], cast: [{ name: 'Trancas', character: 'Self' }],
    poster: { url: '/storage/programmes/el_hormiguero-342.webp?v=1', width: 342, height: 513 }, image: 'https://iptv-epg.org/x.jpg',
    airings: [airingAt(hour, 'El hormiguero'), airingAt(25 * hour, 'El hormiguero T21 · Mario Vaquerizo')], ...over,
  });
  const entities = (el: HTMLElement) => ld(el).filter((s: { '@type'?: string }) => ['TVSeries', 'Movie', 'TVEpisode'].includes(s['@type'] ?? ''));

  it('C4: one TVSeries with our image, people from the page, seasons and BroadcastEvents linked to the channel and the series', () => {
    const fixture = render(rich(), '/programas/el-hormiguero');
    expect(entities(fixture.nativeElement).length).toBe(1);
    expect(fixture.nativeElement.querySelectorAll('script[type="application/ld+json"]').length).toBe(1);
    const series = entities(fixture.nativeElement)[0];
    const id = 'https://guiaprogramaciontv.com/programas/el-hormiguero#series';
    expect(series['@id']).toBe(id);
    expect(series.image).toBe('https://guiaprogramaciontv.com/storage/programmes/el_hormiguero-342.webp?v=1');
    expect(series.actor).toEqual([{ '@type': 'Person', name: 'Pablo Motos' }, { '@type': 'Person', name: 'Trancas' }]);
    expect(series.creator).toEqual([{ '@type': 'Person', name: 'Pablo Motos' }, { '@type': 'Person', name: 'Jorge Salvador' }]);
    expect(series.numberOfSeasons).toBe(21);
    expect(series.genre).toEqual(['Entretenimiento']);
    expect(series.datePublished).toBe('2006');
    const [same, episode] = series.publication;
    expect(same.publishedOn['@id']).toBe('https://guiaprogramaciontv.com/canales/antena-3#channel');
    expect(same.startDate).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+0[12]:00$/);
    expect(same.endDate).toMatch(/\+0[12]:00$/);
    expect(same.workPerformed).toEqual({ '@id': id });
    expect(episode.workPerformed).toEqual({ '@type': 'TVEpisode', name: 'El hormiguero T21 · Mario Vaquerizo', partOfSeries: { '@id': id } });
    fixture.destroy();
  });

  it('C4: only facts the page has: no image, people, seasons or publication when the API states none', () => {
    const fixture = render(programme({ contentType: 'program', tmdbId: undefined, title: 'Agrosfera', slug: 'agrosfera', synopsis: undefined, image: undefined, airings: [] }), '/programas/agrosfera');
    const series = entities(fixture.nativeElement)[0];
    expect(Object.keys(series).sort()).toEqual(['@context', '@id', '@type', 'inLanguage', 'name', 'url']);
    fixture.destroy();
  });

  it('C4: a series-typed programme page gets the same TVSeries; an airing page declares no entity', () => {
    const page = render(rich({ contentType: 'series' }), '/programas/el-hormiguero');
    expect(entities(page.nativeElement)[0]?.['@id']).toBe('https://guiaprogramaciontv.com/programas/el-hormiguero#series');
    page.destroy();
    TestBed.resetTestingModule();
    const airingPage = render(rich({ contentType: 'series' }), '/contenido/program:a1');
    expect(entities(airingPage.nativeElement)).toEqual([]);
    airingPage.destroy();
  });
});
