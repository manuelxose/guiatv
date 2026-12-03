/**
 * Roadmap A1: write channels.market.scope and copy it to tv_read_airings (last 30 days onwards).
 *   node dist/scripts/backfill-channel-market.js --dry-run   (counts only, no writes)
 *   node dist/scripts/backfill-channel-market.js             (writes; idempotent, resumable)
 */
import { connectMongoDB, disconnectMongoDB } from '../config/mongodb';
import { ChannelModel } from '../infrastructure/database/models/Channel.model';
import { TVReadAiringModel } from '../infrastructure/database/models/TVReadAiring.model';
import { buildChannelIdentityMetadata } from '../shared/utils/tvMetadata';
import { logger } from '../shared/utils/logger';

const ymd = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, '');

export async function backfillChannelMarket(dryRun: boolean): Promise<void> {
  await connectMongoDB();
  try {
    const from = ymd(new Date(Date.now() - 30 * 864e5));
    const airings = new Map<string, number>(
      (await TVReadAiringModel.aggregate([
        { $match: { date: { $gte: ymd(new Date(Date.now() - 13 * 864e5)) } } },
        { $group: { _id: '$channel.id', n: { $sum: 1 } } },
      ]).allowDiskUse(true)).map((r: any) => [r._id, r.n])
    );
    const channels = await ChannelModel.find({}, { id: 1, name: 1, type: 1, sourceIds: 1, region: 1, active: 1, market: 1 }).lean();
    const byScope: Record<string, Array<{ id: string; name: string; airings14d: number }>> = {};
    let channelWrites = 0;
    let airingWrites = 0;
    for (const c of channels as any[]) {
      const scope = buildChannelIdentityMetadata({ name: c.name, sourceId: c.sourceIds?.[0] || c.id, region: c.region, type: c.type, sourceIds: c.sourceIds }).market.scope;
      if (c.active) (byScope[scope] ||= []).push({ id: c.id, name: c.name, airings14d: airings.get(c.id) || 0 });
      if (dryRun) continue;
      if (c.market?.scope !== scope) {
        await ChannelModel.updateOne({ _id: c._id }, { $set: { 'market.scope': scope } });
        channelWrites++;
      }
      const res = await TVReadAiringModel.updateMany(
        { 'channel.id': c.id, date: { $gte: from }, 'channel.market.scope': { $ne: scope } },
        { $set: { 'channel.market.scope': scope } }
      );
      airingWrites += res.modifiedCount;
    }
    const report = Object.fromEntries(
      Object.entries(byScope).map(([scope, list]) => [scope, {
        channels: list.length,
        airings14d: list.reduce((a, c) => a + c.airings14d, 0),
        top: list.sort((a, b) => b.airings14d - a.airings14d).slice(0, 15).map((c) => `${c.id} (${c.airings14d})`),
      }])
    );
    console.log(JSON.stringify({ dryRun, activeChannels: Object.values(byScope).flat().length, byScope: report, channelWrites, airingWrites, airingsFrom: from }, null, 1));
  } finally {
    await disconnectMongoDB();
  }
}

if (require.main === module) {
  backfillChannelMarket(process.argv.includes('--dry-run'))
    .then(() => process.exit(0))
    .catch((error) => {
      logger.error('Channel market backfill failed', { error });
      process.exit(1);
    });
}
