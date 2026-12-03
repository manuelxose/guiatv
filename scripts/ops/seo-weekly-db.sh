#!/usr/bin/env bash
# Read-only weekly SEO data snapshot (roadmap G1). Prints one JSON line; never prints a credential.
#   ssh contabo 'bash -s' < scripts/ops/seo-weekly-db.sh
set -u
ENV=/etc/guiatv/api.env
val() { grep -E "^$1=" "$ENV" | head -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//'; }
U=$(val MONGODB_URI); D=$(val MONGODB_DB_NAME)
FROM=$(date -u -d '13 days ago' +%Y%m%d); TO=$(date -u +%Y%m%d)
mongosh --quiet "$U" --eval "
const d = db.getSiblingDB('$D');
const ag = (c, pl) => d.getCollection(c).aggregate(pl, {allowDiskUse:true}).toArray();
const cov = (field) => ag('tv_read_airings', [
  {\$match: {date: {\$gte: '$FROM', \$lte: '$TO'}}},
  {\$group: {_id: field, airings: {\$sum: 1}, tmdb: {\$sum: {\$cond: [{\$gt: ['\$program.tmdbId', null]}, 1, 0]}}}},
  {\$sort: {airings: -1}}]).map(r => ({key: r._id ?? null, airings: r.airings, tmdb: r.tmdb}));
const b = d.tv_program_brands;
print(EJSON.stringify({
  window: {from: '$FROM', to: '$TO'},
  tmdbByGroup: cov('\$channel.group'),
  tmdbByCategory: cov('\$program.editorialCategory'),
  brandsTotal: b.estimatedDocumentCount(),
  brandsIndexable: b.countDocuments({indexable: true}),
  brandsOwnImage: b.countDocuments({'assets.primary.url': /^\\/storage\\//}),
  brandsEpisodeLike: b.countDocuments({title: /\\bT\\d+\\s*E\\d+|·|episodio|cap[ií]tulo|parte \\d/i}),
  channelsActive: d.channels.countDocuments({active: true}),
  channelsScopeUnknown: d.channels.countDocuments({active: true, \$or: [{'market.scope': {\$exists: false}}, {'market.scope': null}, {'market.scope': 'unknown'}]}),
}, {relaxed: true}));
"
