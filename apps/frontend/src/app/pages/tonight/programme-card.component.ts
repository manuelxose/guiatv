import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TonightProgrammeDTO } from '../../api/models';
import { factsLine } from './tonight-page.utils';

/** A highlighted programme or film: image, TMDB facts, synopsis, and when and where it airs. */
@Component({
  selector: 'app-programme-card',
  standalone: true,
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let p = programme();
    <article class="card">
      @if (image() && !failed()) {<img [src]="image()" alt="" width="320" height="180" [attr.loading]="priority() ? 'eager' : 'lazy'" [attr.fetchpriority]="priority() ? 'high' : null" decoding="async" (error)="failed.set(true)" />}
      <div class="body">
        <h3><a [routerLink]="p.path">{{ p.title }}</a></h3>
        <p class="when">
          @for (a of airings(); track $index) {<span><strong>{{ a.time }}</strong> <a [routerLink]="a.channelPath">{{ a.channel }}</a></span>}
        </p>
        @if (line()) {<p class="facts">{{ line() }}</p>}
        @if (p.description) {<p class="text">{{ p.description }}</p>}
        @if (p.facts?.directors?.length) {<p class="facts">Dirección: {{ p.facts!.directors.join(', ') }}</p>}
        @if (p.facts?.cast?.length) {<p class="facts">Reparto: {{ p.facts!.cast.join(', ') }}</p>}
      </div>
    </article>
  `,
  styles: `
    .card { display: grid; align-content: start; height: 100%; overflow: hidden; border: 1px solid var(--sv2-border); border-radius: var(--sv2-r-md); background: var(--sv2-surface-2); }
    img { width: 100%; height: auto; aspect-ratio: 16 / 9; object-fit: cover; }
    .body { display: grid; gap: 6px; padding: 12px; }
    h3, p { margin: 0; }
    h3 { font-size: var(--sv2-fs-md); line-height: 1.25; }
    a { color: inherit; text-decoration: none; }
    a:hover { text-decoration: underline; }
    .when { display: flex; flex-wrap: wrap; gap: 2px 12px; font-size: var(--sv2-fs-sm); }
    .when a { margin-left: 4px; color: var(--section-accent-text); font-weight: 700; }
    .facts { color: var(--sv2-text-muted); font-size: var(--sv2-fs-xs); }
    .text { display: -webkit-box; overflow: hidden; -webkit-line-clamp: 5; -webkit-box-orient: vertical; font-size: var(--sv2-fs-sm); }
  `,
})
export class ProgrammeCardComponent {
  readonly programme = input.required<Pick<TonightProgrammeDTO, 'title' | 'path' | 'category' | 'description' | 'image' | 'facts'>>();
  readonly airings = input.required<Array<{ time: string; channel: string; channelPath: string }>>();
  /** The page's first visible card: its image is the likely LCP. */
  readonly priority = input(false);
  readonly failed = signal(false);
  readonly image = computed(() => this.programme().image?.replace('/t/p/w1280/', '/t/p/w780/'));
  readonly line = computed(() => factsLine(this.programme()));
}
