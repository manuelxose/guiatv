import test from 'node:test';
import assert from 'node:assert/strict';
import { TvController, madridDateKey, parseWidgetGridQuery } from './TvController';

const item = (id: string, start: string, end: string, extra: Record<string, unknown> = {}) =>
  ({ id, airing: { start, end }, program: { title: id, genre: 'Series', programmePath: `/programas/${id}` }, ...extra }) as any;

function controller(channels: any[]) {
  const dates: string[] = [];
  const reader = {
    getSchedule: async (params: { date: string }) => {
      dates.push(params.date);
      return { channels, meta: {} };
    },
  } as any;
  return { c: new TvController(reader, {} as any, { current: () => new Map([['la_1_alias', {}]]) as any }), dates };
}

const call = async (c: TvController, query: Record<string, string>) => {
  let status = 0;
  let body: any;
  const res: any = { setHeader: () => res, status: (s: number) => ((status = s), res), json: (b: unknown) => { body = b; } };
  await c.widgetGrid({ query, params: {} } as any, res);
  return { status, body };
};

test('widget grid: query validation', () => {
  assert.equal(parseWidgetGridQuery({ hours: '99' }), null);
  assert.equal(parseWidgetGridQuery({ from: 'nope' }), null);
  assert.equal(parseWidgetGridQuery({ channels: 'la_1,<script>' }), null);
  const q = parseWidgetGridQuery({ from: '2026-12-03T18:25:00Z', channels: 'antena_3,la_1', group: 'tdt' })!;
  assert.deepEqual([q.hours, q.limit, q.page, q.channels, q.groups], [6, 30, 1, ['antena_3', 'la_1'], ['tdt']]);
});

test('widget grid: several groups are filtered on the channel group', async () => {
  const { c } = controller([
    { channel: { id: 'la_1', name: 'LA 1', group: 'tdt' }, items: [item('a', '2026-12-03T18:00:00Z', '2026-12-03T19:00:00Z')] },
    { channel: { id: 'm_plus', name: 'M+', group: 'movistar' }, items: [item('b', '2026-12-03T18:00:00Z', '2026-12-03T19:00:00Z')] },
    { channel: { id: 'max', name: 'Max', group: 'online' }, items: [item('c', '2026-12-03T18:00:00Z', '2026-12-03T19:00:00Z')] },
  ]);
  const { body } = await call(c, { from: '2026-12-03T18:00:00Z', group: 'movistar,online,cable' });
  assert.deepEqual(body.channels.map((ch: any) => ch.id), ['m_plus', 'max']);
});

test('widget grid: Madrid date keys', () => {
  assert.equal(madridDateKey(Date.parse('2026-12-03T23:30:00Z')), '20261204');
  assert.equal(madridDateKey(Date.parse('2026-12-03T22:30:00Z')), '20261203');
});

test('widget grid: contract v1, window overlap, channel order, aliases hidden', async () => {
  const { c, dates } = controller([
    { channel: { id: 'la_1', name: 'LA 1', normalizedName: 'la_1', icon: '/storage/la_1.webp' }, items: [
      item('before', '2026-12-03T10:00:00Z', '2026-12-03T17:00:00Z'),
      item('live', '2026-12-03T17:30:00Z', '2026-12-03T19:00:00Z', {
        program: { title: 'live', genre: 'Series', programmePath: '/programas/live', description: `  Una  ${'x'.repeat(400)}` },
        assets: { poster: { url: '/p.jpg' }, backdrop: { url: '/b.jpg' } },
      }),
    ] },
    { channel: { id: 'antena_3', name: 'Antena 3' }, items: [item('a3', '2026-12-03T18:00:00Z', '2026-12-03T20:00:00Z')] },
    { channel: { id: 'la_1_alias', name: 'LA 1 alias' }, items: [item('dup', '2026-12-03T18:00:00Z', '2026-12-03T19:00:00Z')] },
    { channel: { id: 'empty', name: 'Empty' }, items: [] },
  ]);
  const { status, body } = await call(c, { from: '2026-12-03T18:25:00Z', hours: '2', channels: 'antena_3,la_1,la_1_alias' });
  assert.equal(status, 200);
  assert.equal(body.version, 1);
  assert.deepEqual(body.window, { start: '2026-12-03T18:00:00.000Z', end: '2026-12-03T20:00:00.000Z' });
  assert.deepEqual(body.channels.map((ch: any) => ch.id), ['antena_3', 'la_1']);
  const la1 = body.channels[1];
  assert.equal(la1.url, '/canales/la-1');
  assert.equal(la1.logo, '/storage/la_1.webp');
  const [live] = la1.programmes;
  assert.equal(la1.programmes.length, 1);
  assert.deepEqual(
    { title: live.title, start: live.start, end: live.end, genre: live.genre, url: live.url, image: live.image },
    { title: 'live', start: '2026-12-03T17:30:00Z', end: '2026-12-03T19:00:00Z', genre: 'Series', url: '/programas/live', image: '/b.jpg' },
  );
  assert.equal(live.description.length, 320);
  assert.ok(live.description.startsWith('Una x') && live.description.endsWith('…'));
  assert.equal(body.channels[0].programmes[0].description, null);
  assert.deepEqual(dates, ['20261202', '20261203']);
  assert.deepEqual(body.page, { page: 1, limit: 30, hasMore: false });
});

test('widget grid: bad query is a 400', async () => {
  const { c } = controller([]);
  assert.equal((await call(c, { limit: '0' })).status, 400);
});
