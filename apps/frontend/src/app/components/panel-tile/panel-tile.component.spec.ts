import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { NEVER } from 'rxjs';
import { TvReadItemDTO } from '../../api/models';
import { AffiliateService } from '../../services/affiliate.service';
import { PanelTileComponent } from './panel-tile.component';

const POSTER = 'https://epg.test/poster.jpg';
const BACKDROP = 'https://image.tmdb.org/t/p/w1280/backdrop.jpg';

function airing(assets: Record<string, unknown>): TvReadItemDTO {
  return {
    id: 'a1',
    assets,
    airing: { start: '2026-11-10T20:00:00.000Z', end: '2026-11-10T21:00:00.000Z', liveNow: false },
    program: { title: 'Mañaneros 360', editorialCategory: 'Otros', genre: 'Magazine' },
    channel: { id: 'la_1', name: 'La 1', path: '/canales/la-1' },
    availability: { streaming: false },
  } as unknown as TvReadItemDTO;
}

describe(PanelTileComponent.name, () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [PanelTileComponent],
      providers: [provideRouter([]), { provide: AffiliateService, useValue: { resolve: () => NEVER } }],
    }).compileComponents();
  });

  const render = (item: TvReadItemDTO, variant: 'tv' | 'poster' = 'tv', priority = false): HTMLImageElement => {
    const fixture = TestBed.createComponent(PanelTileComponent);
    fixture.componentRef.setInput('item', item);
    fixture.componentRef.setInput('variant', variant);
    fixture.componentRef.setInput('priority', priority);
    fixture.detectChanges();
    return (fixture.nativeElement as HTMLElement).querySelector('.tile__img') as HTMLImageElement;
  };

  it('should render the API rectangular backdrop when the card is the 16:9 one', () => {
    const img = render(airing({ poster: { kind: 'poster', role: 'primary', source: 'epg_program_image', url: POSTER }, backdrop: { kind: 'backdrop', role: 'fallback', source: 'tmdb_backdrop', url: BACKDROP } }));

    expect(img.getAttribute('src')).toBe(BACKDROP);
  });

  it('uses a card-sized TMDB original for backdrops and posters', () => {
    const original = 'https://image.tmdb.org/t/p/original/';
    const item = airing({
      poster: { kind: 'poster', role: 'primary', source: 'epg_program_image', url: original + 'poster.jpg' },
      backdrop: { kind: 'backdrop', role: 'fallback', source: 'tmdb_backdrop', url: original + 'backdrop.jpg' },
    });

    expect(render(item).getAttribute('src')).toBe('https://image.tmdb.org/t/p/w780/backdrop.jpg');
    expect(render(item, 'poster').getAttribute('src')).toBe('https://image.tmdb.org/t/p/w500/poster.jpg');
  });

  it('should keep the poster when the API has no rectangular backdrop', () => {
    const img = render(airing({ poster: { kind: 'poster', role: 'primary', source: 'epg_program_image', url: POSTER } }));

    expect(img.getAttribute('src')).toBe(POSTER);
  });

  it('should keep the poster on catalogue cards even when a backdrop exists', () => {
    const img = render(airing({ poster: { kind: 'poster', role: 'primary', source: 'epg_program_image', url: POSTER }, backdrop: { kind: 'backdrop', role: 'fallback', source: 'tmdb_backdrop', url: BACKDROP } }), 'poster');

    expect(img.getAttribute('src')).toBe(POSTER);
  });

  it('names the title in the alt text and reserves the card aspect ratio', () => {
    const item = airing({ poster: { kind: 'poster', role: 'primary', source: 'epg_program_image', url: POSTER } });

    const poster = render(item, 'poster');
    const tv = render(item);

    expect(poster.getAttribute('alt')).toBe('Cartel de Mañaneros 360');
    expect([poster.getAttribute('width'), poster.getAttribute('height')]).toEqual(['500', '750']);
    expect(tv.getAttribute('alt')).toBe('Imagen de Mañaneros 360');
    expect([tv.getAttribute('width'), tv.getAttribute('height')]).toEqual(['780', '439']);
  });

  it('loads only the priority card eagerly with high fetch priority', () => {
    const item = airing({ poster: { kind: 'poster', role: 'primary', source: 'epg_program_image', url: POSTER } });

    const first = render(item, 'tv', true);
    const rest = render(item);

    expect(first.getAttribute('loading')).toBe('eager');
    expect(first.getAttribute('fetchpriority')).toBe('high');
    expect(rest.getAttribute('loading')).toBe('lazy');
    expect(rest.hasAttribute('fetchpriority')).toBeFalse();
  });
});
