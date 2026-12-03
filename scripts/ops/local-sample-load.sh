#!/usr/bin/env bash
# Load a real production sample into the local Mongo container (db "guiatv", the backend's default).
#   bash scripts/ops/local-sample-load.sh [DAYS]      (default 30 days of tv_read_airings)
# Re-running replaces the sampled collections (--drop), so local edits are thrown away.
set -euo pipefail
DIR=$(cd "$(dirname "$0")" && pwd)
DAYS=${1:-30}
docker inspect guiatv-mongo >/dev/null 2>&1 || \
  docker run -d --name guiatv-mongo -p 27017:27017 -v guiatv-mongo-data:/data/db --restart unless-stopped mongo:8 >/dev/null
restore() { docker exec -i guiatv-mongo mongorestore --quiet --archive --gzip --drop --nsFrom='$db$.$coll$' --nsTo='guiatv.$coll$'; }
# The server's mongodump has no --nsInclude: one archive per collection.
for c in channels media_catalog tv_program_brands programs tv_broadcast_observations schedules blog_posts          affiliate_merchants affiliate_networks affiliate_offers affiliate_placements affiliate_programs          football_standings football_snapshots football_ingestion_control football_provider_sync_state          editorial_settings tv_read_airings; do
  echo "== $c"
  ssh contabo 'bash -s' < "$DIR/local-sample-dump.sh" "$c" "$DAYS" | restore
done
docker exec guiatv-mongo mongosh --quiet guiatv --eval \
  'db.getCollectionNames().sort().forEach(n => print(n, db.getCollection(n).estimatedDocumentCount()))'
