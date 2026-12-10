import assert from 'node:assert/strict';
import test from 'node:test';
import { buildMonthlyTvReport, reportCsv, singleSchedule, type ReportObservation } from './monthlyTvReport';

const airing = (title: string, from: string, to: string, channelId = 'fdf', sources = ['iptv-epg.org']): ReportObservation => ({
  channelId, title, sources, startUtc: new Date(`2026-11-04T${from}:00Z`), endUtc: new Date(`2026-11-04T${to}:00Z`),
});
const CATEGORIES: Record<string, string> = { la_que_se_avecina: 'Series', aida: 'Series', quien_da_mas: 'Series', apex: 'Cine', gumball: 'Infantil' };
const report = (rows: ReportObservation[]) => buildMonthlyTvReport(rows, {
  month: '2026-11',
  channels: [{ id: 'fdf', name: 'FDF', path: '/canales/fdf' }, { id: 'telecinco', name: 'Telecinco', path: '/canales/telecinco' }],
  categoryOf: (key) => CATEGORIES[key],
  pathOf: (title) => (title === 'Aída' || title === 'Apex' ? `/series/${title}` : undefined),
});

test('the same airing listed by two guides a few minutes apart counts once, and the one more guides agree on stays', () => {
  const kept = singleSchedule([
    airing('La Promesa', '17:35', '18:35'),
    airing('La Promesa T1 E940', '17:47', '18:47', 'fdf', ['a', 'b']),
    airing('Malas lenguas', '18:47', '19:25'),
  ]);
  assert.deepEqual(kept.map((o) => o.title), ['La Promesa T1 E940', 'Malas lenguas']);
});

test('consecutive episodes are separate airings of one series, across channels', () => {
  const [row] = report([
    airing('La que se avecina T3 E1 · Un piloto', '10:00', '11:30'),
    airing('La que se avecina T3 E2', '11:30', '13:00'),
    airing('La que se avecina', '10:00', '11:00', 'telecinco'),
  ]).series;
  assert.deepEqual(row, { title: 'La que se avecina', airings: 3, hours: 4, channels: ['FDF', 'Telecinco'] });
});

test('channels outside the report are ignored', () => {
  assert.equal(report([airing('Aída', '10:00', '11:00', 'calle_13')]).airings, 0);
});

test('a film needs a film-long slot and four airings, and never carries a link', () => {
  const slots = [['00:00', '02:00'], ['02:00', '04:00'], ['04:00', '06:00'], ['06:00', '08:00']];
  const films = slots.map(([from, to]) => airing('Apex', from, to));
  assert.deepEqual(report([...films, airing('Apex', '08:00', '08:10'), airing('Apex', '09:00', '17:00')]).topFilms, [{ title: 'Apex', airings: 4, hours: 8, channels: ['FDF'] }]);
  assert.deepEqual(report(films.slice(1)).topFilms, []);
});

test('a reality show filed as a series goes to the shows list, with its closing mark', () => {
  const r = report([airing('¿Quién da más?', '10:00', '11:00')]);
  assert.deepEqual([r.series.length, r.shows[0].title], [0, '¿Quién da más?']);
});

test('the half-length listing of a series is the same series', () => {
  assert.equal(report([airing('Gumball', '10:00', '10:30'), airing('Gumball Single Story', '10:30', '10:45')]).kids[0].airings, 2);
});

test('the main title of a channel is its longest programme, not paid programming or the channel itself', () => {
  const { channels } = report([airing('Galería del coleccionista', '00:00', '06:00'), airing('FDF', '06:00', '09:00'), airing('Aída', '09:00', '10:00')]);
  assert.deepEqual(channels, [{ name: 'FDF', path: '/canales/fdf', hours: 10, top: { title: 'Aída', airings: 1, hours: 1, percent: 10 } }]);
  assert.deepEqual(report([airing('Teletienda', '00:00', '06:00')]).channels, []);
});

test('the CSV has one row per ranked title and quotes commas', () => {
  const csv = reportCsv({ ...report([airing('Aída', '09:00', '10:00')]), kids: [{ title: 'Gus, el pequeño caballero', airings: 2, hours: 1, channels: ['Clan'] }] });
  assert.equal(csv, '\uFEFFlista,puesto,titulo,pases_programados,horas,canales\nSeries,1,Aída,1,1,FDF\nInfantil,1,"Gus, el pequeño caballero",2,1,Clan\n');
});
