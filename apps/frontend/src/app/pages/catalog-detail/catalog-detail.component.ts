import { CommonModule, isPlatformServer } from '@angular/common';
import { Component, ElementRef, Injector, OnDestroy, OnInit, PLATFORM_ID, ViewChild, afterNextRender, inject } from '@angular/core';
import { ActivatedRoute, Data, Router, RouterModule } from '@angular/router';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { combineLatest, Observable, of, Subject } from 'rxjs';
import { switchMap, takeUntil } from 'rxjs/operators';
import { InteractionButtonsComponent } from '../../components/interaction-buttons/interaction-buttons.component';
import { WhereToWatchComponent } from '../../components/where-to-watch/where-to-watch.component';
import { EntityBroadcastListComponent } from '../../components/entity-broadcast-list/entity-broadcast-list.component';
import { BreadcrumbItem } from '../../components/breadcrumb/breadcrumb.component';
import { FaqItem } from '../../components/faq-section/faq-section.component';
import { PanelNavComponent, PanelNavGroup } from '../../components/panel-nav/panel-nav.component';
import { PanelShellComponent } from '../../components/panel-shell/panel-shell.component';
import { PanelTileComponent } from '../../components/panel-tile/panel-tile.component';
import { TV_SECTION_LINKS } from '../../config/tv-section-nav';
import { ChatService } from '../../services/chat.service';
import { normalizeToCard } from '../../utils/tv-normalizers';
import { ShareButtonsComponent } from '../../components/share-buttons/share-buttons.component';
import {
  CatalogContentType,
  CatalogItem,
  CatalogRequestState,
  CatalogService,
} from '../../services/catalog.service';
import { MetaService } from '../../services/meta.service';
import { buildProgramCatalogId, buildTmdbCatalogId } from '../../utils/catalog';
import { catalogRobotsPolicy } from '../../utils/catalog-indexability';
import { fillLegacyGaps, scheduleView, ScheduleView } from '../../utils/legacy-enrichment';
import { broadcastDisplay, broadcastPublication, broadcastTiming, EntityBroadcast, GUIDE_TIME_ZONE, madridDaysBetween } from '../entity-detail/entity-detail.model';
import { generateTVSeriesSchema, generateMovieSchema, generateBreadcrumbSchema, generateFAQSchema, serializeJsonLd } from '../../utils/utils';
import { UnifiedAsyncStateComponent } from '../../components/unified-async-state/unified-async-state.component';
import { APP_PATHS, channelCanonicalPath } from '../../config/route-map';
import { ContentProvidersDTO } from '../../services/streaming-providers.service';

type LegacyCatalogMode = 'program' | 'movie' | 'series';

@Component({
  selector: 'app-catalog-detail',
  standalone: true,
  imports: [
    CommonModule,
    RouterModule,
    InteractionButtonsComponent,
    WhereToWatchComponent,
    EntityBroadcastListComponent,
    ShareButtonsComponent,
    UnifiedAsyncStateComponent,
    PanelShellComponent,
    PanelNavComponent,
    PanelTileComponent,
  ],
  templateUrl: './catalog-detail.component.html',
  styleUrl: './catalog-detail.component.scss',
})
export class CatalogDetailComponent implements OnInit, OnDestroy {
  protected readonly channelCanonicalPath = channelCanonicalPath;
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly catalogService = inject(CatalogService);
  private readonly metaService = inject(MetaService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly destroy$ = new Subject<void>();

  public item: CatalogItem | null = null;
  public relatedItems: CatalogItem[] = [];
  public loading = true;
  private loadFailed = false;
  public safeLdHtml: SafeHtml | null = null;
  public breadcrumbItems: BreadcrumbItem[] = [];
  public shareUrl = '';
  get broadcastHref(): string { return `${this.canonicalPath()}#emisiones`; }
  /** Work broadcasts and channel recommendations are selected separately. */
  public schedule: ScheduleView = scheduleView({} as CatalogItem);
  /** The clock relative times are measured against: the API's `generatedAt` while rendering on the server, the browser's after. */
  public now = new Date();
  private readonly server = isPlatformServer(inject(PLATFORM_ID));
  private readonly injector = inject(Injector);

  private readonly chat = inject(ChatService);
  readonly appPaths = APP_PATHS;
  readonly sideLinks = TV_SECTION_LINKS;
  public sideGroups: PanelNavGroup[] = [];
  public faq: FaqItem[] = [];
  /** C2: where to watch online from the editorial record (A6), for programmes TMDB has no providers for. Set once per item: a new object per check would reload the component. */
  public watchOnlineProviders: ContentProvidersDTO | null = null;
  public contextOpen = false;

  @ViewChild('castScrollEl') private readonly castScrollEl?: ElementRef<HTMLElement>;

  get assistantAsks(): string[] {
    const t = this.item?.title || 'esto';
    return [`¿Cuándo echan ${t}?`, `Algo parecido a ${t}`, '¿Qué veo esta noche?'];
  }

  openAssistant(): void {
    this.chat.requestToggleAssistant();
  }

  /** Breadcrumb hub of this page (same as the JSON-LD BreadcrumbList). */
  get hub(): BreadcrumbItem | undefined {
    return this.breadcrumbItems[1];
  }

  /** The soonest broadcast still to end, for the hero's primary button. */
  get nextBroadcast() {
    return this.schedule.broadcasts.items.find((b) => broadcastTiming(b, this.now).state !== 'ended') || null;
  }

  broadcastLabel(b: EntityBroadcast): string {
    if (broadcastTiming(b, this.now).state === 'live') return `Ver ahora en ${b.channel.name}`;
    return `Ver ${broadcastDisplay(b, this.now).day.toLowerCase()} ${b.localTime} en ${b.channel.name}`;
  }

  /** Has somewhere to watch it online (the "Dónde ver" section renders). */
  hasWhereToWatch(c: CatalogItem): boolean {
    return !!(c.whereToWatch || c.primaryPlatforms?.length || c.tmdbId || c.editorial?.watchOnline?.length);
  }

  /** C2: presenters from the curated record (A6) first, then TMDB credits (A5), without repeats. */
  presentersOf(c: CatalogItem): string[] {
    return Array.from(new Set([...(c.editorial?.presenters ?? []), ...(c.presenters ?? [])].map((p) => p.trim()).filter(Boolean)));
  }

  /** C2: the usual slot (A6) with its channel: "lunes a jueves, 21:45–23:00 en Antena 3". */
  typicalSlotText(c: CatalogItem): string {
    const slot = c.editorial?.typicalSlot;
    if (!slot?.label) return '';
    const channel = c.editorial?.channels?.find((ch) => ch.id === slot.channelId)?.name || (c.channel?.id === slot.channelId ? c.channel.name : '');
    return `${slot.label}${channel ? ` en ${channel}` : ''}`;
  }

  /** C2: the opening paragraph: the answer (C1), then the usual slot, presenters and where to watch online, each only with data. */
  openingText(c: CatalogItem): string {
    const parts = [this.answerLead(c)];
    const slot = this.typicalSlotText(c);
    if (slot) parts.push(`Su horario habitual: ${slot}.`);
    const presenters = this.presentersOf(c);
    if (presenters.length) parts.push(`${presenters.length > 1 ? 'Lo presentan' : 'Lo presenta'} ${listEs(presenters.slice(0, 3))}.`);
    const online = c.editorial?.watchOnline?.map((w) => w.platform) ?? [];
    // The no-airing lead already names primaryPlatforms; the editorial platforms are named only when it did not.
    if (online.length && !c.primaryPlatforms?.length) parts.push(`También puedes verlo online en ${listEs(online)}.`);
    return parts.filter(Boolean).join(' ');
  }

  /** C2: the details block: only what the API states (A5/A6); no rows → the block is hidden. */
  programmeDetails(c: CatalogItem): Array<[string, string]> {
    const rows: Array<[string, string]> = [];
    const presenters = this.presentersOf(c);
    if (c.editorial?.format) rows.push(['Formato', c.editorial.format]);
    if (presenters.length) rows.push([presenters.length > 1 ? 'Presentadores' : 'Presentación', listEs(presenters)]);
    if (this.typicalSlotText(c)) rows.push(['Horario habitual', this.typicalSlotText(c)]);
    // No "Canales" row: editorial.channels counts every channel a feed copies the schedule onto (Valle Salvaje on ~50 pay channels, Dec 2026).
    if (c.genres?.length) rows.push([c.genres.length > 1 ? 'Géneros' : 'Género', c.genres.slice(0, 3).join(', ')]);
    if (c.releaseYear) rows.push(['Año', String(c.releaseYear)]);
    if (c.seasons) rows.push(['Temporadas', String(c.seasons)]);
    if (c.creators?.length) rows.push(['Creación', listEs(c.creators.slice(0, 3))]);
    if (c.networks?.length) rows.push([c.networks.length > 1 ? 'Cadenas de origen' : 'Cadena de origen', listEs(c.networks.slice(0, 3))]);
    if (c.rating) rows.push(['Valoración TMDB', `${c.rating.toFixed(1).replace('.', ',')}/10`]);
    return rows;
  }

  /** TMDB names a talk show's regulars "Self" / "Self - Host": show the role in Spanish, or the generic label. */
  castRole(character?: string): string {
    if (!character || /^self\b/i.test(character)) return character && /host|presenter/i.test(character) ? 'Presentación' : 'Reparto';
    return character;
  }

  /** A programme airing's slot: "Hoy 10:35–14:55" (Madrid). */
  programmeSlot(c: CatalogItem): string {
    // An airing whose end is not after its start would read "23:00–23:00" (D4): no slot rather than a wrong one.
    if (!c.start || !c.end || !(Date.parse(c.end) > Date.parse(c.start))) return '';
    const hm = new Intl.DateTimeFormat('es-ES', { timeZone: GUIDE_TIME_ZONE, hour: '2-digit', minute: '2-digit' });
    const start = new Date(c.start);
    const days = madridDaysBetween(this.now, start);
    const day = days === 0 ? 'Hoy' : days === 1 ? 'Mañana' : days === -1 ? 'Ayer'
      : new Intl.DateTimeFormat('es-ES', { timeZone: GUIDE_TIME_ZONE, weekday: 'short', day: 'numeric', month: 'short' }).format(start);
    return `${day} ${hm.format(start)}–${hm.format(new Date(c.end))}`;
  }

  /** How far a live airing has gone, 0–100. */
  progress(c: CatalogItem): number {
    const start = Date.parse(c.start || '');
    const end = Date.parse(c.end || '');
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
    return Math.max(0, Math.min(100, Math.round(((this.now.getTime() - start) / (end - start)) * 100)));
  }

  /** "Sobre…" copy, worded for the kind of page (a programme has no cast or streaming offer to mention). */
  aboutText(c: CatalogItem): string {
    const genre = c.genres?.length ? ` de ${c.genres.slice(0, 2).join(' y ').toLowerCase()}` : '';
    if (c.contentType === 'program') {
      const channel = c.channel?.name ? ` de ${c.channel.name}` : '';
      return `${c.title} es un programa${genre}${channel}. Aquí tienes su horario, sus próximas emisiones y lo que echan después${c.channel?.name ? ` en ${c.channel.name}` : ''}.`;
    }
    const noun = c.contentType === 'movie' ? 'una película' : 'una serie';
    const year = c.releaseYear ? ` estrenada en ${c.releaseYear}` : '';
    const parts = ['sus próximas emisiones en TV con día y hora'];
    if (this.hasWhereToWatch(c)) parts.push(c.contentType === 'movie' ? 'dónde verla online' : 'dónde verla en streaming');
    if (c.cast?.length) parts.push('el reparto');
    const last = parts.pop();
    return `${c.title} es ${noun}${genre}${year}. En esta ficha tienes ${parts.length ? `${parts.join(', ')} y ${last}` : last}.`;
  }

  /** Related works that have a page to link (M10-C: an unresolved title links nothing, so it is not drawn). */
  /** C3: fewer than 3 related titles is not a rail; the block is hidden. */
  get relatedTiles(): CatalogItem[] {
    const tiles = this.relatedItems.filter((i) => !!normalizeToCard(i).detailPath);
    return tiles.length >= 3 ? tiles : [];
  }

  /** "Ficha" key/value facts for the right panel: only what the payload states. */
  get facts(): Array<[string, string]> {
    const c = this.item;
    if (!c) return [];
    const rows: Array<[string, string]> = [['Tipo', this.contentTypeLabel(c.contentType)]];
    if (c.genres?.length) rows.push(['Género', c.genres.slice(0, 3).join(', ')]);
    if (c.releaseYear) rows.push(['Año', String(c.releaseYear)]);
    if (c.contentType !== 'series' && c.durationMinutes) rows.push(['Duración', `${c.durationMinutes} min`]);
    if (c.channel?.name) rows.push(['Canal', c.channel.name]);
    if (c.contentType === 'program' && this.programmeSlot(c)) rows.push(['Horario', this.programmeSlot(c)]);
    if (c.director) rows.push(['Dirección', c.director]);
    if (c.rating) rows.push(['Valoración', `★ ${c.rating.toFixed(1).replace('.', ',')}/10`]);
    return rows;
  }

  /** Left menu groups: the channels it airs on (verified broadcasts first) and the TV hubs. */
  private buildSideGroups(item: CatalogItem): void {
    const channels = new Map<string, { name: string; icon?: string }>();
    this.schedule.broadcasts.items.forEach((b) => channels.set(b.channel.path, { name: b.channel.name, icon: b.channel.icon }));
    if (item.channel?.id) channels.set(channelCanonicalPath(item.channel, item.channel.id), { name: item.channel.name, icon: item.channel.icon });
    this.sideGroups = [
      ...(channels.size
        ? [{ title: 'Se emite en', links: Array.from(channels.entries()).slice(0, 8).map(([path, channel]) => ({ label: channel.name, path, logoUrl: channel.icon })) }]
        : []),
      {
        title: 'Explorar',
        links: [
          { label: 'Qué ver hoy', path: APP_PATHS.explore },
          { label: 'Guía de canales', path: APP_PATHS.channels },
        ],
      },
    ];
  }

  /** C1: what the page can honestly promise: an airing today (live included), a later one, or none in the schedule. */
  airingState(): { kind: 'today' | 'upcoming' | 'none'; next?: EntityBroadcast } {
    const next = this.schedule.broadcasts.items.find((b) => broadcastTiming(b, this.now).state !== 'ended');
    if (!next) return { kind: 'none' };
    const today = broadcastTiming(next, this.now).state === 'live' || madridDaysBetween(this.now, new Date(next.start)) <= 0;
    return { kind: today ? 'today' : 'upcoming', next };
  }

  /** C1: the H1 around the programme name, in line with the airing state ("Dónde ver " + X + ": últimas emisiones y canal"). */
  programmeHeading(item: CatalogItem): { before: string; after: string } {
    if (item.contentType !== 'program') return { before: '', after: '' };
    const kind = this.airingState().kind;
    return kind === 'today' ? { before: '', after: ' hoy: hora y canal' }
      : kind === 'upcoming' ? { before: '', after: ': próxima emisión y canal' }
      : { before: 'Dónde ver ', after: ': últimas emisiones y canal' };
  }

  /** One sentence answering "¿a qué hora es <título> hoy?": top of the synopsis and start of the meta description. */
  answerLead(item: CatalogItem): string {
    const next = this.airingState().next;
    if (!next) return this.lastAiringLead(item);
    if (broadcastTiming(next, this.now).state === 'live') return `${item.title} se está emitiendo ahora en ${next.channel.name}.`;
    const start = new Date(next.start);
    const hm = new Intl.DateTimeFormat('es-ES', { timeZone: GUIDE_TIME_ZONE, hour: '2-digit', minute: '2-digit' }).format(start);
    const days = madridDaysBetween(this.now, start);
    const day = days === 0 ? 'hoy' : days === 1 ? 'mañana'
      : `el ${new Intl.DateTimeFormat('es-ES', { timeZone: GUIDE_TIME_ZONE, weekday: 'long', day: 'numeric', month: 'long' }).format(start)}`;
    return `${item.title} se emite ${day} a las ${hm} en ${next.channel.name} (horario peninsular).`;
  }

  /** C1, no upcoming airing: the last recorded one and, when known, where to watch it online. Nothing stated without data. */
  private lastAiringLead(item: CatalogItem): string {
    const last = item.pastAirings?.[0];
    const parts = last && this.pastAiringWhen(last.start) ? [`La última emisión de ${item.title} fue el ${this.pastAiringWhen(last.start).replace(' · ', ' a las ')} en ${last.channelName} (horario peninsular).`] : [];
    if (item.primaryPlatforms?.length) parts.push(`Disponible online en ${item.primaryPlatforms.slice(0, 3).join(', ')}.`);
    return parts.join(' ');
  }

  /** "lunes, 1 de diciembre · 21:45" in Madrid time, for the past broadcasts list. */
  pastAiringWhen(iso: string): string {
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return '';
    const day = new Intl.DateTimeFormat('es-ES', { timeZone: GUIDE_TIME_ZONE, weekday: 'long', day: 'numeric', month: 'long' }).format(date);
    const hm = new Intl.DateTimeFormat('es-ES', { timeZone: GUIDE_TIME_ZONE, hour: '2-digit', minute: '2-digit' }).format(date);
    return `${day} · ${hm}`;
  }

  /** Questions people search for this title, answered from the payload (nothing invented). */
  private buildFaq(item: CatalogItem): void {
    const t = item.title;
    const items: FaqItem[] = [];
    const upcoming = this.schedule.broadcasts.items.filter((b) => broadcastTiming(b, this.now).state !== 'ended').slice(0, 3);
    // C1: the first question matches the airing state, so it never promises a time the schedule does not have.
    const kind = this.airingState().kind;
    items.push({
      question: kind === 'today' ? `¿A qué hora echan ${t} hoy?` : kind === 'upcoming' ? `¿Cuándo es la próxima emisión de ${t}?` : `¿Dónde ver ${t}?`,
      answer: upcoming.length
        ? `Próximas emisiones de ${t}: ${upcoming.map((b) => `${broadcastTiming(b, this.now).state === 'live' ? 'ahora' : this.formatTime(b.start)} en ${b.channel.name}`).join('; ')} (horario peninsular).`
        : this.lastAiringLead(item) || `Ahora mismo no hay emisiones de ${t} en la programación disponible. Consulta la parrilla para ver qué se emite hoy.`,
    });
    const channels = Array.from(new Set([...upcoming.map((b) => b.channel.name), ...(item.channel?.name ? [item.channel.name] : [])]));
    if (channels.length) {
      items.push({ question: `¿En qué canal echan ${t}?`, answer: `${t} se emite en ${channels.join(', ')}.` });
    }
    if (item.contentType === 'program' && item.start && item.end && this.programmeSlot(item)) {
      items.push({
        question: `¿A qué hora empieza y termina ${t}?`,
        answer: `${t}: ${this.programmeSlot(item).replace(/^Hoy/, 'hoy').replace(/^Mañana/, 'mañana')}${item.channel?.name ? ` en ${item.channel.name}` : ''} (horario peninsular).`,
      });
    }
    // No "¿De qué trata?" item: its answer would repeat the synopsis section of the same page word for word.
    if (item.primaryPlatforms?.length) {
      items.push({ question: `¿Dónde ver ${t} online?`, answer: `${t} está disponible en ${item.primaryPlatforms.slice(0, 4).join(', ')}. En esta ficha tienes todas las opciones para verla.` });
    }
    if (item.cast?.length) {
      items.push({ question: `¿Quién sale en ${t}?`, answer: `En el reparto de ${t} están ${item.cast.slice(0, 5).map((m) => m.name).join(', ')}.` });
    }
    this.faq = items;
  }

  scrollCastBy(direction: 1 | -1): void {
    const el = this.castScrollEl?.nativeElement;
    if (!el) {
      return;
    }
    // Explicit `behavior: 'instant'` (not the legacy 2-arg scrollBy(x, y),
    // which resolves to 'auto' and so still defers to CSS `scroll-behavior`)
    // — some automated/headless browsers silently no-op a smooth scrollBy,
    // and 'instant' is the one value guaranteed to actually move the
    // container regardless of any `scroll-smooth` class on it.
    el.scrollBy({ left: direction * el.clientWidth * 0.85, behavior: 'instant' as ScrollBehavior });
  }

  ngOnInit(): void {
    if (!this.server) {
      // Browser only: a repeating timer on the server would keep the render from ever settling.
      afterNextRender(() => {
        const id = setInterval(() => { this.now = new Date(); if (this.item) this.schedule = scheduleView(this.item); }, 30_000);
        this.destroy$.subscribe(() => clearInterval(id));
      }, { injector: this.injector });
    }
    combineLatest([this.route.paramMap, this.route.data])
      .pipe(
        takeUntil(this.destroy$),
        switchMap(([params, data]) => {
          this.loading = true;
          this.item = null;
          this.relatedItems = [];

          this.loadFailed = false;
          return this.resolveCatalogItem(params, data).pipe(
            switchMap((state) => {
              const item = state.data;
              // 404/410 = the item does not exist. Anything else (429, 5xx, timeout) is a
              // backend failure and must not be served as a cacheable "not found".
              this.loadFailed = !item && state.unavailable && state.status !== 404 && state.status !== 410;
              if (!item) {
                return of({ item: null, related: [] as CatalogItem[] });
              }

              // M10-B/C3: the rail comes from the API (enrichment call): indexable works, or programmes related by genre and
              // slot. Never a "what is on now" query, which listed unrelated channels (Teen Mom, Joyas TV).
              return of({ item, related: this.normalizeRelatedItems(item.related || [], item.catalogId) });
            })
          );
        })
      )
      .subscribe(({ item, related }) => {
        // Meta and robots come from the legacy payload as received; only the page body and structured data see the verified fill-ins.
        const shown = item ? fillLegacyGaps(item) : item;
        this.item = shown;
        const online = shown?.editorial?.watchOnline ?? [];
        this.watchOnlineProviders = online.length
          ? { free: online.map((w, i) => ({ id: -(i + 1), name: w.platform, type: 'free' as const, deepLink: w.url })) }
          : null;
        this.relatedItems = related;
        this.loading = false;
        this.presentSchedule(shown);

        if (item && shown) {
          this.applyMeta(item);
          this.buildBreadcrumbs(item);
          this.buildSideGroups(shown);
          this.buildFaq(shown);
          this.buildStructuredData(shown);
          this.shareUrl = `https://guiaprogramaciontv.com${this.canonicalPath()}`;
          // The critical response intentionally left providers/social/user
          // interaction (and possibly related) out to stay fast — fetch them
          // now, in the background, and patch them in when they arrive. This
          // never re-enters the loading state: the page is already rendered.
          if (item.enrichmentPending) {
            this.loadEnrichment(item);
          }
          return;
        }

        this.metaService.setMetaTags({
          title: 'Contenido no disponible - Guía TV',
          description: 'No hemos podido cargar la ficha solicitada.',
          canonicalUrl: null,
          robots: this.loadFailed ? 'noindex, nofollow' : 'noindex, follow',
          httpStatus: this.loadFailed ? 503 : 404,
        });
      });
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  formatTime(value: string): string {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) {
      return '';
    }
    return date.toLocaleString('es-ES', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: GUIDE_TIME_ZONE,
    });
  }

  programmeTiming(item: CatalogItem): ReturnType<typeof broadcastTiming> | null {
    if (!item.start || !item.end || !Number.isFinite(Date.parse(item.start)) || !Number.isFinite(Date.parse(item.end)) || Date.parse(item.end) <= Date.parse(item.start)) return null;
    return broadcastTiming({ start: item.start, end: item.end }, this.now);
  }

  /** The live pill follows the verified slot when there is one, so a stale `liveNow` flag never claims a finished airing is live. */
  heroLive(item: CatalogItem): boolean {
    const timing = this.programmeTiming(item);
    return timing ? timing.state === 'live' : Boolean(item.liveNow);
  }

  originalTitle(item: CatalogItem): string {
    const original = item.enrichment?.metadata?.originalTitle || item.originalTitle || '';
    return original.trim().toLocaleLowerCase() === item.title.trim().toLocaleLowerCase() ? '' : original;
  }

  humanStatus(status: string): string {
    if (status === 'seen') return 'Visto';
    if (status === 'watching') return 'Viendo';
    if (status === 'pending') return 'Pendiente';
    if (status === 'dropped') return 'Abandonado';
    return status;
  }

  contentTypeLabel(type: CatalogContentType): string {
    if (type === 'movie') return 'Película';
    if (type === 'series') return 'Serie';
    return 'Programa de TV';
  }

  backdropUrl(value: string): string {
    return value.replace('https://image.tmdb.org/t/p/original/', 'https://image.tmdb.org/t/p/w1280/');
  }

  /** Poster art at a size appropriate for the detail hero (narrower than the full backdrop). */
  posterUrl(value: string): string {
    return value.replace('https://image.tmdb.org/t/p/original/', 'https://image.tmdb.org/t/p/w500/');
  }

  /** Cast headshots are small in the rail — request TMDb's smallest useful profile size. */
  castImageUrl(value: string): string {
    return value.replace('https://image.tmdb.org/t/p/original/', 'https://image.tmdb.org/t/p/w185/');
  }

  /** Airing-card thumbnails are small (3-5rem) — no need for a full-size TMDb image. */
  airingThumbUrl(value: string): string {
    return value.replace('https://image.tmdb.org/t/p/original/', 'https://image.tmdb.org/t/p/w185/');
  }

  /** Text fallback for cast members without a profile photo — avoids a big bordered placeholder box. */
  castInitialsFor(name: string): string {
    const parts = (name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    const first = parts[0]?.[0] || '';
    const last = parts.length > 1 ? parts[parts.length - 1]?.[0] || '' : '';
    return (first + last).toUpperCase();
  }

  goExplore(): void {
    void this.router.navigate(['/programacion-tv/que-ver-hoy']);
  }

  providerContentType(item: CatalogItem): 'movie' | 'tv' | null {
    if (item.contentType === 'movie') {
      return 'movie';
    }
    if (item.contentType === 'series') {
      return 'tv';
    }
    return null;
  }

  private resolveCatalogItem(
    params: { get(name: string): string | null },
    data: Data
  ): Observable<CatalogRequestState<CatalogItem | null>> {
    const missing = of<CatalogRequestState<CatalogItem | null>>({ data: null, unavailable: false, stale: false });
    const catalogId = decodeURIComponent(String(params.get('catalogId') || '')).trim();
    if (catalogId) {
      return this.catalogService.getDetailState(catalogId);
    }

    const slug = decodeURIComponent(String(params.get('slug') || '')).trim();
    const contentType = this.normalizeContentType(data['contentType']);
    if (slug && contentType) {
      return this.catalogService.getBySlugState(contentType, slug);
    }

    const legacyId = decodeURIComponent(String(params.get('id') || '')).trim();
    const legacyMode = this.normalizeLegacyMode(data['legacyCatalogMode']);
    if (!legacyId || !legacyMode) {
      return missing;
    }

    if (legacyMode === 'program') {
      return this.catalogService.getDetailState(buildProgramCatalogId(legacyId));
    }

    const tmdbId = Number(legacyId);
    if (!Number.isFinite(tmdbId)) {
      return missing;
    }

    return this.catalogService.getDetailState(
      buildTmdbCatalogId(legacyMode === 'series' ? 'tv' : 'movie', tmdbId)
    );
  }

  /**
   * Fetches the secondary detail data (related, providers, social summary,
   * user interaction) that the critical response deliberately omitted, and
   * patches it into the already-rendered page. Runs entirely in the
   * background: never touches `this.loading`, and a failure here degrades to
   * "section stays absent" rather than affecting the primary content.
   */
  private loadEnrichment(item: CatalogItem): void {
    this.catalogService
      .getDetailEnrichment(item.catalogId)
      .pipe(takeUntil(this.destroy$))
      .subscribe((enrichment) => {
        if (this.item?.catalogId !== item.catalogId) {
          return; // the user has already navigated away from this item
        }

        this.item = {
          ...this.item,
          whereToWatch: enrichment.whereToWatch ?? this.item.whereToWatch,
          socialSummary: enrichment.socialSummary ?? this.item.socialSummary,
          userInteraction: enrichment.userInteraction ?? this.item.userInteraction,
        };

        if (enrichment.related.length && !this.relatedItems.length) {
          this.relatedItems = this.normalizeRelatedItems(enrichment.related, item.catalogId);
        }
      });
  }

  private normalizeRelatedItems(items: CatalogItem[], currentCatalogId: string): CatalogItem[] {
    const seen = new Set<string>();
    return (items || [])
      .filter((candidate) => Boolean(candidate?.catalogId) && candidate.catalogId !== currentCatalogId)
      .filter((candidate) => {
        if (seen.has(candidate.catalogId)) {
          return false;
        }
        seen.add(candidate.catalogId);
        return true;
      })
      .slice(0, 8);
  }

  private normalizeContentType(value: unknown): CatalogContentType | null {
    const raw = String(value || '').trim().toLowerCase();
    if (raw === 'movie' || raw === 'series' || raw === 'program') {
      return raw;
    }
    return null;
  }

  private normalizeLegacyMode(value: unknown): LegacyCatalogMode | null {
    const raw = String(value || '').trim().toLowerCase();
    if (raw === 'program' || raw === 'movie' || raw === 'series') {
      return raw;
    }
    return null;
  }

  /**
   * The requested path, which is the URL this page has always been served and indexed under. `item.detailPath` is
   * not used: it is rebuilt from the inferred content type and title (a /programas/ page can yield /series/…), and
   * nothing guarantees that URL resolves to this item. The persistent entity canonical replaces this in Phase 2D-6.
   */
  get currentPath(): string { return this.canonicalPath(); }

  private canonicalPath(): string {
    return this.router.url.split(/[?#]/)[0];
  }

  /** M09-B: a `/programas/` page declares the canonical its API payload names (folded slug or verified work page). */
  private seoCanonicalPath(item: CatalogItem): string {
    const declared = item.seo?.canonicalPath;
    const own = this.canonicalPath();
    return own.startsWith('/programas/') && declared && /^\/(programas|peliculas|series)\/[a-z0-9_]+(?:-[a-z0-9_]+)*$/.test(declared) ? declared : own;
  }

  private applyMeta(item: CatalogItem): void {
    const canonicalUrl = this.seoCanonicalPath(item);
    const lead = item.contentType === 'program' ? this.answerLead(item) : '';
    const description =
      [lead, item.synopsis].filter(Boolean).join(' ') ||
      this.buildMetaDescription(item) ||
      'Ficha de contenido, plataformas, emisiones y relacionados en Guía TV.';

    this.metaService.setMetaTags({
      title: this.buildMetaTitle(item),
      description,
      image: item.backdrop || item.image,
      canonicalUrl,
      type: 'article',
      robots: this.pageRobots(item),
    });
  }

  private pageRobots(item: CatalogItem): string {
    const canonicalUrl = this.seoCanonicalPath(item);
    return canonicalUrl.startsWith('/contenido/') || item.seo?.robots === 'noindex, follow' || item.seo?.indexable === false ? 'noindex, follow' : catalogRobotsPolicy(item);
  }

  /** "<title>: <intent> | Guía TV", kept under ~65 characters so titles are not cut in results. */
  private buildMetaTitle(item: CatalogItem): string {
    if (item.contentType === 'program') return programmeMetaTitle(item.title, this.airingState().kind);
    const suffix = ': dónde ver | Guía TV';
    return `${MetaService.clamp(item.title, 65 - suffix.length)}${suffix}`;
  }

  private buildMetaDescription(item: CatalogItem): string {
    const segments = [
      item.channel?.name,
      item.releaseYear ? String(item.releaseYear) : '',
      item.primaryPlatforms?.slice(0, 2).join(', '),
      item.genres?.slice(0, 2).join(', '),
    ].filter(Boolean);

    return segments.length ? segments.join(' · ') : '';
  }

  private presentSchedule(item: CatalogItem | null): void {
    const generated = item?.enrichment?.broadcasts?.generatedAt ? new Date(item.enrichment.broadcasts.generatedAt) : null;
    this.now = this.server && generated && !Number.isNaN(generated.getTime()) ? generated : new Date();
    this.schedule = item ? scheduleView(item, this.now.getTime()) : scheduleView({} as CatalogItem);
  }

  updatedOn(iso: string): string {
    const date = new Date(iso);
    return Number.isNaN(date.getTime())
      ? ''
      : new Intl.DateTimeFormat('es-ES', { timeZone: GUIDE_TIME_ZONE, day: 'numeric', month: 'long', year: 'numeric' }).format(date);
  }

  private buildStructuredData(item: CatalogItem): void {
    const baseUrl = 'https://guiaprogramaciontv.com';
    const schemas: object[] = [generateBreadcrumbSchema(this.breadcrumbItems, baseUrl)];

    // The generators assume /series/ or /peliculas/ + slug; the entity's URL is the page's declared canonical.
    const url = `${baseUrl}${this.seoCanonicalPath(item)}`;
    if (item.source === 'program' && item.contentType !== 'movie') {
      // C4: a programme page (programme or series). noindex ones (airing, episode, thin, non-indexable brand) declare no
      // entity: never a TVSeries for an episode.
      if (!this.pageRobots(item).startsWith('noindex')) {
        const upcoming = this.schedule.broadcasts.items.filter((b) => broadcastTiming(b, this.now).state !== 'ended').slice(0, 5);
        schemas.unshift(programmeSeriesSchema(item, upcoming, url, baseUrl));
      }
    } else if (item.contentType === 'series') {
      schemas.unshift({ ...generateTVSeriesSchema(item, baseUrl), url });
    } else if (item.contentType === 'movie') {
      // One Movie per page: the verified original title and broadcasts extend it, they never add a second entity for the same work.
      const original = item.enrichment?.metadata?.originalTitle || item.originalTitle;
      const publication = broadcastPublication(item.enrichment?.broadcasts, baseUrl);
      schemas.unshift({
        ...generateMovieSchema(item, baseUrl), url,
        ...(original ? { alternateName: original } : {}),
        ...(publication.length ? { publication } : {}),
      });
    }

    if (this.faq.length) schemas.push(generateFAQSchema(this.faq));

    try {
      this.safeLdHtml = this.sanitizer.bypassSecurityTrustHtml(
        `<script type="application/ld+json">${serializeJsonLd(schemas)}</script>`
      );
    } catch {
      this.safeLdHtml = null;
    }
  }

  private buildBreadcrumbs(item: CatalogItem): void {
    const typeLabels: Record<string, { label: string; path: string }> = {
      movie: { label: 'Películas', path: '/programacion-tv/peliculas' },
      series: { label: 'Series', path: '/programacion-tv/series' },
      program: { label: 'Programas', path: '/programacion-tv/en-directo' },
    };
    const entry = typeLabels[item.contentType] || typeLabels['program'];
    this.breadcrumbItems = [
      { name: 'Inicio', url: '/' },
      { name: entry.label, url: entry.path },
      { name: item.title, url: this.canonicalPath() },
    ];
  }
}

const madridParts = new Intl.DateTimeFormat('en-GB', {
  timeZone: GUIDE_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  hourCycle: 'h23', timeZoneName: 'longOffset',
});

/** "2026-12-09T21:45:00+01:00": an instant as Madrid wall-clock time with its offset. */
export function madridIso(iso: string): string {
  const p = Object.fromEntries(madridParts.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  const offset = p['timeZoneName'] === 'GMT' ? '+00:00' : p['timeZoneName'].replace('GMT', '');
  return `${p['year']}-${p['month']}-${p['day']}T${p['hour']}:${p['minute']}:${p['second']}${offset}`;
}

/**
 * C4: the JSON-LD of an indexable /programas/ page, with only the facts the page shows. The show is a TVSeries
 * (`#series`). Each upcoming broadcast it lists is a BroadcastEvent on the channel's BroadcastService
 * (`/canales/<slug>#channel`) performing the series, or a TVEpisode of it when the airing has its own title.
 */
export function programmeSeriesSchema(item: CatalogItem, upcoming: EntityBroadcast[], url: string, baseUrl: string): Record<string, unknown> {
  const id = `${url}#series`;
  const schema: Record<string, unknown> = { '@context': 'https://schema.org', '@type': 'TVSeries', '@id': id, name: item.title, url, inLanguage: 'es-ES' };
  const person = (name: string) => ({ '@type': 'Person', name });
  const actors = Array.from(new Set([...(item.editorial?.presenters ?? []), ...(item.presenters ?? []), ...(item.cast ?? []).map((c) => c.name)]
    .map((n) => n.trim()).filter(Boolean))).slice(0, 10);
  const image = item.poster ? `${baseUrl}${item.poster.url}` : item.backdrop || item.image;
  if (item.synopsis) schema['description'] = item.synopsis;
  if (image) schema['image'] = image;
  if (item.genres?.length) schema['genre'] = item.genres;
  if (item.releaseYear) schema['datePublished'] = String(item.releaseYear);
  if (item.seasons) schema['numberOfSeasons'] = item.seasons;
  if (actors.length) schema['actor'] = actors.map(person);
  if (item.creators?.length) schema['creator'] = item.creators.map(person);
  if (upcoming.length) {
    schema['publication'] = upcoming.map((b) => ({
      '@type': 'BroadcastEvent',
      name: `${b.programmeTitle} en ${b.channel.name}`,
      startDate: madridIso(b.start),
      endDate: madridIso(b.end),
      isLiveBroadcast: false,
      publishedOn: { '@type': 'BroadcastService', '@id': `${baseUrl}${b.channel.path}#channel`, name: b.channel.name, url: `${baseUrl}${b.channel.path}` },
      // Same rule as the broadcast list, which shows the airing's title only when it is not the programme's.
      workPerformed: b.programmeTitle !== item.title
        ? { '@type': 'TVEpisode', name: b.programmeTitle, partOfSeries: { '@id': id } }
        : { '@id': id },
    }));
  }
  return schema;
}

/** "A", "A y B", "A, B y C". */
function listEs(items: string[]): string {
  return items.length > 1 ? `${items.slice(0, -1).join(', ')} y ${items[items.length - 1]}` : items[0] ?? '';
}

/**
 * C1: the programme <title> for an airing state, at most 60 characters. The suffix shortens ("hoy: hora y canal" → "hoy" →
 * nothing), then the brand goes; the programme name is never cut (a longer name stays whole rather than end in "…").
 */
export function programmeMetaTitle(title: string, kind: 'today' | 'upcoming' | 'none'): string {
  const t = title.trim();
  const cores = kind === 'today' ? [`${t} hoy: hora y canal`, `${t} hoy`, t]
    : kind === 'upcoming' ? [`${t}: próxima emisión y canal`, `${t}: próxima emisión`, t]
    : [`Dónde ver ${t}: últimas emisiones y canal`, `Dónde ver ${t}`, t];
  return [...cores.map((c) => `${c} | Guía TV`), ...cores].find((c) => c.length <= 60) ?? t;
}
