import { Component, OnInit, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PanelNavComponent } from '../../components/panel-nav/panel-nav.component';
import { PanelShellComponent } from '../../components/panel-shell/panel-shell.component';
import { TV_SECTION_LINKS } from '../../config/tv-section-nav';
import { MetaService } from '../../services/meta.service';

const SITE = 'https://guiaprogramaciontv.com';

interface Endpoint {
  path: string;
  description: string;
}

/** /developers — public API and widget entry point, on the portal shell like /embed. */
@Component({
  selector: 'app-developers',
  standalone: true,
  imports: [RouterLink, PanelShellComponent, PanelNavComponent],
  templateUrl: './developers.component.html',
  // Same documentation layout as /embed: one stylesheet for both doc pages.
  styleUrls: ['../embed-page/embed-page.component.scss'],
})
export class DevelopersComponent implements OnInit {
  private readonly metaService = inject(MetaService);

  readonly sideLinks = TV_SECTION_LINKS;

  readonly endpoints: Endpoint[] = [
    { path: '/v2/widget/grid', description: 'Parrilla canales × horas para una ventana de tiempo (contrato Widget Grid v1, CORS abierto).' },
    { path: '/v2/tv/read', description: 'Programación del día: vistas de día, ahora, siguiente, noche y búsqueda.' },
    { path: '/v2/tv/read/channels', description: 'Canales con su grupo, tipo y orden.' },
    { path: '/v2/tv/read/channels/:channelId', description: 'Programación de un canal para una fecha (date=today, tomorrow o AAAAMMDD).' },
    { path: '/v2/tv/read/items/:airingId', description: 'Ficha de una emisión concreta.' },
    { path: '/v2/tv/surface/guide', description: 'La guía completa en una sola llamada, como la usa la parrilla de la web.' },
    { path: '/v2/discovery/search', description: 'Búsqueda unificada de TV y streaming.' },
    { path: '/v2/discovery/browse', description: 'Listados de películas y series con filtros.' },
    { path: '/v2/content/:id', description: 'Ficha de una película, serie o programa.' },
    { path: '/v2/catalog/platforms', description: 'Plataformas de streaming disponibles en los filtros.' },
    { path: '/v2/oembed', description: 'Respuesta oEmbed del widget para CMS y vistas previas.' },
  ];

  readonly curlExample = `curl -s "${SITE}/v2/widget/grid?group=tdt&hours=4&limit=5" \\
  -H "Accept: application/json"`;

  readonly jsExample = `const response = await fetch('${SITE}/v2/tv/read/channels/la_1?date=today');
const { data } = await response.json();
console.log(data.items.map((item) => item.program.title));`;

  readonly pythonExample = `import requests

response = requests.get('${SITE}/v2/tv/read/channels/la_1', params={'date': 'today'})
items = response.json()['data']['items']`;

  readonly responseExample = `{
  "success": true,
  "data": { "date": "20261203", "view": "day", "items": [ … ] },
  "meta": { "timestamp": "2026-12-03T19:00:00.000Z" }
}`;

  ngOnInit(): void {
    this.metaService.setMetaTags({
      title: 'API pública y widget para desarrolladores | Guía TV',
      description:
        'Endpoints públicos de Guía TV para canales, programación y catálogo, y el widget de parrilla para insertar en tu web.',
      canonicalUrl: '/developers',
    });
  }
}
