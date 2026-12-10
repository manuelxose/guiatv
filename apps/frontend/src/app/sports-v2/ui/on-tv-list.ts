import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { hhmm } from '../../pages/tonight/tonight-page.utils';
import { OnTvMatch } from '../domain/on-tv';
import { sv2Link } from '../sports-v2.paths';
import { Sv2TeamIdentityComponent } from './team-identity';

/** D3: one day's matches by time, with their channels. Madrid time, like the TV guide. */
@Component({
  selector: 'app-sv2-on-tv-list',
  standalone: true,
  imports: [RouterLink, Sv2TeamIdentityComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ul>
      @for (match of matches(); track match.start + match.home.name) {
        <li>
          <time [attr.datetime]="match.start">{{ hhmm(match.start) }}</time>
          <div class="match">
            <small>{{ match.competition }}@if (match.round) { · {{ match.round }}}</small>
            @if (match.slug) {
              <a class="teams" [routerLink]="link('partido', match.slug)"><app-sv2-team-identity [team]="match.home" /><span class="sr"> - </span><app-sv2-team-identity [team]="match.away" /></a>
            } @else {
              <span class="teams"><app-sv2-team-identity [team]="match.home" /><span class="sr"> - </span><app-sv2-team-identity [team]="match.away" /></span>
            }
          </div>
          <div class="channels">
            @for (channel of match.channels; track channel.name) {
              <span class="channel" [class.free]="channel.free">
                @if (channel.path) { <a [routerLink]="channel.path">{{ channel.name }}</a> } @else { {{ channel.name }} }
                @if (channel.free !== undefined) { <small>{{ channel.free ? 'En abierto' : 'De pago' }}</small> }
              </span>
            } @empty { <small>{{ noChannel() }}</small> }
          </div>
        </li>
      }
    </ul>
  `,
  styles: `
    :host { display: block; container-type: inline-size; --sv2-badge: 22px; }
    ul { list-style: none; margin: 0; padding: 0; }
    li { display: grid; grid-template-columns: 48px minmax(0, 1fr); gap: 6px 12px; padding: 12px 4px; border-bottom: 1px solid var(--sv2-border); }
    time { font-size: var(--sv2-fs-sm); font-weight: 700; font-variant-numeric: tabular-nums; }
    small { font-size: var(--sv2-fs-xs); color: var(--sv2-text-muted); }
    .match { min-width: 0; }
    .teams { display: grid; gap: 6px; margin-top: 6px; color: var(--sv2-text); text-decoration: none; border-radius: 6px; }
    a.teams:hover { text-decoration: underline; }
    a:focus-visible { outline: 2px solid var(--sv2-focus); outline-offset: 2px; }
    .channels { grid-column: 2; display: flex; flex-wrap: wrap; gap: 6px; align-content: center; }
    .channel { display: inline-flex; align-items: center; gap: 6px; min-height: 28px; padding: 0 10px; border: 1px solid var(--sv2-border); border-radius: 999px; background: var(--sv2-surface-2); font-size: var(--sv2-fs-xs); font-weight: 600; }
    .channel.free { border-color: var(--sv2-accent); }
    .channel a { color: var(--sv2-text); }
    .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    @container (min-width: 600px) {
      li { grid-template-columns: 48px minmax(0, 1fr) minmax(0, 44%); }
      .channels { grid-column: 3; justify-content: flex-end; }
    }
  `,
})
export class Sv2OnTvListComponent {
  readonly matches = input.required<readonly OnTvMatch[]>();
  readonly noChannel = input.required<string>();
  protected readonly hhmm = hhmm;
  protected readonly link = sv2Link;
}
