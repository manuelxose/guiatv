import { Component, inject } from '@angular/core';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import { APP_PATHS } from '../../config/route-map';
import { MetaService } from '../../services/meta.service';
import { generateBreadcrumbSchema, serializeJsonLd } from '../../utils/utils';

// E1: the trust pages (contact, methodology, team). Facts only: figures come from the 3 Dec 2026 production audit,
// sources and cadences from the code (shared/config/epgSources.ts, jobs/index.ts). No named people (user, 2026-12-10).
const BASE_URL = 'https://guiaprogramaciontv.com';
export const CONTACT_EMAIL = 'soporte@tecnoriasl.com';
const ORG = { '@id': `${BASE_URL}/#organization` };

/** The page's own node plus its breadcrumb, as JSON-LD script tags. */
export function trustPageSchema(type: 'ContactPage' | 'AboutPage' | 'WebPage', path: string, name: string, description: string): string {
  const url = `${BASE_URL}${path}`;
  const page = {
    '@context': 'https://schema.org', '@type': type, '@id': `${url}#webpage`, url, name, description, inLanguage: 'es-ES',
    isPartOf: { '@id': `${BASE_URL}/#website` }, about: ORG, ...(type === 'WebPage' ? {} : { mainEntity: ORG }),
  };
  const crumbs = generateBreadcrumbSchema([{ name: 'Inicio', url: '/' }, { name, url: path }], BASE_URL);
  return [page, crumbs].map((s) => `<script type="application/ld+json">${serializeJsonLd(s)}</script>`).join('');
}

abstract class TrustPage {
  readonly ld: SafeHtml;
  protected constructor(type: 'ContactPage' | 'AboutPage' | 'WebPage', path: string, name: string, title: string, description: string) {
    inject(MetaService).setMetaTags({ title, description, canonicalUrl: path });
    this.ld = inject(DomSanitizer).bypassSecurityTrustHtml(trustPageSchema(type, path, name, description));
  }
}

const SHELL = 'mx-auto max-w-3xl space-y-8 px-4 py-12 leading-7 text-[var(--portal-text)]';
const H2 = 'text-xl font-semibold';
const LINK = 'underline';

@Component({
  selector: 'app-contact-page',
  standalone: true,
  imports: [RouterLink],
  template: `
    <div [innerHTML]="ld"></div>
    <article class="${SHELL}">
      <nav aria-label="Migas de pan" class="text-sm"><a routerLink="/" class="${LINK}">Inicio</a> › Contacto</nav>
      <h1 class="text-3xl font-bold">Contacto</h1>
      <p>Guía Programación TV es un proyecto de <a class="${LINK}" href="https://tecnoriasl.com/" rel="noopener">TecnoRia</a>.
        Para cualquier consulta sobre la guía, sus datos o sus artículos, escríbenos a
        <a class="${LINK} font-semibold" href="mailto:${CONTACT_EMAIL}">soporte&#64;tecnoriasl.com</a>.</p>

      <section class="space-y-3" aria-labelledby="c-error">
        <h2 id="c-error" class="${H2}">Avisar de un error</h2>
        <p>Si un horario, un canal, una sinopsis o un dato de un artículo no es correcto, envíanos:</p>
        <ul class="list-disc space-y-1 pl-6">
          <li>la dirección (URL) de la página donde lo has visto;</li>
          <li>qué dato es incorrecto y cuál es el correcto;</li>
          <li>si lo tienes, un enlace a la fuente que lo confirma (la web de la cadena, la plataforma o la competición).</li>
        </ul>
        <p>Cómo comprobamos y corregimos los avisos está explicado en la <a routerLink="/metodologia" fragment="correcciones" class="${LINK}">metodología</a>
          y, para los artículos, en la <a routerLink="/politica-editorial" class="${LINK}">política editorial</a>.</p>
      </section>

      <section class="space-y-3" aria-labelledby="c-other">
        <h2 id="c-other" class="${H2}">Otras consultas</h2>
        <ul class="list-disc space-y-1 pl-6">
          <li><strong>Tu cuenta, avisos o favoritos:</strong> escríbenos desde el correo con el que te registraste.</li>
          <li><strong>Privacidad y datos personales:</strong> la <a routerLink="/privacidad" class="${LINK}">política de privacidad</a> explica cómo ejercer tus derechos.</li>
          <li><strong>Datos legales del titular:</strong> en el <a routerLink="/avisolegal" class="${LINK}">aviso legal</a>.</li>
          <li><strong>Medios y prensa:</strong> el <a routerLink="/prensa" class="${LINK}">kit de prensa</a> reúne logotipos y descripción del servicio.</li>
        </ul>
      </section>

      <section class="space-y-3" aria-labelledby="c-who">
        <h2 id="c-who" class="${H2}">Quién responde</h2>
        <p>Los mensajes los atiende el equipo de Guía Programación TV en TecnoRia. Quién hace cada tarea está en
          <a routerLink="/equipo" class="${LINK}">Equipo</a>.</p>
      </section>
    </article>
  `,
})
export class ContactPageComponent extends TrustPage {
  constructor() {
    super('ContactPage', '/contacto', 'Contacto', 'Contacto | Guía Programación TV',
      'Cómo contactar con Guía Programación TV: correo de soporte, cómo avisar de un error en un horario o un artículo y a quién dirigir otras consultas.');
  }
}

@Component({
  selector: 'app-methodology-page',
  standalone: true,
  imports: [RouterLink],
  template: `
    <div [innerHTML]="ld"></div>
    <article class="${SHELL}">
      <nav aria-label="Migas de pan" class="text-sm"><a routerLink="/" class="${LINK}">Inicio</a> › Metodología</nav>
      <h1 class="text-3xl font-bold">Metodología: de dónde salen nuestros datos</h1>
      <p>Esta página explica de dónde vienen los horarios, las fichas y las imágenes de Guía Programación TV, cada cuánto
        se actualizan y cómo corregimos los errores. Las cifras son de la revisión del 3 de diciembre de 2026.</p>

      <section class="space-y-3" aria-labelledby="m-horarios">
        <h2 id="m-horarios" class="${H2}">Horarios de televisión</h2>
        <p>La parrilla se construye a partir de tres guías electrónicas de programación (EPG) públicas en formato XMLTV:</p>
        <ul class="list-disc space-y-1 pl-6">
          <li><a class="${LINK}" href="https://iptv-epg.org/" rel="noopener">iptv-epg.org</a>, que decide qué canales aparecen en la guía;</li>
          <li><a class="${LINK}" href="https://github.com/davidmuma/EPG_dobleM" rel="noopener">EPG dobleM</a>, un proyecto comunitario;</li>
          <li><a class="${LINK}" href="https://www.tdtchannels.com/" rel="noopener">TDTChannels</a>.</li>
        </ul>
        <p>Cuando dos guías no coinciden en el horario de un canal, manda la que más se parece a la programación real de las
          cadenas. Lo medimos comparándolas con las webs de las cadenas: el 1 de diciembre de 2026 coincidían en un 84 % (dobleM),
          un 88 % (TDTChannels, en sus 8 canales) y un 69 % (iptv-epg.org). Cada canal tiene una sola línea de tiempo: si dos
          emisiones se solapan, se queda la de la fuente prioritaria.</p>
        <p>Las guías se descargan <strong>cada seis horas</strong> y la parrilla se recalcula a continuación. Si una cadena cambia
          su programación a última hora, el cambio llega con la siguiente descarga. Los horarios son de la España peninsular.</p>
      </section>

      <section class="space-y-3" aria-labelledby="m-cifras">
        <h2 id="m-cifras" class="${H2}">Lo que hay en la base de datos</h2>
        <ul class="list-disc space-y-1 pl-6">
          <li>1.068 canales en el registro, entre TDT nacional, autonómicos, de pago y extranjeros.</li>
          <li>1,15 millones de emisiones guardadas desde marzo de 2026, con su historial por canal y hora.</li>
          <li>20.942 películas y series en el catálogo, de ellas unas 12.300 enlazadas con TMDB.</li>
        </ul>
        <p>No todos los canales del registro tienen la misma calidad de datos. Por eso no todas las fichas de programa se
          ofrecen a los buscadores: solo las que tienen información propia suficiente.</p>
      </section>

      <section id="informes" class="space-y-3" aria-labelledby="m-informes">
        <h2 id="m-informes" class="${H2}">Informes mensuales de la TDT</h2>
        <p>Cada madrugada guardamos la parrilla del día que termina. Los informes de
          <a routerLink="${APP_PATHS.latestTvReport}" class="${LINK}">lo más programado en la TDT</a> suman esos días, para los canales nacionales, cuando el mes ha terminado:</p>
        <ul class="list-disc space-y-1 pl-6">
          <li>un pase es una emisión anunciada; cada episodio y cada repetición cuentan;</li>
          <li>si dos guías anuncian emisiones que se pisan en más de la mitad del tiempo, se queda la que confirman más guías;</li>
          <li>los episodios se agrupan por el título de la serie;</li>
          <li>una película cuenta si su hueco dura entre 70 minutos y cinco horas, y entra en la lista a partir de cuatro pases;</li>
          <li>la teletienda y los espacios sin título propio no entran en las listas, pero sí en las horas de cada canal.</li>
        </ul>
        <p>Son datos de lo anunciado: no miden audiencia ni recogen los cambios de última hora. Las cifras de un informe publicado
          no cambian solas; si corregimos un error, lo indicamos en el propio informe.</p>
      </section>

      <section class="space-y-3" aria-labelledby="m-tmdb">
        <h2 id="m-tmdb" class="${H2}">Fichas de películas y series: TMDB</h2>
        <p>Las películas y series se enlazan con <a class="${LINK}" href="https://www.themoviedb.org/" rel="noopener">The Movie Database (TMDB)</a>,
          de donde tomamos la sinopsis, el reparto, los géneros, las temporadas y los carteles. Los detalles de las obras
          enlazadas se actualizan cada día. Un título solo se enlaza cuando coincide con la obra de TMDB; si hay dudas
          (dos obras con el mismo título, por ejemplo), la ficha se queda sin enlazar.</p>
        <p class="rounded-lg border border-[var(--portal-border)] p-4 text-sm">Este producto usa la API de TMDB, pero TMDB no lo
          respalda ni lo certifica.</p>
      </section>

      <section class="space-y-3" aria-labelledby="m-img">
        <h2 id="m-img" class="${H2}">Imágenes</h2>
        <p>Los carteles de películas y series proceden de TMDB. Muchas imágenes de programas vienen de las propias guías
          electrónicas y de las cadenas, y pertenecen a sus titulares. Las ilustraciones generadas con inteligencia artificial
          que acompañan algunos artículos lo indican en su texto alternativo, como establece la
          <a routerLink="/politica-editorial" class="${LINK}">política editorial</a>.</p>
      </section>

      <section class="space-y-3" aria-labelledby="m-articulos">
        <h2 id="m-articulos" class="${H2}">Artículos y guías</h2>
        <p>Los artículos se firman como «Redacción Guía Programación TV» o, cuando los investigan y redactan agentes de
          inteligencia artificial, como «Redacción IA de Guía TV». Cómo se comprueban sus datos y quién aprueba su publicación
          está en la <a routerLink="/politica-editorial" class="${LINK}">política editorial</a>.</p>
      </section>

      <section id="correcciones" class="space-y-3" aria-labelledby="m-correcciones">
        <h2 id="m-correcciones" class="${H2}">Cómo corregimos los errores</h2>
        <ul class="list-disc space-y-1 pl-6">
          <li><strong>Horarios:</strong> un error que viene de una guía electrónica se corrige solo cuando la guía lo corrige, en
            la siguiente descarga. Si una fuente falla de forma repetida, revisamos el orden de prioridad de las fuentes.</li>
          <li><strong>Fichas:</strong> si una ficha está enlazada con la obra equivocada de TMDB, corregimos el enlace.</li>
          <li><strong>Artículos:</strong> se corrigen o se retiran; cualquier cambio en el texto vuelve a pasar la revisión, y las
            versiones anteriores se guardan.</li>
        </ul>
        <p>Para avisarnos de un error, sigue los pasos de <a routerLink="/contacto" class="${LINK}">Contacto</a>.</p>
      </section>

      <section class="space-y-3" aria-labelledby="m-quien">
        <h2 id="m-quien" class="${H2}">Quién lo revisa</h2>
        <p>El equipo técnico de TecnoRia vigila la ingesta de las guías y la calidad de los datos; la responsabilidad editorial
          es de la dirección de Guía Programación TV. Las funciones de cada uno están en <a routerLink="/equipo" class="${LINK}">Equipo</a>.</p>
      </section>
    </article>
  `,
})
export class MethodologyPageComponent extends TrustPage {
  constructor() {
    super('WebPage', '/metodologia', 'Metodología', 'Metodología: de dónde salen los horarios y las fichas | Guía Programación TV',
      'De dónde vienen los horarios (tres guías EPG públicas, cada seis horas), las fichas de TMDB y las imágenes de Guía Programación TV, y cómo corregimos los errores.');
  }
}

@Component({
  selector: 'app-team-page',
  standalone: true,
  imports: [RouterLink],
  template: `
    <div [innerHTML]="ld"></div>
    <article class="${SHELL}">
      <nav aria-label="Migas de pan" class="text-sm"><a routerLink="/" class="${LINK}">Inicio</a> › Equipo</nav>
      <h1 class="text-3xl font-bold">Equipo</h1>
      <p>Guía Programación TV es un proyecto de <a class="${LINK}" href="https://tecnoriasl.com/" rel="noopener">TecnoRia</a>,
        empresa tecnológica española. Estas son las funciones de las que depende la guía.</p>

      <section class="space-y-3" aria-labelledby="e-dir">
        <h2 id="e-dir" class="${H2}">Dirección y responsabilidad editorial</h2>
        <p>Decide qué se publica y con qué criterios, responde de las correcciones y fija si la publicación automática de
          artículos está activa y cuántos puede publicar al día. Sus criterios son la
          <a routerLink="/politica-editorial" class="${LINK}">política editorial</a>.</p>
      </section>

      <section class="space-y-3" aria-labelledby="e-datos">
        <h2 id="e-datos" class="${H2}">Datos y producto</h2>
        <p>El equipo técnico de TecnoRia mantiene la ingesta de las guías de programación, el registro de canales, el enlace con
          TMDB y la propia web. Revisa qué fuente manda en cada canal y qué fichas tienen datos suficientes para publicarse.
          El proceso está en la <a routerLink="/metodologia" class="${LINK}">metodología</a>.</p>
      </section>

      <section class="space-y-3" aria-labelledby="e-redaccion">
        <h2 id="e-redaccion" class="${H2}">Redacción</h2>
        <p>Los artículos firmados como «Redacción Guía Programación TV» son del equipo editorial. Los firmados como
          «Redacción IA de Guía TV» los investigan y redactan agentes de inteligencia artificial: cada dato debe apoyarse en una
          fuente descargada, un programa comprueba la cita y otro agente contrasta el borrador antes de publicarlo.</p>
      </section>

      <section class="space-y-3" aria-labelledby="e-sup">
        <h2 id="e-sup" class="${H2}">Supervisión humana</h2>
        <p>Una persona identificada aprueba los artículos que no se publican de forma automática, y la aprobación queda
          registrada con quién la dio y cuándo. Los casos dudosos, como un posible duplicado, siempre los decide una persona.</p>
      </section>

      <section class="space-y-3" aria-labelledby="e-contacto">
        <h2 id="e-contacto" class="${H2}">Contacto</h2>
        <p>Para escribir al equipo, consulta <a routerLink="/contacto" class="${LINK}">Contacto</a>.</p>
      </section>
    </article>
  `,
})
export class TeamPageComponent extends TrustPage {
  constructor() {
    super('AboutPage', '/equipo', 'Equipo', 'Equipo de Guía Programación TV',
      'Quién hace Guía Programación TV: un proyecto de TecnoRia con dirección editorial, equipo de datos y producto, redacción (humana y con IA) y supervisión humana.');
  }
}
