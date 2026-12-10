import test from 'node:test';
import assert from 'node:assert/strict';
import type { FootballMatch } from '@/domain/sports/football/types';
import { BroadcastReconciliationService } from './BroadcastReconciliationService';

const airing = (channel: string, title: string) => ({
  channel: { id: channel, name: channel, normalizedName: channel },
  program: { title, sportFacet: 'Fútbol', editorialCategory: 'Deportes' },
  airing: { start: '2026-12-08T20:00:00Z', end: '2026-12-08T22:00:00Z' },
});
const match = { id: '1', competition: { slug: 'champions-league', name: 'Champions League' }, homeTeam: { name: 'SSC Napoli' }, awayTeam: { name: 'FC Brügge' }, kickoffAt: '2026-12-08T20:00:00Z', broadcasts: [] } as unknown as FootballMatch;

async function channels(...airings: object[]): Promise<string[]> {
  const service = new BroadcastReconciliationService() as any;
  service.loadSportsAirings = async () => airings;
  service.loadOverrides = async () => new Map();
  const [result] = await service.reconcile([match]);
  return result.broadcasts.map((b: any) => `${b.channelName}:${b.confidence}`);
}

test('the same competition at the same time is not enough: the teams must agree', async () => {
  assert.deepEqual(await channels(airing('Teledeporte', 'UEFA Champions League: Arsenal - Real Madrid')), []);
});

test('returns every channel that announces the match, and leaves out those with only one team when another has both', async () => {
  assert.deepEqual(await channels(
    airing('A', 'UEFA Champions League: Nápoles - Brujas'), airing('B', 'UEFA Champions League: Napoli - Brugge'), airing('C', 'UEFA Champions League: Napoli - Como')
  ), ['A:high', 'B:high']);
});
