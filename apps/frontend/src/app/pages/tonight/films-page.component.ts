import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { Subject, map, startWith, switchMap } from 'rxjs';
import { FilmDTO, FilmsDTO } from '../../api/models';
import { TvApiService } from '../../api/tv-api.service';
import { FaqItem, FaqSectionComponent } from '../../components/faq-section/faq-section.component';
import { PanelNavComponent } from '../../components/panel-nav/panel-nav.component';
import { PanelShellComponent } from '../../components/panel-shell/panel-shell.component';
import { APP_PATHS } from '../../config/route-map';
import { TV_SECTION_LINKS } from '../../config/tv-section-nav';
import { MetaService } from '../../services/meta.service';
import { generateBreadcrumbSchema, generateItemListSchema, serializeJsonLd } from '../../utils/utils';
import { ProgrammeCardComponent } from './programme-card.component';
import { BASE_URL, PageState, dayText, factsLine, hhmm, markWithoutContent, pageState, ratingText, sentence } from './tonight-page.utils';

/** F1: the films of tonight, or (with a `:date`) of one day from today to the end of the schedule. */
@Component({
  selector: 'app-films-page',
  standalone: true,
  imports: [RouterModule, PanelShellComponent, PanelNavComponent, FaqSectionComponent, ProgrammeCardComponent],
  templateUrl: './films-page.component.html',
  styleUrls: ['../content-page/content-page.component.scss', './tonight-page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FilmsPageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(TvApiService);
  private readonly meta = inject(MetaService);
  private readonly sanitizer = inject(DomSanitizer);

  readonly appPaths = APP_PATHS;
  readonly sideLinks = TV_SECTION_LINKS;
  readonly hhmm = hhmm;
  readonly dayText = dayText;
  readonly factsLine = factsLine;
  readonly contextOpen = signal(false);

  private readonly reload = new Subject<void>();
  private readonly state = toSignal(
    this.route.paramMap.pipe(
      switchMap((params) => this.reload.pipe(startWith(undefined), map(() => params.get('date') || undefined))),
      switchMap((date) => pageState(this.api.getFilms(date)))
    ),
    { initialValue: { status: 'loading' } as PageState<FilmsDTO> }
  );
  readonly status = computed(() => this.state().status);
  readonly view = computed(() => this.state().data);
  private readonly films = computed(() => [...(this.view()?.films || [])].sort((a, b) => a.airings[0].start.localeCompare(b.airings[0].start)));
  readonly featured = computed(() => this.films().filter((film) => film.featured).sort((a, b) => (b.facts?.rating || 0) - (a.facts?.rating || 0)));
  readonly free = computed(() => this.films().filter((film) => film.free));
  readonly pay = computed(() => this.films().filter((film) => !film.free));

  readonly path = computed(() => (this.view()?.night === false ? `${APP_PATHS.movies}/${this.view()!.date}` : APP_PATHS.moviesTonight));
  /** "esta noche" or "el jueves 10 de diciembre". */
  readonly when = computed(() => (this.view()?.night === false ? `el ${dayText(this.view()!.date)}` : 'esta noche'));
  readonly crumb = computed(() => (this.view()?.night === false ? dayText(this.view()!.date) : 'Esta noche'));
  readonly h1 = computed(() => (this.view()?.night === false ? `Películas en TV ${this.when()}` : 'Películas esta noche en TV'));
  readonly intro = computed(() => {
    const view = this.view();
    if (!view) return '';
    const total = `${view.films.length} ${view.films.length === 1 ? 'película' : 'películas'}`;
    const free = this.free().length ? `, ${this.free().length} en abierto` : '';
    const start = view.night ? `Esta noche, ${dayText(view.date)}, hay ${total} en la tele${free}` : `La tele emite ${total} ${this.when()}${free}`;
    return `${start}: ${sentence(this.picks().slice(0, 3).map((film) => this.mention(film)))}${view.films.length > 3 ? ', entre otras' : ''}.`;
  });

  readonly faq = computed<FaqItem[]>(() => {
    const view = this.view();
    if (!view) return [];
    const when = this.when();
    const best = this.featured().slice(0, 3);
    return [
      {
        question: view.night ? '¿Qué películas ponen esta noche en la tele?' : `¿Qué películas echan en la tele ${when}?`,
        answer: `${sentence(this.picks().slice(0, 6).map((film) => this.mention(film)))}.`,
      },
      ...(this.free().length
        ? [{ question: `¿Qué películas se pueden ver gratis ${when}?`, answer: `En canales en abierto: ${sentence(this.free().slice(0, 6).map((film) => this.mention(film)))}.` }]
        : []),
      ...(best.length
        ? [{ question: `¿Cuáles son las películas mejor valoradas ${when}?`, answer: `Según los usuarios de TMDB, ${sentence(best.map((film) => `«${film.title}» (${ratingText(film.facts!.rating!)})`))}.` }]
        : []),
    ];
  });

  readonly structuredData = computed<SafeHtml | null>(() => {
    if (!this.view()) return null;
    const films = [...this.featured(), ...this.free(), ...this.pay()].map((film) => ({ title: film.title, detailPath: film.path, image: film.image }));
    const crumbs = [{ name: 'Inicio', url: '/' }, { name: 'Películas en TV', url: APP_PATHS.movies }, { name: this.crumb(), url: this.path() }];
    const schemas = [generateBreadcrumbSchema(crumbs, BASE_URL), generateItemListSchema(films, this.h1(), BASE_URL)];
    return this.sanitizer.bypassSecurityTrustHtml(
      schemas.filter(Boolean).map((schema) => `<script type="application/ld+json">${serializeJsonLd(schema)}</script>`).join('')
    );
  });

  constructor() {
    effect(() => {
      const state = this.state();
      if (state.status === 'missing' || state.status === 'error') {
        markWithoutContent(this.meta, state.status, 'Películas en TV no disponibles | Guía TV');
      } else if (state.status === 'ready') {
        this.meta.setMetaTags({
          title: state.data.night ? 'Películas esta noche en TV: canales y horarios | Guía TV' : `${this.h1()}: canales y horarios`,
          description: this.intro(),
          canonicalUrl: this.path(),
          image: this.featured()[0]?.image,
        });
      }
    });
  }

  retry(): void {
    this.reload.next();
  }

  airings(film: FilmDTO): Array<{ time: string; channel: string; channelPath: string }> {
    return film.airings.slice(0, 4).map((a) => ({ time: hhmm(a.start), channel: a.channel, channelPath: a.channelPath }));
  }

  /** What the texts name first: free-to-air films tonight; the best rated ones of a whole day (its first films air at dawn). */
  private picks(): FilmDTO[] {
    const picks = [...new Set(this.view()!.night ? [...this.free(), ...this.featured()] : [...this.featured(), ...this.free()])];
    return picks.length ? picks : this.films();
  }

  private mention(film: FilmDTO): string {
    const airing = film.airings.find((a) => a.free) || film.airings[0];
    return `«${film.title}» en ${airing.channel} (${hhmm(airing.start)})`;
  }
}
