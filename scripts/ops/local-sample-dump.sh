#!/usr/bin/env bash
# Read-only dump of a real production sample for local development (see scripts/ops/local-sample-load.sh).
#   ssh contabo 'bash -s' < scripts/ops/local-sample-dump.sh <collection> > c.archive.gz
# Writes a gzipped mongodump archive to stdout. Never dumps users, sessions, chats or analytics (personal data).
set -euo pipefail
ENV=/etc/guiatv/api.env
val() { grep -E "^$1=" "$ENV" | head -1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//'; }
U=$(val MONGODB_URI); D=$(val MONGODB_DB_NAME)
C=${1:?usage: <collection> [DAYS for tv_read_airings]}
case "$C" in users|auth_sessions|chat_*|user_*|analytics_*|password_reset_tokens) echo "refused: personal data" >&2; exit 2 ;; esac
Q=()
if [ "$C" = tv_read_airings ]; then
  FROM=$(date -d "-${2:-30} days" +%Y%m%d)
  Q=(--query="{\"date\":{\"\$gte\":\"$FROM\"}}")
fi
mongodump --quiet --uri="$U" --db="$D" --collection="$C" ${Q[@]+"${Q[@]}"} --archive --gzip
