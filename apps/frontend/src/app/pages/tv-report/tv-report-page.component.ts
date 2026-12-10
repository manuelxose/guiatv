import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { map } from 'rxjs';
import { PanelNavComponent } from '../../components/panel-nav/panel-nav.component';
import { PanelShellComponent } from '../../components/panel-shell/panel-shell.component';
import { APP_PATHS } from '../../config/route-map';
import { TV_SECTION_LINKS } from '../../config/tv-section-nav';
import { MetaService } from '../../services/meta.service';
import { generateBreadcrumbSchema, serializeJsonLd } from '../../utils/utils';
import { BASE_URL, markWithoutContent, sentence } from '../tonight/tonight-page.utils';
import { TV_REPORTS } from './tv-reports';

const number = (value: number): string => new Intl.NumberFormat('es-ES', { useGrouping: 'always' } as Intl.NumberFormatOptions).format(value);
const dateText = (date: string, options: Intl.DateTimeFormatOptions): string =>
  new Intl.DateTimeFormat('es-ES', { ...options, timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`));

/** F4: "Lo más programado en la TDT", one closed month of the national channels. */
@Component({
  selector: 'app-tv-report-page',
  standalone: true,
  imports: [RouterModule, PanelShellComponent, PanelNavComponent],
  templateUrl: './tv-report-page.component.html',
  styleUrls: ['../content-page/content-page.component.scss', './tv-report-page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TvReportPageComponent {
  private readonly meta = inject(MetaService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly month = toSignal(inject(ActivatedRoute).paramMap.pipe(map((params) => params.get('month'))));

  readonly appPaths = APP_PATHS;
  readonly sideLinks = TV_SECTION_LINKS;
  readonly number = number;
  readonly contextOpen = signal(false);

  private readonly entry = computed(() => TV_REPORTS.find(({ report }) => report.month === this.month()));
  readonly report = computed(() => this.entry()?.report);
  readonly gaps = computed(() => this.entry()?.gaps);
  readonly path = computed(() => `/informes/tdt/${this.month()}`);
  readonly csv = computed(() => `/assets/informes/tdt-${this.month()}.csv`);
  /** "noviembre de 2026" */
  readonly monthText = computed(() => dateText(`${this.month()}-01`, { month: 'long', year: 'numeric' }));
  readonly publishedText = computed(() => dateText(this.entry()!.published, { day: 'numeric', month: 'long', year: 'numeric' }));
  readonly h1 = computed(() => `Lo más programado en la TDT en ${this.monthText()}`);

  readonly lists = computed(() => {
    const r = this.report()!;
    return [
      { id: 'series', title: 'Las series con más pases', rows: r.series },
      { id: 'programas', title: 'Los programas y documentales con más pases', rows: r.shows },
      { id: 'infantil', title: 'Lo más repetido en infantil', rows: r.kids },
      { id: 'peliculas', title: 'Las películas con más pases', rows: r.topFilms },
    ].filter((list) => list.rows.length);
  });
  /** The channels that give most of their schedule to one title come first. */
  readonly channels = computed(() => [...this.report()!.channels].sort((a, b) => b.top.percent - a.top.percent));

  readonly intro = computed(() => {
    const { series } = this.report()!;
    const longest = series.reduce((a, b) => (b.hours > a.hours ? b : a));
    const [first, second] = series;
    // The guides miss a few hours a month, so a gap this small is not a first place.
    const tied = first.airings - second.airings < first.airings * 0.05;
    return `«${longest.title}» fue la serie que más horas ocupó en la TDT nacional en ${this.monthText()}: ${number(longest.hours)} horas en ${sentence(longest.channels)}. `
      + (tied
        ? `Por número de pases, «${first.title}» (${number(first.airings)}) y «${second.title}» (${number(second.airings)}) están prácticamente empatadas.`
        : `Por número de pases, la primera es «${first.title}» (${number(first.airings)}), por delante de «${second.title}» (${number(second.airings)}).`);
  });
  readonly channelIntro = computed(() => {
    const [a, b, c] = this.channels();
    return `${a.name} dedicó el ${a.top.percent} % de sus horas programadas a «${a.top.title}». Le siguen ${b.name}, con «${b.top.title}» (${b.top.percent} %), `
      + `y ${c.name}, con «${c.top.title}» (${c.top.percent} %).`;
  });

  readonly structuredData = computed<SafeHtml | null>(() => {
    const entry = this.entry();
    if (!entry) return null;
    const url = `${BASE_URL}${this.path()}`;
    const publisher = { '@id': `${BASE_URL}/#organization` };
    const lastDay = new Date(Date.UTC(+entry.report.month.slice(0, 4), +entry.report.month.slice(5), 0)).toISOString().slice(0, 10);
    const dataset = {
      '@context': 'https://schema.org', '@type': 'Dataset', '@id': `${url}#dataset`, url, name: this.h1(), description: this.intro(),
      inLanguage: 'es-ES', isAccessibleForFree: true, creator: publisher, publisher, datePublished: entry.published,
      temporalCoverage: `${entry.report.month}-01/${lastDay}`, spatialCoverage: 'España',
      variableMeasured: ['Pases programados', 'Horas programadas'], measurementTechnique: `${BASE_URL}/metodologia#informes`,
      distribution: { '@type': 'DataDownload', encodingFormat: 'text/csv', contentUrl: `${BASE_URL}${this.csv()}` },
    };
    const crumbs = generateBreadcrumbSchema([{ name: 'Inicio', url: '/' }, { name: this.h1(), url: this.path() }], BASE_URL);
    return this.sanitizer.bypassSecurityTrustHtml(
      [dataset, crumbs].map((schema) => `<script type="application/ld+json">${serializeJsonLd(schema)}</script>`).join('')
    );
  });

  constructor() {
    effect(() => {
      if (!this.report()) return markWithoutContent(this.meta, 'missing', 'Informe no disponible | Guía TV');
      this.meta.setMetaTags({ title: `${this.h1()} | Guía TV`, description: this.intro(), canonicalUrl: this.path() });
    });
  }
}
