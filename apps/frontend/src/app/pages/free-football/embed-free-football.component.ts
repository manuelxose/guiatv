import { ChangeDetectionStrategy, Component, computed, effect, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FreeFootballDTO } from '../../api/models';
import { TvApiService } from '../../api/tv-api.service';
import { APP_PATHS } from '../../config/route-map';
import { MetaService } from '../../services/meta.service';
import { PageState, dayText, pageState } from '../tonight/tonight-page.utils';
import { FreeFootballTableComponent } from './free-football-table.component';

/** /embed/futbol-en-abierto: the table for other sites' iframes. Rendered on the server, so it shows without JavaScript. */
@Component({
  selector: 'app-embed-free-football',
  standalone: true,
  imports: [FreeFootballTableComponent],
  template: `
    <main>
      <h1>Fútbol en abierto en TV</h1>
      @for (day of days(); track day.date) {<app-free-football-table [caption]="dayText(day.date)" [matches]="day.matches" [external]="true" />}
      @if (status() === 'ready' && !days().length) {<p>Las guías no anuncian partidos en abierto para hoy ni para los dos próximos días.</p>}
      @if (status() === 'error' || status() === 'missing') {<p>Ahora no podemos mostrar los partidos.</p>}
      <p><small>Hora peninsular. Fuente: <a [href]="page" target="_blank" rel="noopener">Guía Programación TV</a></small></p>
    </main>
  `,
  // Fixed light colours: the frame cannot know the theme of the page around it.
  styles: `
    main { --ff-line: #d9dce1; --ff-muted: #5b6270; display: grid; gap: 14px; align-content: start; position: fixed; inset: 0; overflow: auto; padding: 12px; background: #fff; color: #16181d; }
    h1, p { margin: 0; }
    h1 { font-size: 1.1rem; }
    p { font-size: .875rem; }
    a { color: inherit; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EmbedFreeFootballComponent {
  private readonly state = toSignal(pageState(inject(TvApiService).getFreeFootball()), { initialValue: { status: 'loading' } as PageState<FreeFootballDTO> });
  readonly status = computed(() => this.state().status);
  readonly days = computed(() => (this.state().data?.days || []).filter((day) => day.matches.length));
  readonly page = APP_PATHS.freeFootball;
  readonly dayText = dayText;

  constructor() {
    const meta = inject(MetaService);
    const title = 'Fútbol en abierto en TV | Guía TV';
    effect(() => {
      if (this.status() === 'error' || this.status() === 'missing') meta.markUnavailable(title);
      else meta.setMetaTags({ title, description: title, canonicalUrl: null, robots: 'noindex, follow' });
    });
  }
}
