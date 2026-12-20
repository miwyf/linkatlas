#!/bin/sh
set -eu
cd "$(dirname "$0")"
umask 077
test -s linkatlas
test -n "$1"
export ATLAS_BIND="$1"
if [ ! -f .env ]; then
  if ss -ltn | grep -q ':18443 '; then echo 'port already in use'; exit 1; fi
  mkdir -p data
  test ! -e data/atlas.db
  openssl req -x509 -newkey rsa:3072 -nodes -days 365 -keyout data/key.pem -out data/cert.pem -subj "/CN=LinkAtlas" -addext "subjectAltName=IP:$1" 2>/dev/null
  if [ ! -s data/initial ]; then openssl rand -hex 20 >admin-initial; cp admin-initial data/initial; fi
  chown -R 65532:65532 data
  printf 'ATLAS_BIND=%s\n' "$1" >.env
fi
v=$(cat linkatlas Dockerfile compose.yaml | sha256sum | cut -c1-12)
export VERSION="$v"
docker compose build
if test -f data/atlas.db; then
  mkdir -p backups
  python3 - <<'PY'
import sqlite3,time
with sqlite3.connect('data/atlas.db') as src,sqlite3.connect('backups/'+str(time.time_ns())+'.db') as dest:
    src.backup(dest)
PY
fi
old=$(cat active 2>/dev/null || true)
docker compose up -d --no-build
for i in $(seq 1 25); do
  if curl -ksf --noproxy '*' "https://$1:18443/health" | grep -q '"ok":true'; then
    printf '%s' "$v" > active
    printf 'ATLAS_BIND=%s\nVERSION=%s\n' "$1" "$v" >.env
    echo "ready $v"
    exit 0
  fi
  sleep 1
done
if [ -n "$old" ]; then VERSION="$old" docker compose up -d --no-build; fi
exit 1
