import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { PLATFORM_ID } from '@angular/core';
import { of } from 'rxjs';
import { CatalogItem, CatalogService } from '../../services/catalog.service';
import { CatalogDetailComponent } from './catalog-detail.component';
import { renderDeferred } from '../../testing/render-deferred';

// C2: the rich programme page: opening paragraph, details block, history, where to watch online and our own image.
const HOUR = 3_600_000;
const iso = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();
const airing = (startOffset: number, over: Record<string, unknown> = {}) => ({
  channelId: 'antena_3', channelName: 'Antena 3', start: iso(startOffset), end: iso(startOffset + HOUR), title: 'El hormiguero',
  catalogId: `program:${startOffset}`, detailPath: '/contenido/x', ...over,
});
const bare = (over: Partial<CatalogItem> = {}): CatalogItem => ({
  catalogId: 'program:h1', source: 'program', contentType: 'program', title: 'El hormiguero', slug: 'el-hormiguero',
  detailPath: '/contenido/program:h1', synopsis: 'Humor, entrevistas y ciencia.', genres: [], primaryPlatforms: [], airings: [], ...over,
});
const rich = (over: Partial<CatalogItem> = {}): CatalogItem => bare({
  genres: ['Entretenimiento'], releaseYear: 2006, rating: 6, seasons: 21, networks: ['Cuatro', 'Antena 3'], creators: ['Pablo Motos'],
  presenters: ['Pablo Motos'], airings: [airing(2 * HOUR)],
  cast: [{ name: 'Pablo Motos', character: 'Self - Host' }, { name: 'Trancas', character: 'Self' }, { name: 'Ana', character: 'Lucía' }],
  editorial: {
    typicalSlot: { channelId: 'antena_3', label: 'lunes a jueves, 21:45–23:00' },
    channels: [{ id: 'antena_3', name: 'Antena 3', airings: 17 }],
    watchOnline: [{ platform: 'Atresplayer', url: 'https://www.atresplayer.com/' }],
    format: 'Late show', summary: 'Programa de entretenimiento con invitados.',
  },
  poster: { url: '/storage/programmes/el_hormiguero-342.webp?v=1', width: 342, height: 513 },
  image: 'https://iptv-epg.org/images/x.jpg',
  ...over,
});

describe('CatalogDetailComponent: C2 rich programme page', () => {
  function render(item: CatalogItem) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
        { provide: PLATFORM_ID, useValue: 'browser' },
        { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ slug: item.slug })), data: of({ contentType: 'program' }), fragment: of(null), snapshot: { data: {} } } },
        { provide: CatalogService, useValue: { getBySlugState: () => of({ data: item, unavailable: false, stale: false }), getDetailEnrichment: () => of({ related: [] }), query: () => of({ items: [] }) } },
      ],
    });
    spyOnProperty(TestBed.inject(Router), 'url', 'get').and.returnValue(`/programas/${item.slug}`);
    const fixture = TestBed.createComponent(CatalogDetailComponent);
    fixture.detectChanges();
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement, c: fixture.componentInstance };
  }
  const text = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  const details = (el: HTMLElement) => Array.from(el.querySelectorAll('#datos dl div')).map((row) => [text(row.querySelector('dt')), text(row.querySelector('dd'))]);

  afterEach(() => TestBed.resetTestingModule());

  it('opens with the answer, then the usual slot, presenters and where to watch online', () => {
    const { el, fixture } = render(rich());
    const lead = text(el.querySelector('.fd__lead'));
    expect(lead).toMatch(/^El hormiguero se emite (hoy|mañana) a las \d\d:\d\d en Antena 3 \(horario peninsular\)\./);
    expect(lead).toContain('Su horario habitual: lunes a jueves, 21:45–23:00 en Antena 3.');
    expect(lead).toContain('Lo presenta Pablo Motos.');
    expect(lead).toContain('También puedes verlo online en Atresplayer.');
    fixture.destroy();
  });

  it('without editorial or credits the opening paragraph is the answer alone', () => {
    const { el, fixture } = render(bare({ airings: [airing(2 * HOUR)] }));
    expect(text(el.querySelector('.fd__lead'))).toMatch(/^El hormiguero se emite (hoy|mañana) a las \d\d:\d\d en Antena 3 \(horario peninsular\)\.$/);
    fixture.destroy();
  });

  it('the details block lists only the facts the API states, with the curated summary', () => {
    const { el, fixture } = render(rich());
    expect(text(el.querySelector('#datos h2'))).toBe('Datos de El hormiguero');
    expect(text(el.querySelector('#datos p'))).toBe('Programa de entretenimiento con invitados.');
    expect(details(el)).toEqual([
      ['Formato', 'Late show'],
      ['Presentación', 'Pablo Motos'],
      ['Horario habitual', 'lunes a jueves, 21:45–23:00 en Antena 3'],
      ['Género', 'Entretenimiento'],
      ['Año', '2006'],
      ['Temporadas', '21'],
      ['Creación', 'Pablo Motos'],
      ['Cadenas de origen', 'Cuatro y Antena 3'],
      ['Valoración TMDB', '6,0/10'],
    ]);
    fixture.destroy();
  });

  it('with no facts and no summary the details block and its jump link are not rendered', () => {
    const { el, fixture } = render(bare());
    expect(el.querySelector('#datos')).toBeNull();
    expect(el.querySelector('a[href$="#datos"]')).toBeNull();
    fixture.destroy();
  });

  it('shows our own image with a descriptive alt, its dimensions and high priority', () => {
    const { el, fixture } = render(rich());
    const img = el.querySelector('img.fd__poster') as HTMLImageElement;
    expect(img.getAttribute('src')).toBe('/storage/programmes/el_hormiguero-342.webp?v=1');
    expect(img.alt).toBe('El hormiguero — cartel');
    expect(img.getAttribute('width')).toBe('342');
    expect(img.getAttribute('height')).toBe('513');
    expect(img.getAttribute('fetchpriority')).toBe('high');
    expect(img.getAttribute('loading')).toBe('eager');
    fixture.destroy();
  });

  it('without our own image the poster keeps the API image', () => {
    const { el, fixture } = render(rich({ poster: undefined }));
    expect(el.querySelector('img.fd__poster')?.getAttribute('src')).toBe('https://iptv-epg.org/images/x.jpg');
    fixture.destroy();
  });

  it('links where to watch online from the editorial record', () => {
    const { el, fixture } = render(rich());
    const link = el.querySelector('#donde-ver a[href="https://www.atresplayer.com/"]');
    expect(text(link)).toContain('Atresplayer');
    fixture.destroy();
  });

  it('with no platform anywhere there is no "Dónde ver" section', () => {
    const { el, fixture } = render(bare());
    expect(el.querySelector('#donde-ver')).toBeNull();
    fixture.destroy();
  });

  it('lists the last airings with date, time, channel and episode', async () => {
    const past = Array.from({ length: 10 }, (_, i) => airing(-(i + 1) * 24 * HOUR, { catalogId: `program:p${i}`, title: i === 0 ? 'Con Ana Belén' : 'El hormiguero' }));
    const { el, fixture } = render(bare({ pastAirings: past }));
    await renderDeferred(fixture);
    const rows = el.querySelectorAll('#ultimas-emisiones li');
    expect(rows.length).toBe(10);
    expect(text(rows[0])).toMatch(/· \d\d:\d\d · Antena 3 · Con Ana Belén$/);
    fixture.destroy();
  });

  it('names TMDB "Self" roles in Spanish instead of printing them', async () => {
    const { el, fixture } = render(rich());
    await renderDeferred(fixture);
    expect(Array.from(el.querySelectorAll('#reparto small')).map(text)).toEqual(['Presentación', 'Reparto', 'Lucía']);
    fixture.destroy();
  });
});
