import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { LivePlayerComponent } from './live-player.component';

describe('LivePlayerComponent', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [LivePlayerComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  function render(id: string) {
    const fixture = TestBed.createComponent(LivePlayerComponent);
    fixture.componentRef.setInput('channelId', id);
    fixture.componentRef.setInput('channelName', 'El 33');
    fixture.detectChanges();
    return fixture;
  }

  it('asks GuíaTV for the channel live descriptor and offers to play it', () => {
    const fixture = render('el_33');
    const request = http.expectOne((req) => req.url.endsWith('/tv/channels/el_33/live'));
    request.flush({ success: true, data: {
      id: 'el_33', available: true, status: 'available', externalUrl: null, attribution: 'Señal de 3Cat',
      options: [{ type: 'hls', engine: 'hls', url: 'https://directes-tv-es.example/c33/master.m3u8', label: 'HLS', geoRestricted: true, externalUrl: null }],
    } });
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    expect(element.querySelector('video')).not.toBeNull();
    expect(element.querySelector('.lp__play')?.textContent).toContain('Ver El 33 en directo');
    expect(element.textContent).toContain('Puede no verse fuera de España.');
    expect(element.textContent).toContain('Señal de 3Cat');
  });

  it('renders nothing when the channel has no online signal or the service is down', () => {
    const fixture = render('la_1');
    http.expectOne((req) => req.url.endsWith('/tv/channels/la_1/live')).flush({ message: 'down' }, { status: 503, statusText: 'Down' });
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('section')).toBeNull();
  });
});
