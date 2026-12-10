import { Component, Type, input, model } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Observable, of, throwError } from 'rxjs';
import { FilmDTO, FilmsDTO, TonightChannelDTO, TonightProgrammeDTO } from '../../api/models';
import { TvApiService } from '../../api/tv-api.service';
import { PanelNavComponent } from '../../components/panel-nav/panel-nav.component';
import { PanelShellComponent } from '../../components/panel-shell/panel-shell.component';
import { MetaService } from '../../services/meta.service';
import { EmbedTonightComponent } from './embed-tonight.component';
import { FilmsPageComponent } from './films-page.component';
import { TonightPageComponent } from './tonight-page.component';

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
}

// Winter time: 21:45 in Madrid is 20:45Z.
const programme = (title: string, start: string, end: string, over: Partial<TonightProgrammeDTO> = {}): TonightProgrammeDTO => ({
  title, start: `2026-12-10T${start}:00.000Z`, end: `2026-12-10T${end}:00.000Z`, category: 'Entretenimiento', path: `/contenido/program:${title}`, ...over,
});
const hormiguero = programme('El hormiguero', '20:45', '22:00');
const tierras = programme('Entre Tierras', '22:00', '23:10', { path: '/series/entre-tierras' });
const antena3: TonightChannelDTO = { id: 'antena_3', name: 'Antena 3', path: '/canales/antena-3', scope: 'national', main: hormiguero, items: [hormiguero, tierras] };
const predators = programme('Predators', '21:00', '22:45', {
  category: 'Cine', path: '/peliculas/predators', description: 'Un grupo de guerreros.',
  facts: { year: '2010', runtimeMinutes: 107, rating: 6.3, genres: ['Acción'], directors: ['Nimród Antal'], cast: ['Adrien Brody'] },
});
const beMad: TonightChannelDTO = { id: 'be_mad', name: 'BE MAD', path: '/canales/be-mad', scope: 'national', main: predators, items: [predators] };
const telemadrid: TonightChannelDTO = { ...antena3, id: 'telemadrid', name: 'Telemadrid', path: '/canales/telemadrid', scope: 'regional', region: 'Madrid' };

function render(page: Type<unknown>, params: Record<string, string>, api: Partial<Record<keyof TvApiService, () => Observable<unknown>>>) {
  const meta = jasmine.createSpyObj<MetaService>('MetaService', ['setMetaTags', 'markUnavailable']);
  TestBed.configureTestingModule({
    imports: [page],
    providers: [
      provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
      { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap(params)) } },
      { provide: TvApiService, useValue: api },
      { provide: MetaService, useValue: meta },
    ],
  }).overrideComponent(page, { remove: { imports: [PanelShellComponent, PanelNavComponent] }, add: { imports: [ShellStub, NavStub] } });
  const fixture = TestBed.createComponent(page);
  fixture.detectChanges();
  const host: HTMLElement = fixture.nativeElement;
  const schemas = Array.from(host.querySelectorAll('script[type="application/ld+json"]')).map((script) => JSON.parse(script.textContent || '{}'));
  return { host, meta, schemas, tags: () => meta.setMetaTags.calls.mostRecent().args[0], links: () => Array.from(host.querySelectorAll('a')).map((a) => a.getAttribute('href')) };
}
const notFound = () => throwError(() => new Error('[ApiClient] 404 Not Found @ http://api/tv'));
const outage = () => throwError(() => new Error('[ApiClient] 500 Internal Server Error @ http://api/tv'));

describe('TonightPageComponent', () => {
  const tonight = () => of({ success: true, data: { date: '2026-12-10', channels: [antena3, beMad, telemadrid] } });

  it('should open with what the main channels air tonight, in Madrid time', () => {
    const { host, tags } = render(TonightPageComponent, {}, { getTonight: tonight });

    expect(host.querySelector('h1')?.textContent).toContain('Programación de TV esta noche');
    expect(host.querySelector('.ct__intro p')?.textContent).toBe('Esta noche, jueves 10 de diciembre, puedes ver «El hormiguero» en Antena 3 (21:45) y «Predators» en BE MAD (22:00).');
    expect(tags().canonicalUrl).toBe('/programacion-tv/esta-noche');
    expect(tags().robots).toBeUndefined();
  });

  it('should link national channels to their evening and regional channels to their channel page', () => {
    const { links } = render(TonightPageComponent, {}, { getTonight: tonight });

    expect(links()).toContain('/canales/antena-3/esta-noche');
    expect(links()).toContain('/canales/telemadrid');
    expect(links()).not.toContain('/canales/telemadrid/esta-noche');
    expect(links()).toContain('/programacion-tv/peliculas/esta-noche');
  });

  it('should highlight only programmes with verified TMDB data', () => {
    const { host } = render(TonightPageComponent, {}, { getTonight: tonight });

    const cards = Array.from(host.querySelectorAll('app-programme-card')).map((card) => card.textContent);
    expect(cards.length).toBe(1);
    expect(cards[0]).toContain('2010 · Acción · 107 min · 6,3/10 en TMDB');
  });

  it('should declare an ItemList whose count is its number of entries, without airing pages', () => {
    const { schemas } = render(TonightPageComponent, {}, { getTonight: tonight });

    const list = schemas.find((schema) => schema['@type'] === 'ItemList');
    expect(list.numberOfItems).toBe(2);
    expect(list.itemListElement.map((entry: { url: string }) => new URL(entry.url).pathname)).toEqual(['/canales/antena-3/esta-noche', '/peliculas/predators']);
  });

  it('should show the evening of one channel with its main programme marked', () => {
    const { host, tags } = render(TonightPageComponent, { id: 'antena-3' }, {
      getTonightChannel: () => of({ success: true, data: { date: '2026-12-10', channel: antena3, others: [beMad] } }),
    });

    expect(host.querySelector('h1')?.textContent).toBe('Programación de Antena 3 esta noche');
    expect(host.querySelector('.tn__row--main h3')?.textContent).toBe('El hormiguero');
    expect(host.querySelector('.ct__intro p')?.textContent).toContain('de 21:45 a 23:00 y después «Entre Tierras», a las 23:00.');
    expect(tags().title).toBe('Programación Antena 3 esta noche: qué echan y a qué hora');
    expect(tags().canonicalUrl).toBe('/canales/antena-3/esta-noche');
  });

  it('should answer 404 for a channel without a page and 503 when the API fails', () => {
    const missing = render(TonightPageComponent, { id: 'telemadrid' }, { getTonightChannel: notFound });
    expect(missing.tags()).toEqual(jasmine.objectContaining({ httpStatus: 404, robots: 'noindex, follow', canonicalUrl: null }));

    TestBed.resetTestingModule();
    const failed = render(TonightPageComponent, {}, { getTonight: outage });
    expect(failed.meta.markUnavailable).toHaveBeenCalled();
    expect(failed.meta.setMetaTags).not.toHaveBeenCalled();
  });
});

describe('FilmsPageComponent', () => {
  const at = (start: string, channel: string, free: boolean) => ({ start: `2026-12-10T${start}:00.000Z`, end: '2026-12-10T23:00:00.000Z', channel, channelPath: `/canales/${channel.toLowerCase()}`, free });
  const free: FilmDTO = { ...predators, free: true, featured: false, airings: [at('21:00', 'Cuatro', true)] };
  const pay: FilmDTO = { title: 'Venom', path: '/peliculas/venom', category: 'Cine', facts: { ...predators.facts!, rating: 6.8 }, free: false, featured: true, airings: [at('20:00', 'AXN', false)] };
  const films = (over: Partial<FilmsDTO> = {}) => ({ getFilms: () => of({ success: true, data: { date: '2026-12-10', night: true, films: [free, pay], dates: ['2026-12-10', '2026-12-11'], ...over } }) });

  it('should present tonight with the real number of films', () => {
    const { host, tags } = render(FilmsPageComponent, {}, films());

    expect(host.querySelector('h1')?.textContent).toBe('Películas esta noche en TV');
    expect(host.querySelector('.ct__intro p')?.textContent).toBe('Esta noche, jueves 10 de diciembre, hay 2 películas en la tele, 1 en abierto: «Predators» en Cuatro (22:00) y «Venom» en AXN (21:00).');
    expect(tags().canonicalUrl).toBe('/programacion-tv/peliculas/esta-noche');
  });

  it('should present a dated page with its own canonical and link only the days that exist', () => {
    const { host, tags, links } = render(FilmsPageComponent, { date: '2026-12-11' }, films({ date: '2026-12-11', night: false }));

    expect(host.querySelector('h1')?.textContent).toBe('Películas en TV el viernes 11 de diciembre');
    expect(tags().canonicalUrl).toBe('/programacion-tv/peliculas/2026-12-11');
    expect(links().filter((href) => /peliculas\/2026/.test(href || ''))).toEqual(['/programacion-tv/peliculas/2026-12-10', '/programacion-tv/peliculas/2026-12-11']);
  });

  it('should hide the free-to-air block when every film is on pay channels', () => {
    const { host } = render(FilmsPageComponent, {}, films({ films: [pay] }));

    expect(host.querySelector('#fm-free')).toBeNull();
    expect(host.querySelector('#fm-pay')).not.toBeNull();
    expect(host.textContent).not.toContain('gratis');
  });

  it('should answer 404 for a day without a page', () => {
    const { tags } = render(FilmsPageComponent, { date: '2027-01-01' }, { getFilms: notFound });

    expect(tags()).toEqual(jasmine.objectContaining({ httpStatus: 404, canonicalUrl: null }));
  });
});

describe('EmbedTonightComponent', () => {
  it('lists the main programme of each channel, with links that leave the frame', () => {
    const { host, links, tags } = render(EmbedTonightComponent, {}, { getTonightMain: () => of({ data: { date: '2026-12-10', channels: [antena3, beMad] } }) });

    expect(Array.from(host.querySelectorAll('li')).map((li) => [li.querySelector('time'), li.querySelector('strong'), li.querySelector('small')].map((e) => e!.textContent))).toEqual([['21:45', 'El hormiguero', 'Antena 3'], ['22:00', 'Predators', 'BE MAD']]);
    expect(links()).toEqual(['/canales/antena-3/esta-noche', '/canales/be-mad/esta-noche', '/programacion-tv/esta-noche']);
    expect(Array.from(host.querySelectorAll('a')).every((a) => a.target === '_blank')).toBeTrue();
    expect(tags().robots).toBe('noindex, follow');
  });

  it('is unavailable when the API fails', () => {
    const { host, meta } = render(EmbedTonightComponent, {}, { getTonightMain: outage });

    expect(meta.markUnavailable).toHaveBeenCalled();
    expect(host.textContent).toContain('Ahora no podemos mostrar la programación.');
  });
});
