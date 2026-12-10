import { Component, Type, input, model } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Observable, of, throwError } from 'rxjs';
import { FreeFootballChannelDTO, FreeFootballDTO, FreeMatchDTO } from '../../api/models';
import { TvApiService } from '../../api/tv-api.service';
import { PanelNavComponent } from '../../components/panel-nav/panel-nav.component';
import { PanelShellComponent } from '../../components/panel-shell/panel-shell.component';
import { MetaService } from '../../services/meta.service';
import { EmbedFreeFootballComponent } from './embed-free-football.component';
import { FreeFootballPageComponent } from './free-football-page.component';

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

const gol: FreeFootballChannelDTO = { id: 'gol', name: 'GOL', path: '/canales/gol', scope: 'national' };
const aragon: FreeFootballChannelDTO = { id: 'aragon_tv', name: 'Aragón TV', path: '/canales/aragon-tv', scope: 'regional', region: 'Aragón' };
// Winter time: 21:00 in Madrid is 20:00Z.
const match = (home: string, away: string, start: string, channels = [gol]): FreeMatchDTO => ({ home, away, competition: 'LaLiga Hypermotion', start, live: false, channels });
const view = (today: FreeMatchDTO[], later: FreeMatchDTO[]): FreeFootballDTO => ({
  days: [{ date: '2026-12-10', matches: today }, { date: '2026-12-11', matches: [] }, { date: '2026-12-12', matches: later }],
  recentDays: 28,
  channels: [{ channel: gol, matches: 12, competitions: ['LaLiga Hypermotion', 'Copa de Alemania'] }],
});
const castilla = match('Real Madrid Castilla', 'Zaragoza', '2026-12-12T19:00:00.000Z', [aragon]);

function render(page: Type<unknown>, answer: Observable<unknown>) {
  const meta = jasmine.createSpyObj<MetaService>('MetaService', ['setMetaTags', 'markUnavailable']);
  TestBed.configureTestingModule({
    imports: [page],
    providers: [provideRouter([]), { provide: TvApiService, useValue: { getFreeFootball: () => answer } }, { provide: MetaService, useValue: meta }],
  });
  if (page === FreeFootballPageComponent) {
    TestBed.overrideComponent(page, { remove: { imports: [PanelShellComponent, PanelNavComponent] }, add: { imports: [ShellStub, NavStub] } });
  }
  const fixture = TestBed.createComponent(page);
  fixture.detectChanges();
  return { host: fixture.nativeElement as HTMLElement, meta };
}

describe('FreeFootballPageComponent', () => {
  it('says there is nothing today and names the next match', () => {
    const { host, meta } = render(FreeFootballPageComponent, of({ data: view([], [castilla]) }));

    expect(host.querySelector('.ct__intro p')!.textContent).toBe(
      'Hoy, jueves 10 de diciembre, las guías no anuncian ningún partido de fútbol en abierto. Pasado mañana, el Real Madrid Castilla - Zaragoza en Aragón TV (Aragón) (20:00).'
    );
    expect(host.querySelectorAll('app-free-football-table').length).toBe(1);
    expect(meta.setMetaTags.calls.mostRecent().args[0].canonicalUrl).toBe('/deportes/futbol/en-abierto');
    expect(meta.setMetaTags.calls.mostRecent().args[0].description).toContain('1 partido de fútbol en abierto');
  });

  it('names three matches of today, counts the rest and lists the channels', () => {
    const today = ['A', 'B', 'C', 'D'].map((home) => match(home, 'Z', '2026-12-10T20:00:00.000Z'));
    const { host } = render(FreeFootballPageComponent, of({ data: view(today, []) }));

    expect(host.querySelector('.ct__intro p')!.textContent).toContain('el C - Z en GOL (21:00) y 1 más.');
    expect(host.querySelector('.rp__table tbody')!.textContent).toContain('LaLiga Hypermotion y Copa de Alemania');
    expect(host.querySelector('app-embed-snippet pre')!.textContent).toContain('rel="nofollow"');
  });

  it('is unavailable, not empty, when the API fails', () => {
    const { host, meta } = render(FreeFootballPageComponent, throwError(() => new Error('[ApiClient] 500 @ x')));

    expect(meta.markUnavailable).toHaveBeenCalled();
    expect(host.querySelector('.ct__notice--error')).not.toBeNull();
  });
});

describe('EmbedFreeFootballComponent', () => {
  it('shows only the days with matches, and its links leave the frame', () => {
    const { host, meta } = render(EmbedFreeFootballComponent, of({ data: view([], [castilla]) }));

    expect(host.querySelectorAll('table').length).toBe(1);
    expect(Array.from(host.querySelectorAll('a')).every((a) => a.target === '_blank')).toBeTrue();
    expect(meta.setMetaTags.calls.mostRecent().args[0].robots).toBe('noindex, follow');
  });
});
