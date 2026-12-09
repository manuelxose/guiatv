#!/usr/bin/env bash
# Removes from tv_read_airings the copies of iptv-epg's filler day (TvReadModelBuilder.dropFillerTimelines stops new
# ones; `programs` no longer holds most past days, so a rebuild cannot clean them). An airing is a copy when the same
# start minute + brand sits on >= 20 channels that day and only iptv-epg vouches for it: real fan-outs (Xarxa locals,
# La 1 regional splits) stop at 19 and carry another feed. Same rule for the M12-G3B archive tv_broadcast_observations,
# whose archiver never deletes and stores sources as hostnames. Also removes feed "No Data" markers stored as programmes
# (TvReadModelBuilder.PLACEHOLDER_PROGRAM_TITLE). Dry run by default; prints counts, never a credential.
#   ssh contabo 'bash -s' < scripts/ops/epg-filler-cleanup.sh              (dry run)
#   ssh contabo 'bash -s -- --apply' < scripts/ops/epg-filler-cleanup.sh   (deletes; then re-run A6 programme-editorial)
set -u
APPLY=false; [ "${1:-}" = "--apply" ] && APPLY=true
ENV=/etc/guiatv/api.env
val() { grep -E "^$1=" "$ENV" | head -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//'; }
U=$(val MONGODB_URI); D=$(val MONGODB_DB_NAME)
SINCE=$(date -u -d '30 days ago' +%Y%m%d)
mongosh --quiet "$U" --eval "
const d = db.getSiblingDB('$D');
const APPLY = $APPLY;
const PRIMARY = 'https://iptv-epg.org/files/epg-es.xml.gz';
const SPANISH = ['national_tdt', 'regional', 'spanish_pay', 'spanish_ott'];
const BRANDS = ['valle_salvaje', 'telediario_2'];
const ids = d.tv_read_airings.aggregate([
  {\$group: {_id: {date: '\$date', start: {\$substrCP: ['\$airing.start', 0, 16]}, brand: '\$program.brandKey'},
    channels: {\$addToSet: '\$channel.id'},
    onlyPrimary: {\$push: {\$cond: [{\$eq: ['\$sourceProvenance.schedule', [PRIMARY]]}, '\$_id', '\$\$REMOVE']}}}},
  {\$match: {'channels.19': {\$exists: true}}},
  {\$unwind: '\$onlyPrimary'},
  {\$project: {_id: '\$onlyPrimary'}},
], {allowDiskUse: true}).toArray().map(r => r._id);
const doomed = new Set(ids.map(String));
const brands = {};
for (const b of BRANDS) {
  const before = new Set(), after = new Map();
  d.tv_read_airings.find({'program.brandKey': b, date: {\$gte: '$SINCE'}, 'channel.market.scope': {\$in: SPANISH}}, {_id: 1, 'channel.id': 1}).forEach(a => {
    before.add(a.channel.id);
    if (!doomed.has(String(a._id))) after.set(a.channel.id, (after.get(a.channel.id) || 0) + 1);
  });
  brands[b] = {channels30dBefore: before.size, channels30dAfter: after.size, after: Object.fromEntries(after)};
}
const total = d.tv_read_airings.estimatedDocumentCount();
const last30 = d.tv_read_airings.countDocuments({date: {\$gte: '$SINCE'}});
const last30Copies = ids.length ? d.tv_read_airings.countDocuments({_id: {\$in: ids}, date: {\$gte: '$SINCE'}}) : 0;
const obsIds = d.tv_broadcast_observations.aggregate([
  {\$group: {_id: {start: '\$startUtc', title: '\$titleKey'}, channels: {\$addToSet: '\$channelId'},
    onlyPrimary: {\$push: {\$cond: [{\$eq: ['\$sources', ['iptv-epg.org']]}, '\$_id', '\$\$REMOVE']}}}},
  {\$match: {'channels.19': {\$exists: true}}},
  {\$unwind: '\$onlyPrimary'},
  {\$project: {_id: '\$onlyPrimary'}},
], {allowDiskUse: true}).toArray().map(r => r._id);
const PLACEHOLDER = /^\s*(?:no data|sin datos|no information|no info|n\/a|no game today)\s*\$/i;
const phIds = d.tv_read_airings.find({'program.title': PLACEHOLDER}, {_id: 1}).toArray().map(r => r._id);
const phObsIds = d.tv_broadcast_observations.find({titleKey: PLACEHOLDER}, {_id: 1}).toArray().map(r => r._id);
const observations = d.tv_broadcast_observations.estimatedDocumentCount();
let deleted = 0, obsDeleted = 0, phDeleted = 0, phObsDeleted = 0;
if (APPLY) {
  for (let i = 0; i < ids.length; i += 1000) deleted += d.tv_read_airings.deleteMany({_id: {\$in: ids.slice(i, i + 1000)}}).deletedCount;
  for (let i = 0; i < phIds.length; i += 1000) phDeleted += d.tv_read_airings.deleteMany({_id: {\$in: phIds.slice(i, i + 1000)}}).deletedCount;
  for (let i = 0; i < phObsIds.length; i += 1000) phObsDeleted += d.tv_broadcast_observations.deleteMany({_id: {\$in: phObsIds.slice(i, i + 1000)}}).deletedCount;
  for (let i = 0; i < obsIds.length; i += 1000) obsDeleted += d.tv_broadcast_observations.deleteMany({_id: {\$in: obsIds.slice(i, i + 1000)}}).deletedCount;
}
print(EJSON.stringify({apply: APPLY, airings: total, copies: ids.length, airings30d: last30, copies30d: last30Copies, deleted, observations, obsCopies: obsIds.length, obsDeleted, placeholders: phIds.length, placeholdersDeleted: phDeleted, obsPlaceholders: phObsIds.length, obsPlaceholdersDeleted: phObsDeleted, brands}, {relaxed: true}));
"
