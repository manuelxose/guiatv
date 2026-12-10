import { Observable, catchError, map, of, startWith } from 'rxjs';
import { ApiResponse, TonightProgrammeDTO } from '../../api/models';
import { MetaService } from '../../services/meta.service';
import { formatMadridHM } from '../../utils/madrid-time';

export const BASE_URL = 'https://guiaprogramaciontv.com';

/** `missing`: the API says this page does not exist (404). `error`: it could not answer (503). */
export type PageState<T> = { status: 'loading' | 'missing' | 'error'; data?: undefined } | { status: 'ready'; data: T };

export function pageState<T>(request: Observable<ApiResponse<T>>): Observable<PageState<T>> {
  return request.pipe(
    map((response): PageState<T> => (response.data ? { status: 'ready', data: response.data } : { status: 'error' })),
    // ApiClientService only keeps the status in the message: "[ApiClient] 404 Not Found @ …".
    catchError((error: Error) => of<PageState<T>>({ status: /\] 404 /.test(error?.message) ? 'missing' : 'error' })),
    startWith<PageState<T>>({ status: 'loading' })
  );
}

/** Meta tags of a page that has nothing to show: a real 404, or a 503 that is never cached or indexed. */
export function markWithoutContent(meta: MetaService, status: 'missing' | 'error', title: string): void {
  if (status === 'error') return meta.markUnavailable(title);
  meta.setMetaTags({ title, description: title, canonicalUrl: null, robots: 'noindex, follow', httpStatus: 404 });
}

export const hhmm = (iso: string): string => formatMadridHM(new Date(iso));

/** "jueves 10 de diciembre" of a yyyy-mm-dd day. */
export const dayText = (date: string): string =>
  new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`)).replace(',', '');

/** "a, b y c" */
export const sentence = (parts: string[]): string =>
  parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} y ${parts[parts.length - 1]}`;

export const ratingText = (rating: number): string => `${rating.toFixed(1).replace('.', ',')}/10`;

export function factsLine({ facts, category }: Pick<TonightProgrammeDTO, 'facts' | 'category'>): string {
  if (!facts) return category === 'Otros' ? '' : category;
  return [
    facts.year,
    facts.genres.join(', '),
    facts.runtimeMinutes ? `${facts.runtimeMinutes} min` : '',
    facts.rating ? `${ratingText(facts.rating)} en TMDB` : '',
  ].filter(Boolean).join(' · ');
}
