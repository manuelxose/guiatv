#!/usr/bin/env bash
# Read-only inventory of active channels with 14-day airing counts (roadmap A1). Prints JSON; never prints a credential.
#   ssh contabo 'bash -s' < scripts/ops/channels-inventory.sh > channels-inventory.json
set -u
ENV=/etc/guiatv/api.env
val() { grep -E "^$1=" "$ENV" | head -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//'; }
U=$(val MONGODB_URI); D=$(val MONGODB_DB_NAME)
FROM=$(date -u -d '13 days ago' +%Y%m%d); TO=$(date -u +%Y%m%d)
mongosh --quiet "$U" --eval "
const d = db.getSiblingDB('$D');
const n = new Map(d.tv_read_airings.aggregate([{\$match: {date: {\$gte: '$FROM', \$lte: '$TO'}}}, {\$group: {_id: '\$channel.id', n: {\$sum: 1}, group: {\$first: '\$channel.group'}}}], {allowDiskUse: true}).toArray().map(r => [r._id, r]));
const rows = d.channels.find({active: true}, {_id: 0, id: 1, name: 1, type: 1, group: 1, sourceIds: 1, aliases: 1, market: 1, region: 1}).toArray()
  .map(c => ({...c, readGroup: n.get(c.id)?.group ?? null, airings14d: n.get(c.id)?.n ?? 0}))
  .sort((a, b) => b.airings14d - a.airings14d);
print(EJSON.stringify(rows, {relaxed: true}));
"
