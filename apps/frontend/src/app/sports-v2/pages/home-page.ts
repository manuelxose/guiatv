import { FOOTBALL_NEWS_PATH } from '../shell/nav-items';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { APP_PATHS } from '../../config/route-map';
import { generateFootballMatchSchema } from '../../features/football/football-seo';
import { MetaService } from '../../services/meta.service';
import { FootballData } from '../data/football-data';
import { dayText } from '../../pages/tonight/tonight-page.utils';
import { OnTvAccess, OnTvDay, filterOnTv, nextDay, onTvSections } from '../domain/on-tv';
import { sv2Link } from '../sports-v2.paths';
import { SportsStore } from '../state/sports-store';
import { Sv2ArticleCardComponent } from '../ui/article-card';
import { Sv2CompetitionCardComponent } from '../ui/competition-card';
import { Sv2FollowButtonComponent } from '../ui/follow-button';
import { Sv2OnTvListComponent } from '../ui/on-tv-list';
import { Sv2SectionHeaderComponent } from '../ui/section-header';
import { Sv2EmptyStateComponent, Sv2ErrorStateComponent, Sv2LoadingSkeletonComponent } from '../ui/states';
import { Sv2TeamIdentityComponent } from '../ui/team-identity';
import { Sv2MatchGridComponent } from './match-grid';
import { Sv2MatchListComponent } from './match-list';
import { SPORTS_SITE_URL, useSeo } from './seo';

const TITLE = 'Partidos de fútbol hoy en TV: hora y canal';

/** Football home: the matches of the next days with their channels, then live now, my teams, favourites, recent results, news. */
@Component({
  selector: 'app-sv2-home-page',
  standalone: true,
  imports: [RouterLink, Sv2SectionHeaderComponent, Sv2OnTvListComponent, Sv2MatchGridComponent, Sv2MatchListComponent, Sv2CompetitionCardComponent, Sv2ArticleCardComponent, Sv2FollowButtonComponent, Sv2TeamIdentityComponent, Sv2EmptyStateComponent, Sv2LoadingSkeletonComponent, Sv2ErrorStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <header>
      <h1>{{ heading() }}</h1>
      @if (intro()) { <p>{{ intro() }}</p> }
      <p><a [routerLink]="freeFootball">Solo los partidos en abierto, también en canales autonómicos</a></p>
    </header>

    @if (onTv(); as week) {
      @if (nextDay(week)) {
        <div class="filters" role="group" aria-label="Filtrar los partidos">
          @for (option of accessOptions; track option.value) {
            <button type="button" [attr.aria-pressed]="access() === option.value" (click)="access.set(option.value)">{{ option.label }}</button>
          }
          <select aria-label="Competición" (change)="competition.set($any($event.target).value)">
            <option value="">Todas las competiciones</option>
            @for (name of competitionNames(); track name) { <option [value]="name">{{ name }}</option> }
          </select>
        </div>
      }
      @if (!week[0]?.matches?.length) { <app-sv2-empty-state title="Hoy no hay partidos anunciados" [hint]="emptyHint()" /> }
      @for (section of sections(); track section.title) {
        <section>
          <app-sv2-section-header [title]="section.title" linkLabel="Calendario" [link]="fixtures" />
          @for (day of section.days; track day.date) {
            @if (section.title !== 'Hoy') { <h3>{{ dayText(day.date) }}</h3> }
            <app-sv2-on-tv-list [matches]="day.matches" [noChannel]="day.date <= (week[1]?.date ?? '') ? 'Sin canal en la guía' : 'Canal por confirmar'" />
          }
        </section>
      } @empty {
        @if (nextDay(week)) { <p role="status">Ningún partido con estos filtros.</p> }
      }
    } @else if (onTvFailed()) {
      <app-sv2-error-state (retry)="loadOnTv()" />
    } @else {
      <app-sv2-loading-skeleton [count]="6" />
    }

    @switch (store.loadState()) {
      @case ('error') { <app-sv2-error-state (retry)="store.retry()" /> }
      @case ('ready') {
        @if (store.featuredLive().length) {
        <section>
          <app-sv2-section-header title="En vivo ahora" linkLabel="Ver todos" [link]="live" />
          <app-sv2-match-grid [matches]="store.featuredLive()" layout="row" />
        </section>
        }

        <section>
          <app-sv2-section-header title="Mis equipos" linkLabel="Mi fútbol" [link]="following" />
          @if (store.followedTeams().length) {
            <ul class="chips">
              @for (t of store.followedTeams(); track t.slug) {
                <li><a [routerLink]="team(t.slug)"><app-sv2-team-identity [team]="t" /></a></li>
              }
            </ul>
            <app-sv2-match-list [matches]="myNext()" grouping="day" [headingLevel]="3" emptyTitle="Tus equipos no tienen partidos próximos" />
          } @else {
            <app-sv2-empty-state title="Sigue a tus equipos" hint="Verás aquí sus partidos, resultados y noticias. Se guardan en este dispositivo, sin crear cuenta." />
            @if (store.suggestedTeams().length) {
              <ul class="suggest" aria-label="Equipos sugeridos">
                @for (t of store.suggestedTeams(); track t.slug) {
                  <li>
                    <a [routerLink]="team(t.slug)"><app-sv2-team-identity [team]="t" /></a>
                    <app-sv2-follow-button [following]="false" [subject]="t.name" (followToggle)="store.toggleTeam(t.slug)" />
                  </li>
                }
              </ul>
            }
          }
        </section>

        <section>
          <app-sv2-section-header [title]="store.favoriteCompetitions().length ? 'Competiciones favoritas' : 'Competiciones'" linkLabel="Ver todas" [link]="competitions" />
          @if (store.favoriteCompetitions().length) {
            <div class="comps">@for (c of store.favoriteCompetitions(); track c.slug) { <app-sv2-competition-card [competition]="c" /> }</div>
          } @else {
            <app-sv2-empty-state title="Aún no tienes competiciones favoritas" hint="Márcalas desde su página y las tendrás siempre a mano." actionLabel="Explorar competiciones" [actionLink]="competitions" />
          }
        </section>

        <section>
          <app-sv2-section-header title="Resultados recientes" linkLabel="Todos los resultados" [link]="results" />
          <app-sv2-match-list [matches]="store.recentResults().slice(0, 5)" grouping="day" [headingLevel]="3" emptyTitle="Aún no hay resultados" />
        </section>

        <section>
          <app-sv2-section-header [title]="store.personalizedNews().length ? 'Noticias para ti' : 'Noticias destacadas'" linkLabel="Más noticias" [link]="news" />
          @if (articles().length) {
            <div class="news">@for (n of articles(); track n.slug) { <app-sv2-article-card [item]="n" /> }</div>
          } @else {
            <app-sv2-empty-state title="Todavía no hay noticias" />
          }
        </section>
      }
      @default { <app-sv2-loading-skeleton [count]="4" /> }
    }
  `,
  styles: `
    :host { display: grid; grid-template-columns: minmax(0, 1fr); gap: 28px; align-content: start; }
    section { min-width: 0; }
    h1 { margin: 0 0 8px; font-weight: 700; font-size: var(--sv2-fs-xl, 1.5rem); line-height: 1.2; }
    header p { margin: 0 0 6px; font-size: var(--sv2-fs-sm); color: var(--sv2-text-muted); }
    header a { color: var(--sv2-text); text-decoration: underline; }
    h3 { margin: 12px 0 0; font-size: var(--sv2-fs-sm); color: var(--sv2-text-muted); }
    h3::first-letter { text-transform: uppercase; }
    .filters { display: flex; flex-wrap: wrap; gap: 8px; }
    .filters button, .filters select { min-height: 40px; max-width: 100%; padding: 0 14px; border: 1px solid var(--sv2-border); border-radius: 999px; background: var(--sv2-surface-2); color: var(--sv2-text); font: inherit; font-size: var(--sv2-fs-sm); cursor: pointer; }
    .filters button[aria-pressed='true'] { border-color: var(--sv2-accent); background: var(--sv2-surface-3); font-weight: 700; }
    .filters :focus-visible { outline: 2px solid var(--sv2-focus); outline-offset: 2px; }
    .comps { display: grid; gap: 12px; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); }
    .news { display: grid; gap: 16px; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); }
    ul { list-style: none; margin: 0; padding: 0; }
    .chips { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
    .chips a { display: flex; align-items: center; min-height: 48px; padding: 0 16px 0 8px; border-radius: 999px; background: var(--sv2-surface-2); color: var(--sv2-text); text-decoration: none; }
    .chips a:hover { background: var(--sv2-surface-3); }
    .chips a:focus-visible { outline: 2px solid var(--sv2-focus); outline-offset: 2px; }
    .suggest { display: grid; gap: 8px; margin-top: 12px; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); }
    .suggest li { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 8px 12px; border-radius: var(--sv2-r-md); background: var(--sv2-surface-2); border: 1px solid var(--sv2-border); }
    .suggest a { display: flex; min-width: 0; color: var(--sv2-text); text-decoration: none; }
    .suggest a:focus-visible { outline: 2px solid var(--sv2-focus); outline-offset: 2px; border-radius: 6px; }
  `,
})
export class Sv2HomePageComponent {
  protected readonly store = inject(SportsStore);
  private readonly data = inject(FootballData);
  protected readonly freeFootball = APP_PATHS.freeFootball;
  protected readonly dayText = dayText;
  protected readonly nextDay = nextDay;
  protected readonly accessOptions: ReadonlyArray<{ value: OnTvAccess; label: string }> = [{ value: 'all', label: 'Todos' }, { value: 'free', label: 'En abierto' }, { value: 'pay', label: 'De pago' }];

  protected readonly onTv = signal<readonly OnTvDay[] | null>(null);
  protected readonly onTvFailed = signal(false);
  protected readonly access = signal<OnTvAccess>('all');
  protected readonly competition = signal('');

  private readonly shown = computed(() => onTvSections(this.onTv() ?? []));
  protected readonly sections = computed(() => this.shown()
    .map((section) => ({ ...section, days: section.days.map((day) => ({ ...day, matches: filterOnTv(day.matches, this.access(), this.competition()) })).filter((day) => day.matches.length) }))
    .filter((section) => section.days.length));
  private readonly shownMatches = computed(() => this.shown().flatMap((section) => section.days.flatMap((day) => day.matches)));
  protected readonly competitionNames = computed(() => [...new Set(this.shownMatches().map((match) => match.competition))].sort((a, b) => a.localeCompare(b, 'es')));
  private readonly today = computed(() => this.onTv()?.[0]?.date ?? this.store.today());
  protected readonly heading = computed(() => `Partidos de fútbol hoy en TV — ${dayText(this.today())}`);
  protected readonly intro = computed(() => {
    const matches = this.onTv()?.[0]?.matches ?? [];
    if (!matches.length) return '';
    const free = filterOnTv(matches, 'free', '').length;
    return `Hoy hay ${matches.length} ${matches.length === 1 ? 'partido' : 'partidos'} en la guía, ${free || 'ninguno'} en abierto. Hora peninsular; las repeticiones no cuentan.`;
  });
  protected readonly emptyHint = computed(() => {
    const next = nextDay(this.onTv() ?? []);
    return next ? `El próximo día con partidos es el ${dayText(next.date)}.` : 'Tampoco hay partidos anunciados en los próximos días. Consulta el calendario.';
  });

  protected readonly live = sv2Link('en-directo');
  protected readonly fixtures = sv2Link('partidos');
  protected readonly results = sv2Link('resultados');
  protected readonly competitions = sv2Link('competiciones');
  protected readonly news = [FOOTBALL_NEWS_PATH];
  protected readonly following = sv2Link('siguiendo');

  protected readonly myNext = computed(() => this.store.myMatches().filter((m) => m.status !== 'finished').slice(0, 4));
  protected readonly articles = computed(() => (this.store.personalizedNews().length ? this.store.personalizedNews() : this.store.news()).slice(0, 3));

  constructor() {
    const site = inject(SPORTS_SITE_URL);
    const meta = inject(MetaService);
    // Without the list the page is not this page: 503, so nobody caches or indexes it.
    effect(() => { if (this.onTvFailed()) meta.markUnavailable(TITLE); });
    useSeo(() => this.onTvFailed() ? null : {
      title: TITLE,
      segments: [],
      description: `Qué partidos de fútbol dan hoy, ${dayText(this.today())}, mañana y el fin de semana: hora, competición y canal, en abierto o de pago.`,
      jsonLd: this.shownMatches().map((match) => generateFootballMatchSchema({
        slug: match.slug, kickoffAt: match.start, status: 'scheduled', homeTeam: match.home, awayTeam: match.away,
        competition: { name: match.competition }, broadcasts: match.channels.map((channel) => ({ channelName: channel.name })),
      }, site)),
    });
    void this.loadOnTv();
  }

  protected async loadOnTv(): Promise<void> {
    this.onTvFailed.set(false);
    try {
      this.onTv.set(await this.data.onTv());
    } catch {
      this.onTvFailed.set(true);
    }
  }

  protected team(slug: string): string[] {
    return sv2Link('equipos', slug);
  }
}
