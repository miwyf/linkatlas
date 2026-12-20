#!/bin/sh
# Usage: sh restore.sh /path/to/snapshot.db
set -eu
cd "$(dirname "$0")"
umask 077
test -s data/key
test -s "$1"
mkdir -p backups
snapshot=$(mktemp -d backups/restore-XXXXXXXX)
python3 - "$1" "$snapshot" <<'PY'
import sqlite3,sys
src=sqlite3.connect('file:'+sys.argv[1]+'?mode=ro',uri=True)
assert src.execute('pragma integrity_check').fetchone()[0]=='ok'
assert src.execute('select count(*) from users where role="admin"').fetchone()[0]>0
assert src.execute("select 1 from kv where k='graph'").fetchone()
src.backup(sqlite3.connect(sys.argv[2]+'/candidate'))
PY
chown 65532:65532 "$snapshot/candidate"
docker compose stop linkatlas
for f in data/atlas.db data/atlas.db-wal data/atlas.db-shm;do
 if test -f "$f";then mv "$f" "$snapshot/";fi
done
mv "$snapshot/candidate" data/atlas.db
docker compose up -d --no-build
. ./.env
for i in $(seq 1 15); do
  if curl -ksf --noproxy '*' "https://$ATLAS_BIND:18443/health" | grep -q '"ok":true'; then echo "Restored. Previous data in $snapshot";exit 0;fi
  sleep 1
done
docker compose stop linkatlas
for f in data/atlas.db data/atlas.db-wal data/atlas.db-shm;do
 if test -f "$f";then mv "$f" "$snapshot/failed-${f##*/}";fi
done
mv "$snapshot"/atlas.db* data/
docker compose up -d --no-build
exit 1
