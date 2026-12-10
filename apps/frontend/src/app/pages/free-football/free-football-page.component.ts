import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { RouterModule } from '@angular/router';
import { Subject, startWith, switchMap } from 'rxjs';
import { FreeFootballDTO, FreeMatchDTO } from '../../api/models';
import { TvApiService } from '../../api/tv-api.service';
import { FaqItem, FaqSectionComponent } from '../../components/faq-section/faq-section.component';
import { PanelNavComponent, PanelNavLink } from '../../components/panel-nav/panel-nav.component';
import { PanelShellComponent } from '../../components/panel-shell/panel-shell.component';
import { PORTAL_ICON_PATHS } from '../../config/portal-navigation.config';
import { APP_PATHS } from '../../config/route-map';
import { MetaService } from '../../services/meta.service';
import { generateBreadcrumbSchema, serializeJsonLd } from '../../utils/utils';
import { BASE_URL, PageState, dayText, hhmm, pageState, sentence } from '../tonight/tonight-page.utils';
import { FreeFootballTableComponent, channelText } from './free-football-table.component';

const TITLE = 'Fútbol en abierto hoy: partidos gratis en TV | Guía TV';
const WHEN = ['Hoy', 'Mañana', 'Pasado mañana'];

/** F4: /deportes/futbol/en-abierto, the matches on free-to-air channels today and the next two days. */
@Component({
  selector: 'app-free-football-page',
  standalone: true,
  imports: [RouterModule, PanelShellComponent, PanelNavComponent, FaqSectionComponent, FreeFootballTableComponent],
  templateUrl: './free-football-page.component.html',
  styleUrls: ['../content-page/content-page.component.scss', '../tonight/tonight-page.scss', '../tv-report/tv-report-page.scss', './free-football-page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FreeFootballPageComponent {
  private readonly api = inject(TvApiService);
  private readonly sanitizer = inject(DomSanitizer);

  readonly appPaths = APP_PATHS;
  readonly channelText = channelText;
  readonly sentence = sentence;
  readonly contextOpen = signal(false);
  readonly sideLinks: PanelNavLink[] = [
    { label: 'Fútbol hoy', path: APP_PATHS.football, iconPath: PORTAL_ICON_PATHS.sports, exact: true },
    { label: 'En abierto', path: APP_PATHS.freeFootball, iconPath: PORTAL_ICON_PATHS.play },
    { label: 'Partidos', path: `${APP_PATHS.football}/partidos`, iconPath: PORTAL_ICON_PATHS.calendar },
    { label: 'En directo', path: `${APP_PATHS.football}/en-directo`, iconPath: PORTAL_ICON_PATHS.clock },
  ];

  private readonly reload = new Subject<void>();
  private readonly state = toSignal(this.reload.pipe(startWith(undefined), switchMap(() => pageState(this.api.getFreeFootball()))), {
    initialValue: { status: 'loading' } as PageState<FreeFootballDTO>,
  });
  readonly status = computed(() => this.state().status);
  readonly view = computed(() => this.state().data);
  readonly days = computed(() => (this.view()?.days || []).map((day, i) => ({ ...day, when: WHEN[i], caption: `${WHEN[i]}, ${dayText(day.date)}` })));
  private readonly total = computed(() => this.days().reduce((sum, day) => sum + day.matches.length, 0));

  readonly intro = computed(() => {
    const [today, ...next] = this.days();
    if (!today) return '';
    const now = today.matches.length
      ? `Fútbol gratis en la tele hoy, ${dayText(today.date)}: ${this.mentions(today.matches)}.`
      : `Hoy, ${dayText(today.date)}, las guías no anuncian ningún partido de fútbol en abierto.`;
    const first = next.find((day) => day.matches.length);
    return first ? `${now} ${first.when}, ${this.mentions(first.matches)}.` : now;
  });

  readonly faq = computed<FaqItem[]>(() => {
    const view = this.view();
    if (!view) return [];
    const national = view.channels.filter(({ channel }) => channel.scope === 'national');
    return [
      { question: '¿Qué partidos de fútbol dan hoy en abierto?', answer: this.intro() },
      ...(national.length
        ? [{
            question: '¿Qué canales nacionales dan fútbol gratis?',
            answer: `En los últimos ${view.recentDays} días anunciaron partidos ${sentence(national.map(({ channel, matches }) => `${channel.name} (${matches})`))}.`,
          }]
        : []),
      {
        question: '¿Por qué no veo aquí un partido?',
        answer: 'Porque se emite en un canal de pago, porque es una repetición o porque la guía de su canal aún no lo anuncia. Solo contamos la primera emisión de cada partido.',
      },
    ];
  });

  readonly structuredData = computed<SafeHtml | null>(() => {
    const crumbs = [{ name: 'Inicio', url: '/' }, { name: 'Fútbol', url: APP_PATHS.football }, { name: 'En abierto', url: APP_PATHS.freeFootball }];
    return this.view()
      ? this.sanitizer.bypassSecurityTrustHtml(`<script type="application/ld+json">${serializeJsonLd(generateBreadcrumbSchema(crumbs, BASE_URL))}</script>`)
      : null;
  });

  /** Tall enough for the matches of a usual weekend; the frame scrolls beyond that. */
  readonly embedCode = `<iframe src="${BASE_URL}${APP_PATHS.embedFreeFootball}" width="100%" height="480" style="border:0" title="Fútbol en abierto en TV" loading="lazy"></iframe>
<p>Fuente: <a href="${BASE_URL}${APP_PATHS.freeFootball}" rel="nofollow">Guía Programación TV</a></p>`;

  constructor() {
    const meta = inject(MetaService);
    effect(() => {
      const { status } = this.state();
      if (status === 'missing' || status === 'error') meta.markUnavailable(TITLE);
      else if (status === 'ready') meta.setMetaTags({ title: TITLE, description: this.description(), canonicalUrl: APP_PATHS.freeFootball });
    });
  }

  retry(): void {
    this.reload.next();
  }

  private description(): string {
    const total = this.total();
    const count = total ? `${total} ${total === 1 ? 'partido' : 'partidos'} de fútbol en abierto entre hoy y pasado mañana` : 'Fútbol en abierto hoy, mañana y pasado mañana';
    return `${count}: hora, competición y canal de la TDT nacional o autonómica que lo da gratis.`;
  }

  private mentions(matches: FreeMatchDTO[]): string {
    const named = matches.slice(0, 3).map((match) => `el ${match.home} - ${match.away} en ${channelText(match.channels[0])} (${hhmm(match.start)})`);
    const rest = matches.length - named.length;
    return sentence(rest ? [...named, `${rest} más`] : named);
  }
}
