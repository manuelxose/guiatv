import { isPlatformBrowser } from '@angular/common';
import {
  ChangeDetectionStrategy, Component, ElementRef, OnChanges, OnDestroy, PLATFORM_ID, inject, input, signal, viewChild,
} from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { catchError, first, of } from 'rxjs';
import { ApiClientService } from 'src/app/api/api-client.service';

export interface LiveOption {
  type: string;
  engine: string;
  url: string;
  label: string;
  geoRestricted: boolean;
  externalUrl: string | null;
}

export interface LiveDescriptor {
  id: string;
  available: boolean;
  status: string;
  externalUrl: string | null;
  options: LiveOption[];
  attribution: string | null;
}

type HlsInstance = { destroy(): void; loadSource(url: string): void; attachMedia(el: HTMLMediaElement): void; on(event: string, cb: (e: unknown, data: { fatal?: boolean }) => void): void };
type DashInstance = { reset(): void };

/**
 * Online live player (D-027). Data comes from GuíaTV's `/v2/tv/channels/:id/live`,
 * which the streaming platform backs. Renders nothing on the server, nothing for a
 * channel without an online signal, and loads hls.js or dash.js only when the viewer presses play.
 */
@Component({
  selector: 'app-live-player',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (live(); as d) {
      @if (d.available) {
      <section class="lp" aria-label="Ver en directo">
        @if (current(); as option) {
          @if (option.engine === 'youtube-iframe' || option.engine === 'official-embed') {
            <iframe class="lp__media" [src]="embedUrl()" [title]="'Directo de ' + channelName()" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>
          } @else {
            <video #video class="lp__media" controls playsinline [attr.aria-label]="'Directo de ' + channelName()"></video>
            @if (!started()) {
              <button type="button" class="lp__play" (click)="play()">
                <span aria-hidden="true">▶</span> Ver {{ channelName() }} en directo
              </button>
            }
          }
        }
        <p class="lp__meta">
          <span class="lp__live">En directo</span>
          @if (current()?.geoRestricted) { <span>Puede no verse fuera de España.</span> }
          @if (failed()) { <span role="status">La señal no responde ahora mismo.</span> }
          @if (d.attribution) { <small>{{ d.attribution }}</small> }
        </p>
      </section>
      } @else if (d.externalUrl) {
      <p class="lp__meta"><a [href]="d.externalUrl" target="_blank" rel="noopener">Ver {{ channelName() }} en la web oficial</a></p>
      }
    }
  `,
  styles: [`
    .lp { margin: 0 0 1rem; border-radius: 12px; overflow: hidden; background: #000; position: relative; }
    .lp__media { display: block; width: 100%; aspect-ratio: 16 / 9; border: 0; background: #000; }
    .lp__play { position: absolute; inset: 0 0 auto 0; aspect-ratio: 16 / 9; width: 100%; border: 0; cursor: pointer;
      background: rgba(0,0,0,.45); color: #fff; font: inherit; font-weight: 600; font-size: 1.05rem; }
    .lp__play:focus-visible { outline: 3px solid #fff; outline-offset: -6px; }
    .lp__meta { display: flex; flex-wrap: wrap; gap: .5rem 1rem; align-items: center; margin: 0; padding: .5rem .75rem;
      background: var(--surface, #111); color: var(--text-muted, #ccc); font-size: .85rem; }
    .lp__live { color: #fff; background: #d0021b; border-radius: 4px; padding: 0 .4rem; font-weight: 700; }
  `],
})
export class LivePlayerComponent implements OnChanges, OnDestroy {
  readonly channelId = input.required<string>();
  readonly channelName = input<string>('el canal');
  /** `ver-canal/:id` opens the page already playing. */
  readonly autoplay = input<boolean>(false);

  readonly live = signal<LiveDescriptor | null>(null);
  readonly index = signal(0);
  readonly started = signal(false);
  readonly failed = signal(false);
  private readonly video = viewChild<ElementRef<HTMLVideoElement>>('video');

  private readonly api = inject(ApiClientService);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private hls: HlsInstance | null = null;
  private dash: DashInstance | null = null;

  current(): LiveOption | null {
    return this.live()?.options[this.index()] ?? null;
  }

  embedUrl(): SafeResourceUrl {
    // The URL comes from our own platform's authorised descriptor, never from user input.
    return this.sanitizer.bypassSecurityTrustResourceUrl(this.current()?.url ?? 'about:blank');
  }

  ngOnChanges(): void {
    this.teardown();
    this.live.set(null);
    this.index.set(0);
    this.started.set(false);
    this.failed.set(false);
    if (!this.browser || !this.channelId()) return;
    this.api
      .get<{ data?: LiveDescriptor }>(`/tv/channels/${encodeURIComponent(this.channelId())}/live`, undefined, { transferCache: false })
      .pipe(first(), catchError(() => of(null)))
      .subscribe((response) => {
        this.live.set(response?.data ?? null);
        if (this.autoplay() && response?.data?.available) setTimeout(() => this.play());
      });
  }

  async play(): Promise<void> {
    const option = this.current();
    const video = this.video()?.nativeElement;
    if (!option || !video) return;
    this.started.set(true);
    this.teardown();
    const next = () => this.fallback();
    video.onerror = next;
    if (option.engine === 'hls') {
      // hls.js first: recent Chromium answers canPlayType "maybe" for HLS and then fails
      // real streams natively; native HLS is only the fallback (Safari without MSE).
      const { default: Hls } = await import('hls.js');
      if (!Hls.isSupported()) {
        if (!video.canPlayType('application/vnd.apple.mpegurl')) return next();
        video.src = option.url;
        video.play().catch(() => undefined);
        return;
      }
      const hls = new Hls({ lowLatencyMode: false, maxBufferLength: 30 }) as unknown as HlsInstance;
      hls.on(Hls.Events.ERROR, (_e, data) => { if (data?.fatal) next(); });
      hls.loadSource(option.url);
      hls.attachMedia(video);
      this.hls = hls;
    } else if (option.engine === 'dash') {
      // Several national channels publish only DASH (no browser plays it natively).
      const module = await import('dashjs');
      const dashjs = (module as { default?: typeof module }).default ?? module;
      if (!dashjs.supportsMediaSource()) return next();
      const player = dashjs.MediaPlayer().create();
      player.updateSettings({ streaming: { delay: { liveDelay: 4 } } });
      player.on('error', next);
      player.initialize(video, option.url, true);
      this.dash = player;
      return;
    } else {
      video.src = option.url;
    }
    video.play().catch(() => undefined); // a blocked autoplay leaves the controls to the viewer
  }

  /** Next authorised option, or a clear message when none answers. */
  private fallback(): void {
    const options = this.live()?.options ?? [];
    if (this.index() + 1 < options.length) {
      this.index.update((i) => i + 1);
      setTimeout(() => this.play());
    } else {
      this.teardown();
      this.failed.set(true);
    }
  }

  private teardown(): void {
    this.hls?.destroy();
    this.hls = null;
    this.dash?.reset();
    this.dash = null;
  }

  ngOnDestroy(): void {
    this.teardown();
  }
}
