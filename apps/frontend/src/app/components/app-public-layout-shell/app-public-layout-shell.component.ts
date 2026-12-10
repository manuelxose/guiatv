import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterModule } from '@angular/router';
import { filter } from 'rxjs';
import { PortalPublicShellSection } from '../../config/portal-navigation.config';
import { APP_PATHS, normalizePath } from '../../config/route-map';
import { UnifiedPortalShellComponent } from '../unified-portal-shell/unified-portal-shell.component';
import { PortalContextNavComponent } from '../portal-context-nav/portal-context-nav.component';

type PublicShellTone = 'home' | 'live' | 'discover' | 'streaming' | 'sports' | 'editorial' | 'rankings';

@Component({
  selector: 'app-public-layout-shell',
  standalone: true,
  imports: [CommonModule, RouterModule, UnifiedPortalShellComponent, PortalContextNavComponent],
  templateUrl: './app-public-layout-shell.component.html',
  styleUrl: './app-public-layout-shell.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppPublicLayoutShellComponent {
  private readonly router = inject(Router);
  readonly currentUrl = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd)
    ),
    { initialValue: null }
  );
  readonly normalizedPath = computed(() =>
    normalizePath(this.currentUrl()?.urlAfterRedirects || this.router.url)
  );
  readonly section = computed<PortalPublicShellSection>(() => resolvePublicShellSection(this.normalizedPath()));
  // Pages render their own full breadcrumb; a shell-level one only ever said "Inicio" and doubled it.
  readonly breadcrumbItems = computed(() => [] as { name: string; url: string }[]);
  readonly tone = computed<PublicShellTone>(() => {
    const section = this.section();
    switch (section) {
      case 'live':
      case 'discover':
      case 'streaming':
      case 'sports':
      case 'editorial':
      case 'rankings':
        return section;
      default:
        return 'discover';
    }
  });
}

function resolvePublicShellSection(path: string): PortalPublicShellSection {
  if (
    path === '/canales' ||
    path.startsWith('/canales/') ||
    path.startsWith('/programacion-tv/ver-canal') ||
    path.startsWith('/programacion-tv/en-directo') ||
    path === APP_PATHS.tonight
  ) {
    return 'live';
  }

  if (
    path.startsWith(APP_PATHS.platforms) ||
    path.startsWith(APP_PATHS.streamingComparison)
  ) {
    return 'streaming';
  }

  if (path.startsWith(APP_PATHS.sports)) {
    return 'sports';
  }

  if (path.startsWith(APP_PATHS.blog) || path.startsWith(APP_PATHS.pressKit) || path.startsWith(APP_PATHS.about) || path.startsWith(APP_PATHS.developers)) {
    return path.startsWith(APP_PATHS.top10) ? 'rankings' : 'editorial';
  }

  if (
    path.startsWith(APP_PATHS.explore) ||
    path.startsWith(APP_PATHS.movies) ||
    path.startsWith(APP_PATHS.series) ||
    path.startsWith(APP_PATHS.stats) ||
    path.startsWith('/contenido/') ||
    path.startsWith('/peliculas/') ||
    path.startsWith('/series/') ||
    path.startsWith('/programas/') ||
    path.startsWith('/detalles/') ||
    path.startsWith('/pelicula-details/')
  ) {
    return 'discover';
  }

  return 'generic';
}
