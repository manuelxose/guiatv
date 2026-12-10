import november2026 from './data/2026-11.json';

export interface TvReportRow {
  title: string;
  airings: number;
  hours: number;
  channels: string[];
  path?: string;
}

/** Written by the backend job `job:monthlyReport`; the figures of a published month never change by themselves. */
export interface TvReport {
  month: string;
  airings: number;
  hours: number;
  films: number;
  series: TvReportRow[];
  kids: TvReportRow[];
  shows: TvReportRow[];
  topFilms: TvReportRow[];
  channels: Array<{ name: string; path: string; hours: number; top: { title: string; airings: number; hours: number; percent: number } }>;
}

/**
 * Newest first. A new month is: the job's two files, a line here, `latestTvReport` in route-map.ts and the sitemap.
 * `gaps` says which hours the history lacks; the job prints the coverage of each incomplete day.
 * shortcut: every month is in the page's bundle (14 KB each); load them one by one when there are more than a few.
 */
export const TV_REPORTS: ReadonlyArray<{ published: string; gaps: string; report: TvReport }> = [
  { published: '2026-12-10', gaps: 'La guía cubre el 97 % de las horas del mes: falta parte de la madrugada de los días 1, 2 y 11.', report: november2026 },
];
