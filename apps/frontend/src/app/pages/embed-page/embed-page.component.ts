import { CommonModule, isPlatformBrowser } from '@angular/common';
import { Component, Inject, OnInit, PLATFORM_ID } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { MetaService } from '../../services/meta.service';

interface EmbedExample {
  title: string;
  code: string;
}

interface EmbedParam {
  name: string;
  type: string;
  description: string;
}

@Component({
  selector: 'app-embed-page',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './embed-page.component.html',
  styleUrls: ['./embed-page.component.scss'],
})
export class EmbedPageComponent implements OnInit {
  public copied = false;
  private readonly previewPath = '/embed/programacion?theme=light&channels=8&category=tdt&hours=4';
  public readonly previewSrc: SafeResourceUrl;

  public readonly embedCode = `<iframe
  src="https://guiaprogramaciontv.com/embed/programacion?theme=light&channels=8&category=tdt&hours=4"
  width="100%"
  height="640"
  frameborder="0"
  title="Parrilla de programación TV"
  loading="lazy">
</iframe>`;

  /** The same grid without an iframe: a framework-agnostic Web Component fed by the public widget API. */
  public readonly componentCode = `<script type="module" src="https://guiaprogramaciontv.com/assets/widget/epg-grid.js"></script>
<epg-grid
  src="https://guiaprogramaciontv.com/v2/widget/grid?group=tdt"
  limit="8"
  hours="4"
  theme="light"
  time-zone="Europe/Madrid">
</epg-grid>`;

  public readonly params: EmbedParam[] = [
    { name: 'theme', type: 'string', description: '"light" o "dark". Por defecto: light.' },
    { name: 'channels', type: 'number', description: 'Canales por página (1-100); «Cargar más» trae los siguientes. Por defecto: 5.' },
    { name: 'channelIds', type: 'csv', description: 'Ids exactos de canal, en ese orden.' },
    { name: 'hours', type: 'number', description: 'Horas visibles en la parrilla (1-24). Por defecto: 6.' },
    { name: 'date', type: 'string', description: '"yesterday", "today", "tomorrow", "after_tomorrow" o YYYYMMDD.' },
    { name: 'timeSlot', type: 'number', description: 'Hora de inicio en tramos de 3 h: 0 = 00:00 … 6 = 18:00, 7 = 21:00. Sin él, la hora actual.' },
    { name: 'channelTypes', type: 'csv', description: 'TDT,AUTONOMICO,MOVISTAR,CABLE,OTT.' },
    { name: 'category', type: 'string', description: 'Alias de tipo: "tdt", "autonomicos", "tvpago" o "todos".' },
    { name: 'autorefresh', type: 'number', description: 'Autorrefresco en segundos (60-3600). Por defecto: 300.' },
  ];

  public readonly examples: EmbedExample[] = [
    {
      title: 'Parrilla TDT de esta noche',
      code: '<iframe src="https://guiaprogramaciontv.com/embed/programacion?theme=light&category=tdt&channels=8&timeSlot=7" width="100%" height="640" frameborder="0" loading="lazy"></iframe>',
    },
    {
      title: 'TV de pago en tema oscuro',
      code: '<iframe src="https://guiaprogramaciontv.com/embed/programacion?theme=dark&category=tvpago&channels=10&hours=6" width="100%" height="700" frameborder="0" loading="lazy"></iframe>',
    },
    {
      title: 'Selección exacta de canales',
      code: '<iframe src="https://guiaprogramaciontv.com/embed/programacion?theme=light&channelIds=la_1,antena_3,telecinco&autorefresh=300" width="100%" height="420" frameborder="0" loading="lazy"></iframe>',
    },
    {
      title: 'API pública del widget (JSON, CORS abierto)',
      code: 'GET https://guiaprogramaciontv.com/v2/widget/grid?group=tdt&hours=6&limit=30&page=1&from=2026-12-03T20:00:00Z',
    },
  ];

  constructor(
    private readonly metaService: MetaService,
    private readonly sanitizer: DomSanitizer,
    @Inject(PLATFORM_ID) private readonly platformId: object
  ) {
    this.previewSrc = this.sanitizer.bypassSecurityTrustResourceUrl(
      this.previewPath
    );
  }

  ngOnInit(): void {
    this.metaService.setMetaTags({
      title: 'Widget de Programación TV | Guía TV',
      description:
        'Integra la parrilla real de programación TV en tu web con un iframe configurable y compatible con oEmbed.',
      canonicalUrl: '/embed',
    });
  }

  copyCode(): void {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }

    navigator.clipboard.writeText(this.embedCode);
    this.copied = true;
    setTimeout(() => (this.copied = false), 2000);
  }
}
