import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { MetaService } from '../../services/meta.service';
import { generateOrganizationSchema, serializeJsonLd } from '../../utils/utils';
import { FaqSectionComponent, FaqItem } from '../../components/faq-section/faq-section.component';

@Component({
  selector: 'app-about',
  standalone: true,
  imports: [CommonModule, RouterModule, FaqSectionComponent],
  template: `
    <div class="min-h-screen bg-[var(--portal-bg)] text-[var(--portal-text)]">
      <div *ngIf="safeLdHtml" [innerHTML]="safeLdHtml"></div>

      <!-- Hero -->
      <section class="relative overflow-hidden border-b border-[var(--portal-border)]">
        <div class="absolute inset-0 bg-[linear-gradient(135deg,rgba(239,68,68,0.08),transparent_50%)]"></div>
        <div class="relative mx-auto max-w-4xl px-4 py-20 text-center sm:px-6 lg:px-8">
          <p class="text-[11px] uppercase tracking-[0.34em] text-[var(--accent-live)] mb-4">Sobre nosotros</p>
          <h1 class="text-4xl font-black tracking-tight text-[var(--portal-text)] md:text-6xl">
            La guía de TV y streaming<br>de referencia en España
          </h1>
          <p class="mt-6 text-lg leading-8 text-[var(--portal-text-soft)] max-w-2xl mx-auto">
            Guía Programación TV nace con la misión de ofrecer a todos los españoles un punto único donde
            descubrir qué ver, dónde verlo y qué está pasando ahora mismo en televisión y plataformas de streaming.
          </p>
        </div>
      </section>

      <!-- Content -->
      <div class="mx-auto max-w-4xl px-4 py-16 sm:px-6 lg:px-8">

        <!-- Mission -->
        <section class="mb-16">
          <h2 class="text-2xl font-bold text-[var(--portal-text)] mb-4">Nuestra misión</h2>
          <p class="text-[var(--portal-text-soft)] leading-8">
            Centralizar toda la información de programación televisiva y catálogos de streaming en una sola plataforma.
            Ya no necesitas consultar cada app por separado. Con Guía Programación TV tienes la parrilla completa de TDT,
            canales autonómicos y las principales plataformas de streaming — todo en un solo lugar, actualizado al minuto.
          </p>
        </section>

        <!-- Numbers -->
        <section class="mb-16 grid grid-cols-2 md:grid-cols-4 gap-6">
          <div class="rounded-2xl border border-[var(--portal-border)] bg-[var(--portal-bg-deep)] p-6 text-center">
            <p class="text-3xl font-black text-[var(--accent-live)]">100+</p>
            <p class="mt-1 text-sm text-[var(--portal-text-muted)]">Canales de TV</p>
          </div>
          <div class="rounded-2xl border border-[var(--portal-border)] bg-[var(--portal-bg-deep)] p-6 text-center">
            <p class="text-3xl font-black text-[var(--accent-live)]">15+</p>
            <p class="mt-1 text-sm text-[var(--portal-text-muted)]">Plataformas streaming</p>
          </div>
          <div class="rounded-2xl border border-[var(--portal-border)] bg-[var(--portal-bg-deep)] p-6 text-center">
            <p class="text-3xl font-black text-[var(--accent-live)]">24/7</p>
            <p class="mt-1 text-sm text-[var(--portal-text-muted)]">Actualización en tiempo real</p>
          </div>
          <div class="rounded-2xl border border-[var(--portal-border)] bg-[var(--portal-bg-deep)] p-6 text-center">
            <p class="text-3xl font-black text-[var(--accent-live)]">100%</p>
            <p class="mt-1 text-sm text-[var(--portal-text-muted)]">Gratuito</p>
          </div>
        </section>

        <!-- What We Offer -->
        <section class="mb-16">
          <h2 class="text-2xl font-bold text-[var(--portal-text)] mb-6">Qué ofrecemos</h2>
          <div class="grid md:grid-cols-2 gap-6">
            <div class="rounded-2xl border border-[var(--portal-border)] bg-[var(--portal-bg-deep)] p-6">
              <h3 class="text-lg font-semibold text-[var(--portal-text)] mb-2">Programación TV en directo</h3>
              <p class="text-sm text-[var(--portal-text-soft)]">Parrilla completa de todos los canales de la TDT española y canales autonómicos, actualizada en tiempo real con horarios, sinopsis y categorías.</p>
            </div>
            <div class="rounded-2xl border border-[var(--portal-border)] bg-[var(--portal-bg-deep)] p-6">
              <h3 class="text-lg font-semibold text-[var(--portal-text)] mb-2">Catálogo de streaming</h3>
              <p class="text-sm text-[var(--portal-text-soft)]">Explora el catálogo completo de Netflix, HBO Max, Disney+, Amazon Prime Video, Movistar+ y más. Filtra por género, plataforma y disponibilidad.</p>
            </div>
            <div class="rounded-2xl border border-[var(--portal-border)] bg-[var(--portal-bg-deep)] p-6">
              <h3 class="text-lg font-semibold text-[var(--portal-text)] mb-2">Recomendaciones personalizadas</h3>
              <p class="text-sm text-[var(--portal-text-soft)]">Algoritmo de recomendación basado en tus gustos, historial y valoraciones. Descubre contenido nuevo que realmente te interesa.</p>
            </div>
            <div class="rounded-2xl border border-[var(--portal-border)] bg-[var(--portal-bg-deep)] p-6">
              <h3 class="text-lg font-semibold text-[var(--portal-text)] mb-2">Editorial y rankings</h3>
              <p class="text-sm text-[var(--portal-text-soft)]">Artículos, reseñas, rankings y análisis sobre cine, series y anime. Quién los hace está en <a routerLink="/equipo" class="underline">Equipo</a>. Consulta nuestra <a routerLink="/politica-editorial" class="underline">política editorial</a> para conocer los criterios de revisión y correcciones.</p>
            </div>
          </div>
        </section>

        <!-- Technology -->
        <section class="mb-16">
          <h2 class="text-2xl font-bold text-[var(--portal-text)] mb-4">Tecnología</h2>
          <p class="text-[var(--portal-text-soft)] leading-8">
            Desarrollado con Angular 20, Server-Side Rendering para SEO óptimo, y una arquitectura de microservicios
            que garantiza rendimiento y disponibilidad. Nuestra infraestructura procesa datos de EPG (Electronic Program Guide)
            de múltiples fuentes y los enriquece con metadatos de TMDB para ofrecer fichas completas de cada contenido.
          </p>
        </section>

        <!-- Team -->
        <section class="mb-16">
          <h2 class="text-2xl font-bold text-[var(--portal-text)] mb-4">Equipo</h2>
          <p class="text-[var(--portal-text-soft)] leading-8 mb-6">
            Guía Programación TV es un proyecto de <a href="https://tecnoriasl.com/" target="_blank" rel="noopener" class="text-[var(--accent-live)] hover:opacity-75 transition-opacity">TecnoRia</a>,
            empresa tecnológica española especializada en desarrollo de productos digitales. Las funciones del equipo están en
            <a routerLink="/equipo" class="underline">Equipo</a>, y de dónde salen los datos, en la
            <a routerLink="/metodologia" class="underline">metodología</a>.
          </p>
        </section>

        <!-- Contact -->
        <section class="mb-16">
          <h2 class="text-2xl font-bold text-[var(--portal-text)] mb-4">Contacto</h2>
          <div class="rounded-2xl border border-[var(--portal-border)] bg-[var(--portal-bg-deep)] p-6 space-y-3">
            <p class="text-sm text-[var(--portal-text-soft)]"><span class="text-[var(--portal-text-muted)]">Soporte:</span> soporte&#64;tecnoriasl.com</p>
            <p class="text-sm text-[var(--portal-text-soft)]"><span class="text-[var(--portal-text-muted)]">Legal:</span> legal&#64;tecnoriasl.com</p>
            <p class="text-sm text-[var(--portal-text-soft)]"><span class="text-[var(--portal-text-muted)]">Prensa:</span> prensa&#64;tecnoriasl.com</p>
          </div>
        </section>

        <!-- FAQ -->
        <app-faq-section [items]="faqItems" heading="Preguntas frecuentes sobre Guía TV"></app-faq-section>
      </div>
    </div>
  `,
})
export class AboutComponent implements OnInit {
  safeLdHtml: SafeHtml | null = null;

  faqItems: FaqItem[] = [
    { question: '¿Guía Programación TV es gratis?', answer: 'Sí, el servicio es completamente gratuito. No requiere suscripción ni pago para acceder a toda la programación de TV y catálogo de streaming.' },
    { question: '¿Qué canales de TV incluye?', answer: 'Incluimos todos los canales de la TDT española (La 1, La 2, Antena 3, Cuatro, Telecinco, La Sexta, etc.) y canales autonómicos de todas las comunidades autónomas.' },
    { question: '¿Qué plataformas de streaming cubre?', answer: 'Cubrimos Netflix, HBO Max, Disney+, Amazon Prime Video, Movistar+, Filmin, FlixOlé, Crunchyroll, Apple TV+ y más plataformas disponibles en España.' },
    { question: '¿Cada cuánto se actualiza la programación?', answer: 'Las guías de programación (EPG) se descargan cada seis horas y la parrilla se recalcula a continuación; los detalles de películas y series de TMDB se actualizan cada día. Lo explicamos en la página de metodología.' },
    { question: '¿Puedo ver televisión directamente en la web?', answer: 'Guía Programación TV es una guía de consulta. Te mostramos qué se emite y dónde, pero el visionado se realiza en la plataforma o canal correspondiente.' },
    { question: '¿Cómo puedo contactar con vosotros?', answer: 'Puedes escribirnos a soporte@tecnoriasl.com para soporte técnico, o a prensa@tecnoriasl.com para consultas de medios y colaboraciones.' },
  ];

  constructor(
    private readonly metaService: MetaService,
    private readonly sanitizer: DomSanitizer
  ) {}

  ngOnInit(): void {
    this.metaService.setMetaTags({
      title: 'Sobre nosotros - Guía Programación TV',
      description: 'Conoce Guía Programación TV: la guía de televisión y streaming de referencia en España. Descubre nuestra misión, tecnología y equipo.',
      canonicalUrl: '/sobre-nosotros',
    });
    this.buildStructuredData();
  }

  private buildStructuredData(): void {
    const baseUrl = 'https://guiaprogramaciontv.com';
    const schema = generateOrganizationSchema(baseUrl);
    this.safeLdHtml = this.sanitizer.bypassSecurityTrustHtml(
      `<script type="application/ld+json">${serializeJsonLd(schema)}</script>`
    );
  }
}
