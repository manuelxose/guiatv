import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { ActivatedRoute, RouterModule } from '@angular/router';
import { Observable, Subject, map, startWith, switchMap } from 'rxjs';
import { ApiResponse, TonightChannelDTO, TonightChannelPageDTO, TonightDTO, TonightProgrammeDTO } from '../../api/models';
import { TvApiService } from '../../api/tv-api.service';
import { FaqItem, FaqSectionComponent } from '../../components/faq-section/faq-section.component';
import { PanelNavComponent } from '../../components/panel-nav/panel-nav.component';
import { PanelShellComponent } from '../../components/panel-shell/panel-shell.component';
import { APP_PATHS } from '../../config/route-map';
import { TV_SECTION_LINKS } from '../../config/tv-section-nav';
import { MetaService } from '../../services/meta.service';
import { generateBreadcrumbSchema, generateItemListSchema, serializeJsonLd } from '../../utils/utils';
import { EmbedSnippetComponent } from '../embed-page/embed-snippet.component';
import { ProgrammeCardComponent } from './programme-card.component';
import { BASE_URL, PageState, dayText, factsLine, hhmm, markWithoutContent, pageState, sentence } from './tonight-page.utils';

type ChannelMain = TonightChannelPageDTO['others'][number];
/** `channels` on `/programacion-tv/esta-noche`; `channel` and `others` on `/canales/<slug>/esta-noche`. */
type TonightView = Pick<TonightDTO, 'date'> & Partial<TonightDTO> & Partial<TonightChannelPageDTO>;

/** F1: "esta noche" on every national and regional channel, or (with an `:id`) on one national channel. */
@Component({
  selector: 'app-tonight-page',
  standalone: true,
  imports: [RouterModule, PanelShellComponent, PanelNavComponent, FaqSectionComponent, ProgrammeCardComponent, EmbedSnippetComponent],
  templateUrl: './tonight-page.component.html',
  styleUrls: ['../content-page/content-page.component.scss', './tonight-page.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TonightPageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(TvApiService);
  private readonly meta = inject(MetaService);
  private readonly sanitizer = inject(DomSanitizer);

  readonly appPaths = APP_PATHS;
  readonly sideLinks = TV_SECTION_LINKS;
  readonly hhmm = hhmm;
  readonly contextOpen = signal(false);

  private readonly reload = new Subject<void>();
  private readonly state = toSignal(
    this.route.paramMap.pipe(
      switchMap((params) => this.reload.pipe(startWith(undefined), map(() => params.get('id')))),
      switchMap((slug) => pageState<TonightView>((slug ? this.api.getTonightChannel(slug) : this.api.getTonight()) as Observable<ApiResponse<TonightView>>))
    ),
    { initialValue: { status: 'loading' } as PageState<TonightView> }
  );
  readonly status = computed(() => this.state().status);
  readonly view = computed(() => this.state().data);
  readonly channel = computed(() => this.view()?.channel);

  readonly national = computed(() => (this.view()?.channels || []).filter((c) => c.scope === 'national'));
  readonly regions = computed(() => {
    const groups = new Map<string, TonightChannelDTO[]>();
    for (const channel of this.view()?.channels || []) {
      const region = channel.region || 'Otras';
      if (channel.scope === 'regional') groups.set(region, [...(groups.get(region) || []), channel]);
    }
    return [...groups].map(([name, channels]) => ({ name, channels })).sort((a, b) => a.name.localeCompare(b.name, 'es'));
  });
  /** The main programme of every national channel; of the other ones on a channel's page. */
  readonly mains = computed<ChannelMain[]>(() => this.view()?.others ?? this.national());
  readonly mainsByTime = computed(() => [...this.mains()].sort((a, b) => a.main.start.localeCompare(b.main.start)));
  /** Films and series with verified TMDB data, best rated first. */
  readonly highlights = computed(() =>
    this.mains()
      .filter(({ main }) => main.facts)
      .sort((a, b) => (b.main.facts!.rating || 0) - (a.main.facts!.rating || 0))
      .slice(0, 6)
      .map(({ name, path, main }) => ({ main, airings: [{ time: hhmm(main.start), channel: name, channelPath: path }] }))
  );

  readonly h1 = computed(() => (this.channel() ? `Programación de ${this.channel()!.name} esta noche` : 'Programación de TV esta noche: qué echan en la tele'));
  readonly intro = computed(() => {
    const view = this.view();
    if (!view) return '';
    const tonight = `Esta noche, ${dayText(view.date)},`;
    if (!view.channel) return `${tonight} puedes ver ${this.list(this.national().slice(0, 5))}.`;
    const { name, main, items } = view.channel;
    const after = items.find((item) => item.start >= main.end);
    return `${tonight} ${name} emite «${main.title}» de ${hhmm(main.start)} a ${hhmm(main.end)}${after ? ` y después «${after.title}», a las ${hhmm(after.start)}` : ''}.`;
  });

  readonly faq = computed<FaqItem[]>(() => {
    const view = this.view();
    if (!view) return [];
    if (view.channel) {
      const { name, main, items } = view.channel;
      const others = this.mains().slice(0, 5);
      return [
        { question: `¿Qué echan esta noche en ${name}?`, answer: `${sentence(items.slice(0, 6).map((item) => `«${item.title}» (${hhmm(item.start)})`))}.` },
        { question: `¿A qué hora empieza «${main.title}» esta noche?`, answer: `Empieza a las ${hhmm(main.start)} y termina a las ${hhmm(main.end)} en ${name}, hora peninsular.` },
        ...(others.length ? [{ question: '¿Qué ponen esta noche en otros canales?', answer: `También puedes ver ${this.list(others)}.` }] : []),
      ];
    }
    const films = this.national().flatMap((c) => c.items.filter((item) => item.category === 'Cine').map((item) => `«${item.title}» en ${c.name} (${hhmm(item.start)})`));
    return [
      { question: '¿Qué echan esta noche en la tele?', answer: `${this.list(this.national().slice(0, 8))}.` },
      {
        question: '¿A qué hora empieza el prime time?',
        answer: `Cada cadena empieza su programa principal a una hora distinta. Esta noche, ${sentence(this.national().slice(0, 6).map((c) => `${c.name} a las ${hhmm(c.main.start)}`))}.`,
      },
      ...(films.length ? [{ question: '¿Qué películas ponen esta noche en la TDT?', answer: `${sentence(films.slice(0, 6))}.` }] : []),
    ];
  });

  readonly structuredData = computed<SafeHtml | null>(() => {
    const view = this.view();
    if (!view) return null;
    const channel = view.channel;
    // A programme without a page of its own is represented by its channel's evening.
    const entries = channel
      ? channel.items.map((item) => ({ title: item.title, detailPath: item.path, image: item.image }))
      : this.national().map(({ name, path, main }) => ({
          title: `${main.title} (${name})`,
          detailPath: main.path.startsWith('/contenido/') ? `${path}/esta-noche` : main.path,
          image: main.image,
        }));
    const crumbs = channel
      ? [{ name: 'Canales', url: APP_PATHS.channels }, { name: channel.name, url: channel.path }, { name: 'Esta noche', url: `${channel.path}/esta-noche` }]
      : [{ name: 'Programación TV', url: APP_PATHS.guide }, { name: 'Esta noche', url: APP_PATHS.tonight }];
    const schemas = [generateBreadcrumbSchema([{ name: 'Inicio', url: '/' }, ...crumbs], BASE_URL), generateItemListSchema(entries, this.h1(), BASE_URL)];
    return this.sanitizer.bypassSecurityTrustHtml(
      schemas.filter(Boolean).map((schema) => `<script type="application/ld+json">${serializeJsonLd(schema)}</script>`).join('')
    );
  });

  constructor() {
    effect(() => {
      const state = this.state();
      if (state.status === 'missing' || state.status === 'error') {
        markWithoutContent(this.meta, state.status, 'Programación de esta noche no disponible | Guía TV');
      } else if (state.status === 'ready') {
        const channel = state.data.channel;
        this.meta.setMetaTags({
          title: channel ? `Programación ${channel.name} esta noche: qué echan y a qué hora` : 'Programación TV esta noche: qué echan en la TDT | Guía TV',
          description: this.intro(),
          canonicalUrl: channel ? `${channel.path}/esta-noche` : APP_PATHS.tonight,
          image: channel?.main.image,
        });
      }
    });
  }

  hideImage(event: Event): void {
    (event.target as HTMLImageElement).hidden = true;
  }

  retry(): void {
    this.reload.next();
  }

  timeAndFacts(item: TonightProgrammeDTO): string {
    return [`${hhmm(item.start)}–${hhmm(item.end)}`, factsLine(item)].filter(Boolean).join(' · ');
  }

  private list(channels: ChannelMain[]): string {
    return sentence(channels.map(({ name, main }) => `«${main.title}» en ${name} (${hhmm(main.start)})`));
  }
}
