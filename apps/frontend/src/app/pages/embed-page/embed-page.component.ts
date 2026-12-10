import { isPlatformBrowser } from '@angular/common';
import { Component, OnInit, PLATFORM_ID, computed, inject, signal } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { PanelNavComponent } from '../../components/panel-nav/panel-nav.component';
import { PanelShellComponent } from '../../components/panel-shell/panel-shell.component';
import { TV_SECTION_LINKS } from '../../config/tv-section-nav';
import { APP_PATHS } from '../../config/route-map';
import { MetaService } from '../../services/meta.service';
import { EmbedSnippetComponent } from './embed-snippet.component';

const SITE = 'https://guiaprogramaciontv.com';

interface Option<T extends string | number> {
  value: T;
  label: string;
}

interface Row {
  name: string;
  type: string;
  value: string;
  description: string;
}

type Theme = 'light' | 'dark';
type Category = 'tdt' | 'autonomicos' | 'tvpago' | 'todos';
type Tab = 'iframe' | 'component';

/** `category` (iframe) → `group` (API): the same mapping the embed page applies (embed-widget-params.ts). */
const CATEGORY_GROUP: Record<Category, string | null> = {
  tdt: 'tdt',
  autonomicos: 'autonomico',
  tvpago: 'movistar,online,cable',
  todos: null,
};

/**
 * /embed — documentation of the programme-grid widget: a live configurator (preview + snippet),
 * both ways to embed it (iframe or <epg-grid> Web Component) and the public widget API.
 */
@Component({
  selector: 'app-embed-page',
  standalone: true,
  imports: [PanelShellComponent, PanelNavComponent, EmbedSnippetComponent],
  templateUrl: './embed-page.component.html',
  styleUrls: ['./embed-page.component.scss'],
})
export class EmbedPageComponent implements OnInit {
  private readonly metaService = inject(MetaService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  readonly appPaths = APP_PATHS;
  readonly sideLinks = TV_SECTION_LINKS;

  readonly themes: Option<Theme>[] = [
    { value: 'light', label: 'Claro' },
    { value: 'dark', label: 'Oscuro' },
  ];
  readonly categories: Option<Category>[] = [
    { value: 'tdt', label: 'TDT' },
    { value: 'autonomicos', label: 'Autonómicas' },
    { value: 'tvpago', label: 'TV de pago' },
    { value: 'todos', label: 'Todos' },
  ];
  readonly hourOptions: Option<number>[] = [4, 6, 8].map((value) => ({ value, label: `${value} h` }));
  readonly channelOptions: Option<number>[] = [5, 8, 12].map((value) => ({ value, label: String(value) }));

  readonly theme = signal<Theme>('dark');
  readonly category = signal<Category>('tdt');
  readonly hours = signal(6);
  readonly channels = signal(8);
  readonly tab = signal<Tab>('iframe');
  readonly copied = signal(false);

  /** Query of the iframe page, shared by the live preview and the snippet. */
  private readonly embedQuery = computed(() => {
    const params = new URLSearchParams({ theme: this.theme(), channels: String(this.channels()), hours: String(this.hours()) });
    if (this.category() !== 'todos') params.set('category', this.category());
    return params.toString();
  });

  readonly previewSrc = computed<SafeResourceUrl>(() =>
    // Built only from the fixed option values above: no user input reaches the URL.
    this.sanitizer.bypassSecurityTrustResourceUrl(`/embed/programacion?${this.embedQuery()}`)
  );

  readonly iframeCode = computed(
    () => `<iframe
  src="${SITE}/embed/programacion?${this.embedQuery()}"
  width="100%"
  height="${Math.min(720, 160 + this.channels() * 52)}"
  style="border:0"
  title="Parrilla de programación TV"
  loading="lazy">
</iframe>`
  );

  readonly componentCode = computed(() => {
    const group = CATEGORY_GROUP[this.category()];
    return `<script type="module" src="${SITE}/assets/widget/epg-grid.js"></script>

<epg-grid
  src="${SITE}/v2/widget/grid${group ? `?group=${group}` : ''}"
  theme="${this.theme()}"
  hours="${this.hours()}"
  limit="${this.channels()}"
  time-zone="Europe/Madrid">
</epg-grid>`;
  });

  readonly activeCode = computed(() => (this.tab() === 'iframe' ? this.iframeCode() : this.componentCode()));

  readonly iframeParams: Row[] = [
    { name: 'theme', type: 'light | dark', value: 'light', description: 'Tema del widget, independiente del de la web que lo inserta.' },
    { name: 'category', type: 'tdt | autonomicos | tvpago | todos', value: 'todos', description: 'Tipo de canal.' },
    { name: 'channelTypes', type: 'csv', value: '—', description: 'TDT, AUTONOMICO, MOVISTAR, CABLE, OTT. Tiene prioridad sobre category.' },
    { name: 'channelIds', type: 'csv', value: '—', description: 'Canales exactos, en ese orden (p. ej. la_1,antena_3,telecinco).' },
    { name: 'channels', type: '1–100', value: '5', description: 'Canales por página; «Cargar más canales» trae los siguientes.' },
    { name: 'hours', type: '1–24', value: '6', description: 'Horas visibles en la parrilla.' },
    { name: 'date', type: 'today | tomorrow | after_tomorrow | yesterday | AAAAMMDD', value: 'today', description: 'Día que se muestra.' },
    { name: 'timeSlot', type: '0–7', value: 'hora actual', description: 'Hora de inicio en tramos de 3 h: 0 = 00:00, 6 = 18:00, 7 = 21:00.' },
    { name: 'autorefresh', type: '60–3600', value: '300', description: 'Segundos entre actualizaciones.' },
  ];

  readonly componentAttrs: Row[] = [
    { name: 'src', type: 'URL', value: '—', description: 'Endpoint que devuelve el contrato v1. Admite parámetros propios del servidor (p. ej. ?group=tdt).' },
    { name: 'theme', type: 'light | dark | auto', value: 'auto', description: 'auto sigue la preferencia del sistema del visitante.' },
    { name: 'hours', type: '1–24', value: '6', description: 'Horas visibles.' },
    { name: 'limit', type: '1–100', value: '30', description: 'Canales por página.' },
    { name: 'channels', type: 'csv', value: '—', description: 'Ids de canal, en ese orden.' },
    { name: 'from', type: 'ISO 8601', value: 'ahora', description: 'Inicio de la ventana; se redondea a la hora en punto.' },
    { name: 'refresh', type: 'segundos', value: '300', description: 'Autorrefresco (mínimo 60; 0 lo desactiva).' },
    { name: 'channel-href', type: 'plantilla', value: '—', description: 'Enlace del canal con {id}, si el servidor no envía url.' },
    { name: 'time-zone', type: 'IANA', value: 'del navegador', description: 'Zona horaria de las horas mostradas.' },
  ];

  readonly apiParams: Row[] = [
    { name: 'from', type: 'ISO 8601', value: 'ahora', description: 'Inicio de la ventana; se redondea a la hora en punto.' },
    { name: 'hours', type: 'entero 1–24', value: '6', description: 'Duración de la ventana.' },
    { name: 'group', type: 'csv', value: 'todos', description: 'tdt, autonomico, movistar, cable, online…; uno o varios.' },
    { name: 'channels', type: 'csv (máx. 100)', value: 'todos', description: 'Ids de canal; la respuesta respeta su orden.' },
    { name: 'category', type: 'texto', value: '—', description: 'Categoría editorial de la guía.' },
    { name: 'limit', type: 'entero 1–100', value: '30', description: 'Canales por página.' },
    { name: 'page', type: 'entero ≥ 1', value: '1', description: 'Página; page.hasMore indica si hay más.' },
  ];

  readonly requestExample = `GET ${SITE}/v2/widget/grid?group=tdt&hours=4&limit=2`;

  readonly responseExample = `{
  "version": 1,
  "window": { "start": "2026-12-03T19:00:00.000Z", "end": "2026-12-03T23:00:00.000Z" },
  "channels": [
    {
      "id": "la_1",
      "name": "LA 1",
      "logo": "/storage/channel_icons/la_1.webp",
      "country": null,
      "url": "/canales/la-1",
      "programmes": [
        {
          "title": "Telediario 2",
          "start": "2026-12-03T19:55:00Z",
          "end": "2026-12-03T20:50:00Z",
          "genre": "Noticias",
          "url": "/programas/telediario-2",
          "description": "Información nacional e internacional, deportes y el tiempo.",
          "image": "/storage/programs/telediario-2.webp"
        }
      ]
    }
  ],
  "page": { "page": 1, "limit": 2, "hasMore": true },
  "attribution": null
}`;

  readonly errorExample = `HTTP/1.1 400 Bad Request
{ "error": { "code": "validation_failed", "message": "Parámetros del widget no válidos." } }`;

  ngOnInit(): void {
    this.metaService.setMetaTags({
      title: 'Widget de parrilla de programación TV para tu web | Guía TV',
      description:
        'Inserta la parrilla de programación de Guía TV en tu web con un iframe o un Web Component, y consulta su API pública en JSON.',
      canonicalUrl: '/embed',
    });
  }

  async copy(): Promise<void> {
    if (!this.isBrowser) return;
    try {
      await navigator.clipboard.writeText(this.activeCode());
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2000);
    } catch {
      this.copied.set(false);
    }
  }

  selectTab(tab: Tab): void {
    this.tab.set(tab);
    this.copied.set(false);
  }
}
