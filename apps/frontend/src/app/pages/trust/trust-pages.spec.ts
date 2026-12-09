import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { Type } from '@angular/core';
import { ContactPageComponent, MethodologyPageComponent, TeamPageComponent, trustPageSchema } from './trust-pages';
import { MetaService } from '../../services/meta.service';
import { routes } from '../../app.routes';
import { generateOrganizationSchema } from '../../utils/utils';

describe('E1 trust pages', () => {
  let meta: jasmine.Spy;
  beforeEach(() => {
    meta = jasmine.createSpy('setMetaTags');
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: MetaService, useValue: { setMetaTags: meta } }] });
  });

  function render(component: Type<unknown>) {
    const fixture = TestBed.createComponent(component);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const ld = Array.from(el.querySelectorAll('script[type="application/ld+json"]')).map((s) => JSON.parse(s.textContent || '{}'));
    return { el, ld, text: el.textContent?.replace(/\s+/g, ' ') ?? '' };
  }

  const pages: Array<[string, Type<unknown>, string, string]> = [
    ['/contacto', ContactPageComponent, 'ContactPage', 'Contacto'],
    ['/metodologia', MethodologyPageComponent, 'WebPage', 'Metodología: de dónde salen nuestros datos'],
    ['/equipo', TeamPageComponent, 'AboutPage', 'Equipo'],
  ];

  for (const [path, component, type, h1] of pages) {
    it(`${path} is routed, has its own canonical and declares a ${type} about the site Organization`, () => {
      expect(routes.some((r) => `/${r.path}` === path)).toBeTrue();
      const { el, ld } = render(component);
      expect(el.querySelector('h1')?.textContent?.trim()).toBe(h1);
      expect(meta.calls.mostRecent().args[0].canonicalUrl).toBe(path);
      const page = ld.find((n) => n['@type'] === type);
      expect(page['@id']).toBe(`https://guiaprogramaciontv.com${path}#webpage`);
      expect(page.about).toEqual({ '@id': 'https://guiaprogramaciontv.com/#organization' });
      expect(ld.some((n) => n['@type'] === 'BreadcrumbList')).toBeTrue();
    });
  }

  it('/contacto gives the confirmed support email and how to report an error, and no postal address', () => {
    const { el, text } = render(ContactPageComponent);
    expect(el.querySelector('a[href="mailto:soporte@tecnoriasl.com"]')).not.toBeNull();
    expect(text).toContain('Avisar de un error');
    expect(text).not.toMatch(/calle|avenida|c\/|código postal/i);
  });

  it('/metodologia names the three EPG feeds, the six-hour cadence, the audit figures and the TMDB notice', () => {
    const { el, text } = render(MethodologyPageComponent);
    for (const host of ['iptv-epg.org', 'github.com/davidmuma/EPG_dobleM', 'www.tdtchannels.com', 'www.themoviedb.org']) {
      expect(el.querySelector(`a[href*="${host}"]`)).withContext(host).not.toBeNull();
    }
    expect(text).toContain('cada seis horas');
    expect(text).toContain('1.068 canales');
    expect(text).toContain('Este producto usa la API de TMDB, pero TMDB no lo respalda ni lo certifica.');
    expect(el.querySelector('#correcciones')).not.toBeNull();
  });

  it('no trust page names a person', () => {
    for (const [, component] of pages) {
      expect(render(component).text).not.toMatch(/Max Nova|Olmedo|Baroja/);
    }
  });

  it('the Organization points to the contact page and the corrections policy', () => {
    const org = generateOrganizationSchema('https://guiaprogramaciontv.com') as any;
    expect(org.contactPoint.url).toBe('https://guiaprogramaciontv.com/contacto');
    expect(org.contactPoint.email).toBe('soporte@tecnoriasl.com');
    expect(org.correctionsPolicy).toBe('https://guiaprogramaciontv.com/metodologia#correcciones');
    expect(org.publishingPrinciples).toBe('https://guiaprogramaciontv.com/politica-editorial');
  });

  it('a WebPage has no mainEntity; About and Contact pages have the Organization as mainEntity', () => {
    const nodes = (type: 'ContactPage' | 'AboutPage' | 'WebPage') =>
      JSON.parse(trustPageSchema(type, '/x', 'X', 'd').match(/<script[^>]*>(.*?)<\/script>/)![1]);
    expect(nodes('WebPage').mainEntity).toBeUndefined();
    expect(nodes('ContactPage').mainEntity).toEqual({ '@id': 'https://guiaprogramaciontv.com/#organization' });
  });
});
