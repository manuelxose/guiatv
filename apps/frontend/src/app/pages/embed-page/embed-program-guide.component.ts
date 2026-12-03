import { isPlatformBrowser } from '@angular/common';
import { CUSTOM_ELEMENTS_SCHEMA, Component, DestroyRef, OnInit, PLATFORM_ID, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { MetaService } from '../../services/meta.service';
import { EpgGridAttrs, embedWidgetAttrs } from './embed-widget-params';

/** The <epg-grid> element ships as a static asset: the same file third parties load (assets/widget/epg-grid.js). */
const WIDGET_SCRIPT = '/assets/widget/epg-grid.js';

/**
 * /embed/programacion — the iframe widget. It now renders the framework-agnostic <epg-grid> grid
 * fed by /v2/widget/grid; the legacy query parameters are translated, so existing embeds keep working.
 */
@Component({
  selector: 'app-embed-program-guide',
  standalone: true,
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  templateUrl: './embed-program-guide.component.html',
  styleUrls: ['./embed-program-guide.component.scss'],
})
export class EmbedProgramGuideComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly metaService = inject(MetaService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));

  public readonly attrs = signal<EpgGridAttrs>(embedWidgetAttrs({ get: () => null }));

  ngOnInit(): void {
    this.metaService.setMetaTags({
      title: 'Widget de programación embebido | Guía TV',
      description: 'Parrilla embebida de Guía TV para integraciones por iframe y oEmbed.',
      canonicalUrl: '/embed/programacion',
      robots: 'noindex, follow',
    });

    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((params) => this.attrs.set(embedWidgetAttrs(params)));

    if (this.isBrowser && !customElements.get('epg-grid') && !document.getElementById('epg-grid-js')) {
      const script = document.createElement('script');
      script.id = 'epg-grid-js';
      script.type = 'module';
      script.src = WIDGET_SCRIPT;
      document.head.append(script);
    }
  }

  /** Inside an iframe, channel and programme links open in the embedding page, not inside the frame. */
  onGridClick(event: Event): void {
    if (!this.isBrowser || window.top === window.self) return;
    const link = event.composedPath().find((node): node is HTMLAnchorElement => node instanceof HTMLAnchorElement);
    if (link) link.target = '_top';
  }
}
