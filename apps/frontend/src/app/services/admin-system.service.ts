import { Injectable } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';
import { environment } from '../../environments/environment';
import { HealthResponse } from './admin-schedules.service';

export interface StreamingOverview {
  asOf: string;
  catalogue: { total: number; published: number; review: number; draft: number; withdrawn: number };
  playableChannels: number;
  countries: number;
  guiatv: { linkedChannels: number; playableChannels: number };
  verification: {
    checked: number;
    publishedSources: number;
    healthy: number;
    degraded: number;
    failing: number;
    unverifiable: number;
    unknown: number;
    latestFailing: { channel: string | null; provider: string | null; host: string | null; since: string | null }[];
  };
  epg: { sources: number; mappedChannels: number; missingChannels: number; staleChannels: number; failedRuns24h: number };
  duplicates: { groups: number; safe: number };
  jobs: { name: string; lastStatus: string; lastStartedAt: string; lastDurationMs: number | null; lastError: string | null }[];
  errors24h: { total: number; top: { component: string; code: string; count: number; at: string }[] };
}

interface ApiResponse<T> {
  success: boolean;
  data: T;
}

@Injectable({ providedIn: 'root' })
export class AdminSystemService {
  private readonly baseUrl = environment.API_BASE_URL;
  private readonly isBrowser = typeof window !== 'undefined';

  constructor(private http: HttpClient) {}

  getHealth(): Observable<HealthResponse> {
    return this.http
      .get<ApiResponse<HealthResponse>>(`${this.baseUrl}/admin/health`, {
        headers: this.buildHeaders(),
      })
      .pipe(map((resp) => resp.data));
  }

  /** Read-only summary of the streaming platform (D-027): 503 when it is down or unconfigured. */
  getStreamingOverview(): Observable<StreamingOverview> {
    return this.http
      .get<ApiResponse<StreamingOverview>>(`${this.baseUrl}/admin/streaming/overview`, {
        headers: this.buildHeaders(),
      })
      .pipe(map((resp) => resp.data));
  }

  private buildHeaders(): HttpHeaders {
    const headers: Record<string, string> = {};
    const token = this.getToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;
    return new HttpHeaders(headers);
  }

  private getToken(): string | null {
    if (!this.isBrowser) return null;
    try { return localStorage.getItem('gtv_id_token'); } catch { return null; }
  }
}
