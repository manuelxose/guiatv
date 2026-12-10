import { ChangeDetectionStrategy, Component, computed, effect, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { TonightDTO } from '../../api/models';
import { TvApiService } from '../../api/tv-api.service';
import { APP_PATHS } from '../../config/route-map';
import { MetaService } from '../../services/meta.service';
import { PageState, dayText, hhmm, pageState } from './tonight-page.utils';

/** /embed/esta-noche: tonight's main programme on the six main channels, for other sites' iframes. Shows without JavaScript. */
@Component({
  selector: 'app-embed-tonight',
  standalone: true,
  template: `
    <main>
      <h1>Esta noche en TV</h1>
      @if (view(); as v) {
      <p class="day">{{ dayText(v.date) }}</p>
      <ul>
        @for (c of v.channels; track c.id) {
        <li>
          <time [attr.datetime]="c.main.start">{{ hhmm(c.main.start) }}</time>
          <a [href]="c.path + '/esta-noche'" target="_blank" rel="noopener"><strong>{{ c.main.title }}</strong><small>{{ c.name }}</small></a>
        </li>
        }
      </ul>
      }
      @if (status() === 'error' || status() === 'missing') {<p>Ahora no podemos mostrar la programación.</p>}
      <p><small>Hora peninsular. <a [href]="page" target="_blank" rel="noopener">Todos los canales en Guía Programación TV</a></small></p>
    </main>
  `,
  styleUrl: '../embed-page/embed-frame.scss',
  styles: `
    main { gap: 8px; }
    .day { color: var(--ff-muted); }
    .day::first-letter { text-transform: uppercase; }
    ul { margin: 0; padding: 0; list-style: none; }
    li { display: flex; gap: 12px; padding: 7px 0; border-bottom: 1px solid var(--ff-line); font-size: .875rem; }
    time { flex: none; width: 40px; font-weight: 700; font-variant-numeric: tabular-nums; }
    li a { display: grid; min-width: 0; text-decoration: none; overflow-wrap: anywhere; }
    li a:hover strong { text-decoration: underline; }
    li small { color: var(--ff-muted); font-size: .75rem; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EmbedTonightComponent {
  private readonly state = toSignal(pageState(inject(TvApiService).getTonightMain()), { initialValue: { status: 'loading' } as PageState<TonightDTO> });
  readonly status = computed(() => this.state().status);
  readonly view = computed(() => this.state().data);
  readonly page = APP_PATHS.tonight;
  readonly dayText = dayText;
  readonly hhmm = hhmm;

  constructor() {
    const meta = inject(MetaService);
    const title = 'Esta noche en TV | Guía TV';
    effect(() => {
      if (this.status() === 'error' || this.status() === 'missing') meta.markUnavailable(title);
      else meta.setMetaTags({ title, description: title, canonicalUrl: null, robots: 'noindex, follow' });
    });
  }
}
