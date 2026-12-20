#!/bin/sh
set -eu
umask 077
cd "$(dirname "$0")"
test "$#" = 2
case "$1" in https://*) ;; *) echo 'HTTPS release URL required'; exit 1;; esac
test "${#2}" = 64
. ./.env
dir=$(mktemp -d ./release-XXXXXXXX)
curl --proto '=https' --proto-redir '=https' -fsSL "$1" -o "$dir/atlas.tgz"
printf '%s  %s\n' "$2" "$dir/atlas.tgz" | sha256sum -c -
tar -xzf "$dir/atlas.tgz" -C "$dir" --no-same-owner -- Dockerfile compose.yaml .dockerignore deploy.sh linkatlas restore.sh update.sh
for f in Dockerfile compose.yaml .dockerignore deploy.sh linkatlas restore.sh update.sh; do
 test -f "$dir/$f" && test ! -L "$dir/$f" || exit 1
done
cp "$dir"/Dockerfile "$dir"/compose.yaml "$dir"/.dockerignore "$dir"/deploy.sh "$dir"/linkatlas "$dir"/restore.sh "$dir"/update.sh .
sh deploy.sh "$ATLAS_BIND"
