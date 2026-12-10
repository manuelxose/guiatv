import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { FreeFootballChannelDTO, FreeMatchDTO } from '../../api/models';
import { hhmm } from '../tonight/tonight-page.utils';

/** F4: one day's free-to-air matches. Plain links, also used in the iframe, where they must leave it (`external`). */
@Component({
  selector: 'app-free-football-table',
  standalone: true,
  template: `
    <table>
      <caption>{{ caption() }}</caption>
      <thead><tr><th scope="col">Hora</th><th scope="col">Partido</th><th scope="col">Canal</th></tr></thead>
      <tbody>
        @for (match of matches(); track match.start + match.home) {
        <tr>
          <td><time [attr.datetime]="match.start">{{ hhmm(match.start) }}</time></td>
          <th scope="row">{{ match.home }} - {{ match.away }}<small>{{ match.competition }}@if (match.round) { · {{ match.round }}}@if (match.live) { · En directo}</small></th>
          <td>@for (channel of match.channels; track channel.id) {<span><a [href]="channel.path" [attr.target]="external() ? '_blank' : null" [attr.rel]="external() ? 'noopener' : null">{{ channelText(channel) }}</a></span>}</td>
        </tr>
        }
      </tbody>
    </table>
  `,
  styles: `
    table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: .875rem; }
    caption { padding-bottom: 6px; text-align: left; font-weight: 700; }
    caption::first-letter { text-transform: uppercase; }
    th, td { padding: 8px 6px; border-bottom: 1px solid var(--ff-line, var(--sv2-border)); text-align: left; vertical-align: top; }
    thead th, small { color: var(--ff-muted, var(--sv2-text-muted)); font-size: .75rem; }
    tbody th { font-weight: 700; overflow-wrap: anywhere; }
    small { display: block; font-weight: 400; }
    time { font-weight: 700; font-variant-numeric: tabular-nums; }
    thead th:first-child { width: 56px; }
    thead th:last-child { width: 34%; }
    span { display: block; }
    a { color: inherit; }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FreeFootballTableComponent {
  readonly caption = input.required<string>();
  readonly matches = input.required<FreeMatchDTO[]>();
  readonly external = input(false);
  readonly hhmm = hhmm;
  readonly channelText = channelText;
}

/** "Teledeporte", "TV3 (Cataluña)" */
export const channelText = ({ name, region }: FreeFootballChannelDTO): string => (region ? `${name} (${region})` : name);
