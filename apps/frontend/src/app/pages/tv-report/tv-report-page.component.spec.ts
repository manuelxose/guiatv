import { Component, input, model } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { PanelNavComponent } from '../../components/panel-nav/panel-nav.component';
import { PanelShellComponent } from '../../components/panel-shell/panel-shell.component';
import { APP_PATHS } from '../../config/route-map';
import { MetaService } from '../../services/meta.service';
import { TvReportPageComponent } from './tv-report-page.component';
import { TV_REPORTS } from './tv-reports';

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

function render(month: string) {
  const meta = jasmine.createSpyObj<MetaService>('MetaService', ['setMetaTags', 'markUnavailable']);
  TestBed.configureTestingModule({
    imports: [TvReportPageComponent],
    providers: [provideRouter([]), { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ month })) } }, { provide: MetaService, useValue: meta }],
  }).overrideComponent(TvReportPageComponent, { remove: { imports: [PanelShellComponent, PanelNavComponent] }, add: { imports: [ShellStub, NavStub] } });
  const fixture = TestBed.createComponent(TvReportPageComponent);
  fixture.detectChanges();
  const host: HTMLElement = fixture.nativeElement;
  const schemas = Array.from(host.querySelectorAll('script[type="application/ld+json"]')).map((script) => JSON.parse(script.textContent || '{}'));
  return { host, schemas, text: host.textContent!.replace(/\s+/g, ' '), tags: () => meta.setMetaTags.calls.mostRecent().args[0] };
}

describe('TvReportPageComponent', () => {
  it('should open with the series that fills most hours and call a one-airing gap a tie', () => {
    const { host, text, tags } = render('2026-11');

    expect(host.querySelector('h1')?.textContent).toBe('Lo más programado en la TDT en noviembre de 2026');
    expect(text).toContain('«La que se avecina» fue la serie que más horas ocupó en la TDT nacional en noviembre de 2026: 417 horas en Factoría de Ficción y Telecinco.');
    expect(text).toContain('«La que se avecina» (238) y «Big Bang» (237) están prácticamente empatadas');
    expect(tags()).toEqual(jasmine.objectContaining({ canonicalUrl: '/informes/tdt/2026-11' }));
  });

  it('should list every ranked title and channel, and link only titles with a page', () => {
    const { host } = render('2026-11');
    const { report } = TV_REPORTS[0];

    const rows = report.series.length + report.shows.length + report.kids.length + report.topFilms.length + report.channels.length;
    expect(host.querySelectorAll('tbody tr').length).toBe(rows);
    expect(host.querySelector('a[href="/series/big-bang"]')).not.toBeNull();
    expect(Array.from(host.querySelectorAll('tbody th')).find((th) => th.textContent?.startsWith('Bones'))?.querySelector('a')).toBeNull();
  });

  it('should say what the figures do not cover and where the method is', () => {
    const { host, text } = render('2026-11');

    expect(text).toContain('no lo que se emitió finalmente ni la audiencia');
    expect(text).toContain('falta parte de la madrugada de los días 1, 2 y 11');
    expect(host.querySelector('a[href="/metodologia#informes"]')).not.toBeNull();
  });

  it('should describe the dataset and its CSV', () => {
    const { host, schemas } = render('2026-11');
    const dataset = schemas.find((schema) => schema['@type'] === 'Dataset');

    expect(dataset.temporalCoverage).toBe('2026-11-01/2026-11-30');
    expect(dataset.distribution.contentUrl).toBe('https://guiaprogramaciontv.com/assets/informes/tdt-2026-11.csv');
    expect(host.querySelector('a[download]')?.getAttribute('href')).toBe('/assets/informes/tdt-2026-11.csv');
  });

  it('should answer 404 for a month without a report', () => {
    const { host, tags } = render('2026-10');

    expect(tags()).toEqual(jasmine.objectContaining({ httpStatus: 404, canonicalUrl: null }));
    expect(host.querySelector(`a[href="${APP_PATHS.latestTvReport}"]`)).not.toBeNull();
  });

  it('should keep the shared link on the newest report', () => {
    expect(APP_PATHS.latestTvReport).toBe(`/informes/tdt/${TV_REPORTS[0].report.month}`);
  });
});
