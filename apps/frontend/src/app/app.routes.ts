import { inject } from '@angular/core';
import { Router, Routes } from '@angular/router';
import { BLOG_ROUTES } from './blog/blog.routes';
import { adminGuard } from './guards/admin.guard';
import { NotFoundComponent } from './pages/not-found/not-found.component';

export const routes: Routes = [
  {
    path: '',
    loadComponent: () =>
      import('./pages/home/home.component').then((m) => m.HomeComponent),
    // Same as the meta title set by HomeComponent: the router's title would otherwise replace it.
    title: 'Programación TV hoy: qué echan ahora y esta noche en España',
    data: { layout: 'portal-page' },
  },
  {
    path: 'iniciar-sesion',
    loadComponent: () =>
      import('./pages/auth/login/login.component').then(
        (m) => m.LoginComponent
      ),
    title: 'Iniciar sesión - Guía TV',
    data: { robots: 'noindex, follow', layout: 'minimal-shell' },
  },
  {
    path: 'registro',
    loadComponent: () =>
      import('./pages/auth/register/register.component').then(
        (m) => m.RegisterComponent
      ),
    title: 'Registro - Guia TV',
    data: { robots: 'noindex, follow', layout: 'minimal-shell' },
  },
  {
    path: 'perfil',
    loadComponent: () =>
      import('./pages/user-area/user-area.component').then(
        (m) => m.UserAreaComponent
      ),
    // No route title: the page sets its own (the router would overwrite it on every tab change).
    data: { robots: 'noindex, nofollow', layout: 'portal-page' },
  },
  {
    path: 'mi-cuenta',
    redirectTo: 'perfil',
    pathMatch: 'full',
  },
  // The social feed is gone; old links land on the profile.
  { path: 'comunidad', redirectTo: 'perfil', pathMatch: 'full' },
  {
    path: 'perfil/:userId',
    loadComponent: () =>
      import('./pages/public-profile/public-profile.component').then(
        (m) => m.PublicProfileComponent
      ),
    // No route title: the page sets the person's name.
    data: { layout: 'portal-page' },
  },
  {
    path: 'para-ti',
    loadComponent: () =>
      import('./pages/for-you/for-you.component').then(
        (m) => m.ForYouComponent
      ),
    // No route title: the page sets its own (noindex) meta.
    data: { robots: 'noindex, nofollow', layout: 'portal-page' },
  },
  {
    path: 'admin',
    loadComponent: () =>
      import('./pages/admin/admin.component').then((m) => m.AdminComponent),
    title: 'Admin - Guia TV',
    canActivate: [adminGuard],
    // Admin is a separate operations-console surface from the consumer app —
    // it must not inherit the consumer public layout shell (header/footer/
    // rail/mobile nav/chatbot). See AppComponent's 'admin-shell' switch case.
    data: { robots: 'noindex, nofollow', layout: 'admin-shell' },
  },
  {
    path: 'programacion-tv/series',
    loadComponent: () =>
      import('./pages/content-page/content-page.component').then((m) => m.ContentPageComponent),
    title: 'Series - Guía TV',
    data: { type: 'series', layout: 'portal-page' }
  },
  {
    path: 'programacion-tv/peliculas',
    loadComponent: () =>
      import('./pages/content-page/content-page.component').then(
        (m) => m.ContentPageComponent
      ),
    title: 'Películas - Guía TV',
    data: { type: 'movies', layout: 'portal-page' }
  },
  // F1. No route titles: these pages set them from their data.
  {
    path: 'programacion-tv/esta-noche',
    loadComponent: () => import('./pages/tonight/tonight-page.component').then((m) => m.TonightPageComponent),
    data: { layout: 'portal-page' },
  },
  {
    path: 'programacion-tv/peliculas/esta-noche',
    loadComponent: () => import('./pages/tonight/films-page.component').then((m) => m.FilmsPageComponent),
    data: { layout: 'portal-page' },
  },
  {
    path: 'programacion-tv/peliculas/:date',
    loadComponent: () => import('./pages/tonight/films-page.component').then((m) => m.FilmsPageComponent),
    data: { layout: 'portal-page' },
  },
  {
    path: 'canales/:id/esta-noche',
    loadComponent: () => import('./pages/tonight/tonight-page.component').then((m) => m.TonightPageComponent),
    data: { layout: 'portal-page' },
  },
  {
    path: 'programacion-tv/en-directo',
    loadComponent: () =>
      import('./pages/tv-guide/tv-guide.component').then((m) => m.TvGuideComponent),
    // No route title: the page sets it from its filters, and the router would reset it on every filter link.
    data: { layout: 'portal-page' },
  },
  {
    path: 'canales',
    loadComponent: () =>
      import('./pages/channel-catalog/channel-catalog.component').then(
        (m) => m.ChannelCatalogComponent
      ),
    title: 'Canales de televisión - Guía TV',
    data: { layout: 'portal-page' },
  },
  {
    path: 'canales/:id',
    loadComponent: () =>
      import('./pages/canal-completo/canal-completo.component').then(
        (m) => m.CanalCompletoComponent
      ),
    // No route title: the page sets it from its day filter, and the router would reset it on every filter link.
    data: { layout: 'portal-page' },
  },
  {
    path: 'programacion-tv/ver-canal/:id',
    // Opens the channel page with the online player already playing (D-027).
    redirectTo: ({ params }) => inject(Router).createUrlTree(['/canales', params['id']], { queryParams: { directo: 1 } }),
    pathMatch: 'full',
  },
  {
    path: 'programacion-tv/que-ver-hoy',
    loadComponent: () => import('./pages/que-ver/que-ver.component').then((m) => m.QueVerComponent),
    // No route title: the page sets it from its filters, and the router would reset it on every filter link.
    data: { layout: 'portal-page' },
  },
  {
    path: 'plataformas',
    loadComponent: () => import('./pages/plataformas/plataformas.component').then((m) => m.PlataformasComponent),
    // No route title: the page sets it from its filters, and the router would reset it on every filter link.
    data: { layout: 'portal-page' },
  },
  {
    // F4. Before the football section, whose routes would take it. No route title: the page sets it from its data.
    path: 'deportes/futbol/en-abierto',
    loadComponent: () => import('./pages/free-football/free-football-page.component').then((m) => m.FreeFootballPageComponent),
    data: { layout: 'portal-page' },
  },
  {
    // Sports v2: the football section (docs/sports-v2/ROUTES.md). Legacy FOOTBALL_ROUTES is no longer mounted.
    path: 'deportes/futbol',
    loadChildren: () => import('./sports-v2/sports-v2.routes').then((m) => m.SPORTS_V2_ROUTES),
    // Same layout as every section: the app's bottom bar and assistant; the frame is app-panel-shell.
    data: { layout: 'portal-page' },
  },
  {
    path: 'deportes',
    pathMatch: 'full',
    redirectTo: 'deportes/futbol',
  },
  {
    path: 'contenido/:catalogId',
    loadComponent: () =>
      import('./pages/catalog-detail/catalog-detail.component').then(
        (m) => m.CatalogDetailComponent
      ),
    title: 'Contenido - Guía TV',
    data: { layout: 'portal-page' },
  },
  {
    path: 'ver-canal/:id',
    // Opens the channel page with the online player already playing (D-027).
    redirectTo: ({ params }) => inject(Router).createUrlTree(['/canales', params['id']], { queryParams: { directo: 1 } }),
    pathMatch: 'full',
  },
  // Legacy single-parameter detail routes (redirect to canonical slug routes)
  {
    path: 'detalles/:id',
    loadComponent: () =>
      import('./pages/catalog-detail/catalog-detail.component').then(
        (m) => m.CatalogDetailComponent
      ),
    title: 'Detalles del Programa - Guía TV',
    data: { legacyCatalogMode: 'program', robots: 'noindex, follow', layout: 'portal-page' },
  },
  {
    path: 'pelicula-details/:id',
    loadComponent: () =>
      import('./pages/catalog-detail/catalog-detail.component').then(
        (m) => m.CatalogDetailComponent
      ),
    title: 'Películas - Detalle - Guía TV',
    data: { legacyCatalogMode: 'movie', robots: 'noindex, follow', layout: 'portal-page' },
  },

  // SEO-friendly movie route: slug-only (no id exposed)
  {
    path: 'peliculas/:slug',
    loadComponent: () =>
      import('./pages/entity-detail/entity-detail.component').then(
        (m) => m.EntityDetailComponent
      ),
    title: 'Películas - Detalle - Guía TV',
    data: { contentType: 'movie', layout: 'portal-page' }
  },
  {
    path: 'series/:slug',
    loadComponent: () =>
      import('./pages/entity-detail/entity-detail.component').then(
        (m) => m.EntityDetailComponent
      ),
    title: 'Series - Detalle - Guía TV',
    data: { contentType: 'series', layout: 'portal-page' }
  },

  // SEO-friendly program route: slug-only (no id exposed)
  {
    path: 'programas/:slug',
    loadComponent: () =>
      import('./pages/entity-detail/entity-detail.component').then(
        (m) => m.EntityDetailComponent
      ),
    title: 'Programas - Detalle - Guía TV',
    data: { contentType: 'program', layout: 'portal-page' }
  },

  // Pre-2026-10-20 URLs (the HTTP 301s live in scripts/ssr-server.mjs; these cover in-app navigation).
  { path: 'programacion-tv/guia-canales', redirectTo: 'programacion-tv/en-directo', pathMatch: 'full' },
  {
    path: 'guias',
    children: BLOG_ROUTES && BLOG_ROUTES.length ? BLOG_ROUTES[0].children : [],
    // No route title: each Guías page sets its own (a route title would override it on navigation).
    data: { layout: 'portal-page' },
  },
  { path: 'editorial/categoria/:slug', redirectTo: 'guias/categoria/:slug', pathMatch: 'full' },
  { path: 'editorial/:slug', redirectTo: 'guias/:slug', pathMatch: 'full' },
  { path: 'editorial', redirectTo: 'guias', pathMatch: 'full' },
  { path: 'blog/top10', redirectTo: 'guias/rankings', pathMatch: 'full' },
  { path: 'blog/categoria/:slug', redirectTo: 'guias/categoria/:slug', pathMatch: 'full' },
  { path: 'blog/:slug', redirectTo: 'guias/:slug', pathMatch: 'full' },
  { path: 'blog', redirectTo: 'guias', pathMatch: 'full' },
  {
    path: 'program-full-details/:id',
    loadComponent: () =>
      import('./pages/catalog-detail/catalog-detail.component').then(
        (m) => m.CatalogDetailComponent
      ),
    title: 'Detalles del Programa - Guía TV',
    data: { legacyCatalogMode: 'program', robots: 'noindex, follow', layout: 'portal-page' },
  },
  {
    path: 'sobre-nosotros',
    loadComponent: () =>
      import('./pages/about/about.component').then((m) => m.AboutComponent),
    title: 'Sobre Nosotros - Guía TV',
    data: { layout: 'public-shell' },
  },
  {
    path: 'prensa',
    loadComponent: () =>
      import('./pages/press-kit/press-kit.component').then(
        (m) => m.PressKitComponent
      ),
    title: 'Kit de Prensa - Guía TV',
    data: { layout: 'public-shell' },
  },
  {
    path: 'comparador-streaming',
    loadComponent: () =>
      import('./pages/streaming-comparison/streaming-comparison.component').then((m) => m.StreamingComparisonComponent),
    // No route title: the page sets its own meta title.
    data: { layout: 'portal-page' },
  },
  {
    path: 'developers',
    loadComponent: () =>
      import('./pages/developers/developers.component').then(
        (m) => m.DevelopersComponent
      ),
    title: 'API pública y widget para desarrolladores | Guía TV',
    data: { layout: 'portal-page' },
  },
  {
    path: 'embed/programacion',
    loadComponent: () =>
      import('./pages/embed-page/embed-program-guide.component').then(
        (m) => m.EmbedProgramGuideComponent
      ),
    title: 'Widget de Programación - Guía TV',
    data: { layout: 'minimal-shell' },
  },
  {
    path: 'embed/esta-noche',
    loadComponent: () => import('./pages/tonight/embed-tonight.component').then((m) => m.EmbedTonightComponent),
    data: { layout: 'minimal-shell' },
  },
  {
    path: 'embed/futbol-en-abierto',
    loadComponent: () => import('./pages/free-football/embed-free-football.component').then((m) => m.EmbedFreeFootballComponent),
    data: { layout: 'minimal-shell' },
  },
  {
    path: 'embed',
    loadComponent: () =>
      import('./pages/embed-page/embed-page.component').then(
        (m) => m.EmbedPageComponent
      ),
    title: 'Widget de parrilla de programación TV para tu web | Guía TV',
    data: { layout: 'portal-page' },
  },
  {
    // F4. No route title: the page sets it from its data.
    path: 'informes/tdt/:month',
    loadComponent: () => import('./pages/tv-report/tv-report-page.component').then((m) => m.TvReportPageComponent),
    data: { layout: 'portal-page' },
  },
  {
    path: 'tendencias',
    loadComponent: () =>
      import('./pages/stats/stats.component').then(
        (m) => m.StatsComponent
      ),
    // No route title: the page sets it (the router title would override the meta title).
    data: { layout: 'portal-page' },
  },
  {
    path: 'avisolegal',
    loadComponent: () =>
      import('./pages/legal/legal-notice/legal-notice.component').then(
        (m) => m.LegalNoticeComponent
      ),
    title: 'Aviso legal | Guía TV',
    data: { layout: 'minimal-shell', description: 'Aviso legal de Guía Programación TV: titular del servicio, datos de contacto, condiciones de uso y propiedad intelectual.' },
  },
  {
    path: 'contacto',
    loadComponent: () => import('./pages/trust/trust-pages').then((m) => m.ContactPageComponent),
    title: 'Contacto - Guía TV',
  },
  {
    path: 'metodologia',
    loadComponent: () => import('./pages/trust/trust-pages').then((m) => m.MethodologyPageComponent),
    title: 'Metodología - Guía TV',
  },
  {
    path: 'equipo',
    loadComponent: () => import('./pages/trust/trust-pages').then((m) => m.TeamPageComponent),
    title: 'Equipo - Guía TV',
  },
  {
    path: 'politica-editorial',
    loadComponent: () => import('./pages/editorial-policy/editorial-policy.component').then(
      (m) => m.EditorialPolicyComponent
    ),
    title: 'Política editorial - Guía TV',
    data: { layout: 'minimal-shell' },
  },
  {
    path: 'privacidad',
    loadComponent: () =>
      import('./pages/legal/privacy/privacy.component').then(
        (m) => m.PrivacyComponent
      ),
    title: 'Política de privacidad | Guía TV',
    data: { layout: 'minimal-shell', description: 'Política de privacidad de Guía Programación TV: qué datos personales tratamos, para qué, durante cuánto tiempo y cómo ejercer tus derechos.' },
  },
  {
    path: 'cookies',
    loadComponent: () =>
      import('./pages/legal/cookies/cookies.component').then(
        (m) => m.CookiesComponent
      ),
    title: 'Política de cookies | Guía TV',
    data: { layout: 'minimal-shell', description: 'Política de cookies de Guía Programación TV: qué cookies usamos, con qué finalidad y cómo aceptarlas, rechazarlas o configurarlas.' },
  },
  {
    path: 'terminos',
    loadComponent: () =>
      import('./pages/legal/terms/terms.component').then(
        (m) => m.TermsComponent
      ),
    title: 'Términos y condiciones | Guía TV',
    data: { layout: 'minimal-shell', description: 'Términos y condiciones de uso de Guía Programación TV: reglas de uso del servicio, contenidos, responsabilidad y propiedad intelectual.' },
  },
  {
    path: 'accesibilidad',
    loadComponent: () =>
      import('./pages/legal/accessibility/accessibility.component').then(
        (m) => m.AccessibilityComponent
      ),
    title: 'Declaración de accesibilidad | Guía TV',
    data: { layout: 'minimal-shell', description: 'Declaración de accesibilidad de Guía Programación TV: nivel de conformidad, limitaciones conocidas y cómo comunicarnos un problema de acceso.' },
  },
  {
    path: 'sitemap',
    loadComponent: () =>
      import('./pages/legal/sitemap/sitemap.component').then(
        (m) => m.SitemapComponent
      ),
    title: 'Mapa del sitio - Guía TV',
    data: { robots: 'noindex, follow', layout: 'minimal-shell' },
  },
  {
    path: '**',
    component: NotFoundComponent,
    title: 'Página no encontrada - Guía TV',
    data: { layout: 'public-shell' },
  },
];
