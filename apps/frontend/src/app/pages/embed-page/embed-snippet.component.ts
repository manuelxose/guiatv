import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

const SITE = 'https://guiaprogramaciontv.com';

/** The code that puts one of the small widgets on another site. Its credit link is nofollow: it is part of a widget. */
@Component({
  selector: 'app-embed-snippet',
  standalone: true,
  template: `
    <p>Copia este código en tu web. Es gratis y se actualiza cada día. <a [href]="path()" target="_blank" rel="noopener">Ver cómo queda</a></p>
    <pre tabindex="0" [attr.aria-label]="'Código para insertar: ' + name()"><code>{{ code() }}</code></pre>
  `,
  styles: `
    :host { display: grid; gap: 10px; }
    p, pre { margin: 0; }
    p { font-size: var(--sv2-fs-sm); line-height: 1.6; }
    a { color: inherit; text-decoration: underline; }
    pre { padding: 12px; border: 1px solid var(--sv2-border); border-radius: var(--sv2-r-md); background: var(--sv2-surface-2); font-size: var(--sv2-fs-xs); white-space: pre-wrap; overflow-wrap: anywhere; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EmbedSnippetComponent {
  readonly name = input.required<string>();
  /** Path of the widget. */
  readonly path = input.required<string>();
  /** Path of the page it comes from. */
  readonly source = input.required<string>();
  readonly height = input.required<number>();
  readonly code = computed(() => `<iframe src="${SITE}${this.path()}" width="100%" height="${this.height()}" style="border:0" title="${this.name()}" loading="lazy"></iframe>
<p>Fuente: <a href="${SITE}${this.source()}" rel="nofollow">Guía Programación TV</a></p>`);
}
