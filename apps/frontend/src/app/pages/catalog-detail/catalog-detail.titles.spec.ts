import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { PLATFORM_ID } from '@angular/core';
import { Meta, Title } from '@angular/platform-browser';
import { of } from 'rxjs';
import { CatalogItem, CatalogService } from '../../services/catalog.service';
import { CatalogDetailComponent, programmeMetaTitle } from './catalog-detail.component';

// C1: title, H1, description and first FAQ question of a programme page follow its real airing state.
const HOUR = 3_600_000;
const iso = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();
const airing = (startOffset: number, minutes = 60) => ({
  channelId: 'la1', channelName: 'La 1', start: iso(startOffset), end: iso(startOffset + minutes * 60_000), title: 'Agrosfera', catalogId: `program:${startOffset}`, detailPath: '/contenido/x',
});
const programme = (over: Partial<CatalogItem> = {}): CatalogItem => ({
  catalogId: 'program:a1', source: 'program', contentType: 'program', title: 'Agrosfera', slug: 'agrosfera', detailPath: '/contenido/program:a1',
  synopsis: 'Revista del campo.', genres: [], primaryPlatforms: [], airings: [], ...over,
});

describe('CatalogDetailComponent: C1 honest programme titles', () => {
  function render(item: CatalogItem) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
        { provide: PLATFORM_ID, useValue: 'browser' },
        { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ slug: item.slug })), data: of({ contentType: 'program' }), fragment: of(null), snapshot: { data: {} } } },
        { provide: CatalogService, useValue: { getBySlugState: () => of({ data: item, unavailable: false, stale: false }), getDetailEnrichment: () => of({ related: [] }), query: () => of({ items: [] }) } },
      ],
    });
    spyOnProperty(TestBed.inject(Router), 'url', 'get').and.returnValue(`/programas/${item.slug}`);
    const fixture = TestBed.createComponent(CatalogDetailComponent);
    fixture.detectChanges();
    fixture.detectChanges();
    return fixture;
  }
  const title = () => TestBed.inject(Title).getTitle();
  const description = () => TestBed.inject(Meta).getTag('name="description"')?.content ?? '';
  const h1 = (el: HTMLElement) => el.querySelector('h1')?.textContent?.replace(/\s+/g, ' ').trim();
  const firstQuestion = (c: CatalogDetailComponent) => c.faq[0]?.question;

  afterEach(() => TestBed.resetTestingModule());

  it('an airing on air now reads "hoy: hora y canal" in the title, H1 and first question', () => {
    const fixture = render(programme({ airings: [airing(-10 * 60_000)] }));
    expect(title()).toBe('Agrosfera hoy: hora y canal | Guía TV');
    expect(h1(fixture.nativeElement)).toBe('Agrosfera hoy: hora y canal');
    expect(description()).toContain('Agrosfera se está emitiendo ahora en La 1.');
    expect(firstQuestion(fixture.componentInstance)).toBe('¿A qué hora echan Agrosfera hoy?');
    fixture.destroy();
  });

  it('an airing on a later day reads "próxima emisión y canal" and names that day', () => {
    const fixture = render(programme({ airings: [airing(3 * 24 * HOUR)] }));
    expect(title()).toBe('Agrosfera: próxima emisión y canal | Guía TV');
    expect(h1(fixture.nativeElement)).toBe('Agrosfera: próxima emisión y canal');
    expect(description()).toMatch(/^Agrosfera se emite el \S+, \d+ de \S+ a las \d\d:\d\d en La 1/);
    expect(firstQuestion(fixture.componentInstance)).toBe('¿Cuándo es la próxima emisión de Agrosfera?');
    fixture.destroy();
  });

  it('no upcoming airing reads "Dónde ver … últimas emisiones y canal" and states the last airing and platforms', () => {
    const past = airing(-2 * 24 * HOUR);
    const fixture = render(programme({ pastAirings: [past], primaryPlatforms: ['RTVE Play'] }));
    expect(title()).toBe('Dónde ver Agrosfera: últimas emisiones y canal | Guía TV');
    expect(h1(fixture.nativeElement)).toBe('Dónde ver Agrosfera: últimas emisiones y canal');
    expect(description()).toMatch(/^La última emisión de Agrosfera fue el .+ a las \d\d:\d\d en La 1 \(horario peninsular\)\. Disponible online en RTVE Play\./);
    expect(description()).not.toContain('hoy');
    expect(firstQuestion(fixture.componentInstance)).toBe('¿Dónde ver Agrosfera?');
    expect(fixture.componentInstance.faq[0].answer).toContain('La última emisión de Agrosfera');
    fixture.destroy();
  });

  it('no airing and no history: nothing is asserted beyond the synopsis', () => {
    const fixture = render(programme());
    expect(description()).toBe('Revista del campo.');
    expect(fixture.componentInstance.faq[0].answer).toContain('no hay emisiones de Agrosfera');
    fixture.destroy();
  });

  it('an airing whose end is not after its start yields no "23:00–23:00" slot', () => {
    const start = iso(HOUR);
    const fixture = render(programme({ start, end: start, airings: [airing(HOUR)] }));
    expect(fixture.componentInstance.programmeSlot(fixture.componentInstance.item!)).toBe('');
    expect(fixture.componentInstance.faq.some((f) => f.question.startsWith('¿A qué hora empieza y termina'))).toBeFalse();
    fixture.destroy();
  });
});

describe('programmeMetaTitle (C1)', () => {
  it('keeps every title within 60 characters by shortening the suffix, never the name', () => {
    const name = 'Las mañanas de la cadena autonómica'; // 35 characters
    expect(programmeMetaTitle(name, 'today')).toBe(`${name} hoy | Guía TV`);
    expect(programmeMetaTitle(name, 'upcoming')).toBe(`${name} | Guía TV`);
    expect(programmeMetaTitle(name, 'none')).toBe(`Dónde ver ${name} | Guía TV`);
    for (const kind of ['today', 'upcoming', 'none'] as const) {
      const t = programmeMetaTitle(name, kind);
      expect(t.length).toBeLessThanOrEqual(60);
      expect(t).toContain(name);
      expect(t).not.toContain('…');
    }
  });

  it('a name of 60 or more characters stays whole, with no suffix and no ellipsis', () => {
    const name = 'Documentales de naturaleza salvaje: los grandes ríos de Europa'; // 62 characters
    expect(programmeMetaTitle(name, 'today')).toBe(name);
    expect(programmeMetaTitle(name, 'none')).toBe(name);
  });
});
