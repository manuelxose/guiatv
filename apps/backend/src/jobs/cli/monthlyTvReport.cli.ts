#!/usr/bin/env node
import '../../config/bootstrap';

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildMonthlyTvReport, reportCsv, singleSchedules, type ReportObservation } from '../../domain/services/monthlyTvReport';
import { slugifyTitle } from '../../domain/services/detailPath';
import { channelPagePath } from '../../shared/utils/tvMetadata';
import { TVBroadcastObservationModel } from '../../infrastructure/database/models/TVBroadcastObservation.model';
import { TVProgramBrandModel } from '../../infrastructure/database/models/TVProgramBrand.model';
import { TVReadAiringModel } from '../../infrastructure/database/models/TVReadAiring.model';

/**
 * F4: writes the figures of one closed month for /informes/tdt/<month>. It only reads the database; the files are
 * reviewed and committed, so a published figure never changes by itself.
 *   node dist/jobs/cli/monthlyTvReport.cli.js 2026-11 ../frontend
 * Locally, load the history first with scripts/ops/local-sample-load.sh 45.
 */
const SITE = 'https://guiaprogramaciontv.com';

/** Paths of the pages that are public today, so the report never links to a page that does not exist. */
async function publicPaths(): Promise<Set<string>> {
  const maps = await Promise.all(['sitemap-works.xml', 'sitemap-programs.xml'].map(async (name) => {
    const res = await fetch(`${SITE}/${name}`);
    if (!res.ok) throw new Error(`${name}: ${res.status}`);
    return res.text();
  }));
  return new Set(maps.flatMap((xml) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname)));
}

async function main() {
  const [month, frontend] = process.argv.slice(2);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month ?? '') || !frontend) throw new Error('usage: monthlyTvReport <yyyy-mm> <frontend folder>');
  const { connectMongoDB, disconnectMongoDB } = await import('../../config/mongodb');
  await connectMongoDB();
  try {
    const ymd = month.replace('-', '');
    const channels = await TVReadAiringModel.aggregate<{ _id: string; name: string; order: number }>([
      { $match: { date: { $gte: `${ymd}01`, $lte: `${ymd}31` }, 'channel.market.scope': 'national_tdt' } },
      { $group: { _id: '$channel.id', name: { $last: '$channel.name' }, order: { $min: '$channel.sortOrder' } } },
      { $sort: { order: 1, _id: 1 } },
    ]);
    const rows = await TVBroadcastObservationModel.find({ channelId: { $in: channels.map((c) => c._id) }, madridDate: { $gte: `${month}-01`, $lte: `${month}-31` } })
      .select('channelId startUtc endUtc title sources madridDate').lean<Array<ReportObservation & { madridDate: string }>>();
    const days = new Set(rows.map((r) => r.madridDate)).size;
    const daysInMonth = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
    if (days < daysInMonth) throw new Error(`the history has ${days} of the ${daysInMonth} days of ${month}`);

    const brands = await TVProgramBrandModel.find({}).select('brandKey editorialCategory').lean<Array<{ brandKey: string; editorialCategory?: string }>>();
    const categories = new Map(brands.map((b) => [b.brandKey, b.editorialCategory]));
    const pages = await publicPaths();
    const report = buildMonthlyTvReport(rows, {
      month,
      channels: channels.map((c) => ({ id: c._id, name: c.name, path: channelPagePath(c._id) })),
      categoryOf: (key) => categories.get(key),
      pathOf: (title, category) => [...(category === 'Series' ? ['/series/'] : []), '/programas/'].map((base) => base + slugifyTitle(title)).find((path) => pages.has(path)),
    });

    const data = join(frontend, 'src/app/pages/tv-report/data');
    const assets = join(frontend, 'src/assets/informes');
    for (const dir of [data, assets]) mkdirSync(dir, { recursive: true });
    writeFileSync(join(data, `${month}.json`), `${JSON.stringify(report, null, 2)}\n`);
    writeFileSync(join(assets, `tdt-${month}.csv`), reportCsv(report));
    // Hours per channel and day, to write the `gaps` note of the report: about 24 when the day is complete.
    const perDay = new Map<string, number>();
    for (const o of singleSchedules(rows)) perDay.set(o.madridDate, (perDay.get(o.madridDate) ?? 0) + (o.endUtc.getTime() - o.startUtc.getTime()) / 3_600_000 / channels.length);
    console.log(`coverage ${Math.round((report.hours / (report.channels.length * daysInMonth * 24)) * 100)} %; incomplete days:`, [...perDay].filter(([, h]) => h < 22).map(([d, h]) => `${d} ${h.toFixed(1)} h`).sort().join(', ') || 'none');
    console.log(`${month}: ${rows.length} rows, ${report.airings} airings, ${report.channels.length} channels`);
  } finally {
    await disconnectMongoDB();
  }
}

main().then(() => process.exit(0), (error) => { console.error('Error building the monthly report:', error); process.exit(1); });
