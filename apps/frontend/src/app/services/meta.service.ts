import { Injectable, Inject } from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';
import { DOCUMENT } from '@angular/common';
import { environment } from 'src/environments/environment';

@Injectable({
  providedIn: 'root',
})
export class MetaService {
  public url: string =
    environment.SITE_URL || 'https://guiaprogramaciontv.com';

  static readonly DEFAULT_OG_IMAGE = '/assets/og-image.jpg';

  constructor(
    private meta: Meta,
    private title: Title,
    @Inject(DOCUMENT) private document: Document
  ) {}

  /** Cut at a word boundary so search snippets and social cards do not truncate mid-word. */
  static clamp(text: string | undefined, max: number): string {
    const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
    if (clean.length <= max) return clean;
    return clean.slice(0, max - 1).replace(/\s+\S*$/, '').replace(/[,;:.\-–—\s]+$/, '') + '…';
  }

  setMetaTags(config: any) {
    config = { ...config, description: MetaService.clamp(config.description, 160) };
    // Set title using Angular's Title service
    this.title.setTitle(config.title);

    // Remove existing meta tags
    this.meta.removeTag('name="description"');
    this.meta.removeTag('property="og:title"');
    this.meta.removeTag('property="og:description"');
    this.meta.removeTag('name="viewport"');
    this.meta.removeTag('property="og:image"');
    this.meta.removeTag('property="og:image:width"');
    this.meta.removeTag('property="og:image:height"');
    this.meta.removeTag('property="og:type"');
    this.meta.removeTag('property="og:url"');
    this.meta.removeTag('property="og:site_name"');
    this.meta.removeTag('property="og:locale"');
    this.meta.removeTag('name="twitter:card"');
    this.meta.removeTag('name="twitter:site"');
    this.meta.removeTag('name="twitter:title"');
    this.meta.removeTag('name="twitter:description"');
    this.meta.removeTag('name="twitter:image"');
    this.meta.removeTag('property="article:published_time"');
    this.meta.removeTag('property="article:modified_time"');
    this.meta.removeTag('property="article:section"');
    this.meta.removeTag('name="robots"');
    this.meta.removeTag('name="ssr-status"');

    // Add new meta tags using Angular's Meta service
    this.meta.addTag({ name: 'description', content: config.description });

    // Open Graph - complete
    this.meta.addTag({ property: 'og:title', content: config.title });
    this.meta.addTag({ property: 'og:description', content: config.description });
    this.meta.addTag({ property: 'og:type', content: config.type || 'website' });
    this.meta.addTag({ property: 'og:site_name', content: 'Guía Programación TV' });
    this.meta.addTag({ property: 'og:locale', content: 'es_ES' });

    // og:image/twitter:image must be absolute per the Open Graph spec — unlike
    // canonicalUrl (resolved below), relative fallback paths (e.g. a local
    // /assets/... image) were being emitted as-is. Resolve them the same way.
    // Pages with no image of their own share the site card (1200×630) instead of none.
    const rawOgImg = config.ogImage || config.image || MetaService.DEFAULT_OG_IMAGE;
    const ogImg = rawOgImg && /^https?:\/\//i.test(rawOgImg)
      ? rawOgImg
      : rawOgImg
        ? this.url + (rawOgImg.startsWith('/') ? rawOgImg : `/${rawOgImg}`)
        : undefined;
    if (ogImg) {
      this.meta.addTag({ property: 'og:image', content: ogImg });
      this.meta.addTag({ property: 'og:image:width', content: '1200' });
      this.meta.addTag({ property: 'og:image:height', content: '630' });
    }

    // Twitter Card - complete
    this.meta.addTag({ name: 'twitter:card', content: config.twitterCard || 'summary_large_image' });
    this.meta.addTag({ name: 'twitter:site', content: '@gptv' });
    this.meta.addTag({ name: 'twitter:title', content: config.title });
    this.meta.addTag({ name: 'twitter:description', content: config.description });
    if (ogImg) {
      this.meta.addTag({ name: 'twitter:image', content: ogImg });
    }

    // Article metadata (for blog posts and content pages)
    if (config.publishedTime) {
      this.meta.addTag({ property: 'article:published_time', content: config.publishedTime });
    }
    if (config.modifiedTime) {
      this.meta.addTag({ property: 'article:modified_time', content: config.modifiedTime });
    }
    if (config.section) {
      this.meta.addTag({ property: 'article:section', content: config.section });
    }

    this.meta.addTag({ name: 'viewport', content: 'width=device-width, initial-scale=1' });

    // Set robots meta tag (per-page control for noindex)
    const robotsContent = config.robots || 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1';
    this.meta.addTag({ name: 'robots', content: robotsContent });

    // SSR status code marker — server.ts reads this to set HTTP status
    if (config.httpStatus) {
      this.meta.addTag({ name: 'ssr-status', content: String(config.httpStatus) });
    }

    // Handle canonical URL safely
    if (this.document && config.canonicalUrl) {
      // Strip query params and fragments from canonical URL
      const cleanPath = config.canonicalUrl.split('?')[0].split('#')[0];

      // Remove existing canonical link
      const existingCanonical = this.document.querySelector('link[rel="canonical"]');
      if (existingCanonical) {
        existingCanonical.remove();
      }

      // Add new canonical link with absolute URL
      const linkElement = this.document.createElement('link');
      linkElement.setAttribute('rel', 'canonical');
      linkElement.setAttribute('href', this.url + cleanPath);
      this.document.head.appendChild(linkElement);

      // Set og:url matching canonical
      this.meta.addTag({ property: 'og:url', content: this.url + cleanPath });

      // oEmbed discovery link for WordPress/CMS auto-embed
      this.setOembedLink(this.url + cleanPath);
    } else if (this.document && config.canonicalUrl === null) {
      // Error and not-found states declare no canonical: the requested path is not a page to consolidate on.
      this.document.querySelector('link[rel="canonical"]')?.remove();
      this.document.querySelector('link[type="application/json+oembed"]')?.remove();
    }
  }

  /**
   * Data for the route could not be loaded. On the server this makes ssr-server answer
   * 503 + no-store + noindex instead of caching a 200 page that shows an error state.
   */
  markUnavailable(title: string): void {
    this.setMetaTags({
      title,
      description: 'Este contenido no está disponible temporalmente. Vuelve a intentarlo en unos minutos.',
      canonicalUrl: null,
      robots: 'noindex, nofollow',
      httpStatus: 503,
    });
  }

  private setOembedLink(pageUrl: string): void {
    // Remove existing oEmbed link
    const existing = this.document.querySelector('link[type="application/json+oembed"]');
    if (existing) {
      existing.remove();
    }

    const oembedLink = this.document.createElement('link');
    oembedLink.setAttribute('rel', 'alternate');
    oembedLink.setAttribute('type', 'application/json+oembed');
    oembedLink.setAttribute(
      'href',
      `${this.url}/v2/oembed?url=${encodeURIComponent(pageUrl)}&format=json`
    );
    oembedLink.setAttribute('title', 'oEmbed');
    this.document.head.appendChild(oembedLink);
  }

  /**
   * Opens the DNS/TCP/TLS connection to a third-party image origin (e.g. a
   * streaming platform's artwork host) as early as possible, before the
   * browser would otherwise discover the <img> tag itself. Meant for the
   * page's actual LCP candidate — an image hosted on a cold origin the page
   * hasn't connected to yet can lose hundreds of ms to connection setup
   * alone. Idempotent: safe to call again with the same or a different URL
   * (e.g. a hero carousel rotating between platforms) without piling up
   * duplicate hints.
   */
  preconnectImageOrigin(imageUrl: string | null | undefined): void {
    if (!imageUrl) return;
    let origin: string;
    try {
      origin = new URL(imageUrl).origin;
    } catch {
      return;
    }
    if (this.document.querySelector(`link[rel="preconnect"][href="${origin}"]`)) return;

    const link = this.document.createElement('link');
    link.setAttribute('rel', 'preconnect');
    link.setAttribute('href', origin);
    link.setAttribute('crossorigin', '');
    this.document.head.appendChild(link);
  }
}
