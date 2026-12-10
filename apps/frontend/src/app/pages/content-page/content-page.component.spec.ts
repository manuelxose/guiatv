import { Component, input, model } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { NEVER, of, throwError } from 'rxjs';
import { FilmDTO, TvReadItemDTO } from '../../api/models';
import { TvApiService } from '../../api/tv-api.service';
import { PanelNavComponent } from '../../components/panel-nav/panel-nav.component';
import { PanelShellComponent } from '../../components/panel-shell/panel-shell.component';
import { AffiliateService } from '../../services/affiliate.service';
import { ChatService } from '../../services/chat.service';
import { MetaService } from '../../services/meta.service';
import { TvDataFacade } from '../../state/tv-data.facade';
import { ContentPageComponent } from './content-page.component';

@Component({ selector: 'app-panel-shell', standalone: true, template: '<ng-content></ng-content>' })
class ShellStub {
  readonly sideLabel = input('');
  readonly contextLabel = input('');
  readonly contextOpen = model(false);
}
@Component({ selector: 'app-panel-nav', standalone: true, template: '' })
class NavStub {
  readonly title = input('');
  readonly links = input<unknown[]>([]);
  readonly groups = input<unknown[]>([]);
}

// 10 Dec 2026, 11:00 in Madrid.
const NOW = new Date('2026-12-10T10:00:00Z');
const film = (title: string, start: string, over: Partial<FilmDTO> = {}): FilmDTO => ({
  title,
  path: `/peliculas/${title.toLowerCase().replace(/ /g, '-')}`,
  category: 'Cine',
  free: true,
  featured: false,
  airings: [{ start, end: new Date(Date.parse(start) + 7_200_000).toISOString(), channel: 'La 1', channelPath: '/canales/la-1', free: true }],
  ...over,
});
const afternoon = film('Tarde de cine', '2026-12-10T15:00:00Z', { facts: { year: '1999', runtimeMinutes: 120, rating: 7.2, genres: ['Drama'], directors: [], cast: [] } });
const primeTime = film('Prime time', '2026-12-10T21:00:00Z');
const lateNight = film('Madrugada', '2026-12-11T01:00:00Z');

function render(api: Partial<TvApiService>) {
  const meta = jasmine.createSpyObj<MetaService>('MetaService', ['setMetaTags']);
  const airing = {
    id: 'a1',
    assets: {},
    airing: { start: '2026-12-10T12:00:00.000Z', end: '2026-12-10T13:00:00.000Z', liveNow: false },
    program: { title: 'Cualquier cosa', editorialCategory: 'Cine', genre: 'Cine' },
    channel: { id: 'la_1', name: 'La 1', path: '/canales/la-1' },
    availability: { streaming: false },
  } as unknown as TvReadItemDTO;
  TestBed.configureTestingModule({
    imports: [ContentPageComponent],
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { data: of({ type: 'movies' }), queryParamMap: of(convertToParamMap({})), snapshot: { data: { type: 'movies' }, queryParamMap: convertToParamMap({}) } } },
      { provide: TvApiService, useValue: api },
      { provide: TvDataFacade, useValue: { getLivePrograms: () => of([]), getTonightPrograms: () => of([]), getAllPrograms: () => of([airing]) } },
      { provide: ChatService, useValue: { requestToggleAssistant: () => undefined } },
      { provide: MetaService, useValue: meta },
      { provide: AffiliateService, useValue: { resolve: () => NEVER } },
    ],
  }).overrideComponent(ContentPageComponent, { remove: { imports: [PanelShellComponent, PanelNavComponent] }, add: { imports: [ShellStub, NavStub] } });
  const fixture = TestBed.createComponent(ContentPageComponent);
  fixture.detectChanges();
  const host: HTMLElement = fixture.nativeElement;
  const schema = JSON.parse(host.querySelector('script[type="application/ld+json"]')?.textContent || 'null');
  return { host, schema, title: () => meta.setMetaTags.calls.mostRecent().args[0].title as string };
}

describe('ContentPageComponent films of today', () => {
  beforeEach(() => jasmine.clock().install().mockDate(NOW));
  afterEach(() => jasmine.clock().uninstall());

  const films = (date: string) => of({ data: { date, night: false, dates: [], films: date === '2026-12-10' ? [afternoon, primeTime] : [lateNight] } });

  it('shows prime time first and dates the H1 and the title', () => {
    const { host, title } = render({ getFilms: films } as Partial<TvApiService>);

    const headings = Array.from(host.querySelectorAll('.ct__sec h2')).map((h) => h.textContent!.replace(/\s+/g, ' ').trim());
    expect(headings.slice(0, 3)).toEqual(['Esta noche (20:30–00:30) · 1', 'Madrugada (00:30–07:00) · 1', 'Tarde (14:00–20:30) · 1']);
    expect(host.querySelector('h1')!.textContent).toBe('Películas en TV hoy, jueves 10 de diciembre');
    expect(title()).toContain('Películas en TV hoy, jueves 10 de diciembre');
  });

  it('shows the TMDB facts of each film', () => {
    const { host } = render({ getFilms: films } as Partial<TvApiService>);

    expect(host.textContent).toContain('1999 · Drama · 120 min · 7,2/10 en TMDB');
  });

  it('lists every film of the page in the ItemList, pointing to its film page', () => {
    const { schema } = render({ getFilms: films } as Partial<TvApiService>);

    expect(schema.numberOfItems).toBe(3);
    expect(schema.itemListElement.map((e: { url: string }) => e.url)).toEqual([
      'https://guiaprogramaciontv.com/peliculas/prime-time',
      'https://guiaprogramaciontv.com/peliculas/madrugada',
      'https://guiaprogramaciontv.com/peliculas/tarde-de-cine',
    ]);
  });

  it('falls back to the airings list when the films of today cannot be loaded', () => {
    const { host } = render({ getFilms: () => throwError(() => new Error('[ApiClient] 404 Not Found')) } as Partial<TvApiService>);

    expect(host.querySelector('#ct-results')?.textContent).toContain('1 películas');
  });
});
