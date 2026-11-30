#!/usr/bin/env bash
# Imágenes locales a partir de commits. No arranca la aplicación ni el migrador.
set -euo pipefail

vocero=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
nea=$(git -C "${1:?Indica la ruta al repositorio local de Nea}" rev-parse --show-toplevel)
contexto=$(docker context show)
endpoint=$(docker context inspect "$contexto" --format '{{(index .Endpoints "docker").Host}}')
case "$endpoint" in unix://*|npipe://*) ;; *) echo "Se necesita un Docker local." >&2; exit 1;; esac
motor=(docker --context "$contexto")
test "$("${motor[@]}" info --format '{{.OSType}}')" = linux

sha_vocero=$(git -C "$vocero" rev-parse HEAD)
sha_nea=$(git -C "$nea" rev-parse HEAD)
imagen_vocero=luk-as01-vocero:2.7.0-lukas01-rc.1-${sha_vocero:0:7}
imagen_nea=luk-as01-nea:2.0.2-lukas01-rc.1-${sha_nea:0:7}
git -C "$vocero" archive "$sha_vocero" | "${motor[@]}" build --platform linux/amd64 \
  --build-arg "SOURCE_COMMIT=$sha_vocero" -t "$imagen_vocero" -
git -C "$nea" archive "$sha_nea" | "${motor[@]}" build --platform linux/amd64 \
  --build-arg "SOURCE_COMMIT=$sha_nea" --build-arg NEA_VERSION=2.0.2-lukas01-rc.1 -t "$imagen_nea" -

seguro=(--rm --platform linux/amd64 --network none --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m --cap-drop ALL)
"${motor[@]}" run "${seguro[@]}" --user vocero --entrypoint node \
  --mount "type=bind,src=$vocero/scripts/check-kb-linux.mjs,dst=/app/check-kb-linux.mjs,readonly" \
  --mount "type=bind,src=$vocero/tests/fixtures/kb-v1,dst=/fixtures,readonly" \
  "$imagen_vocero" /app/check-kb-linux.mjs
voz=()
if [[ -n "${2:-}" ]]; then
  nota=$(cd -- "$(dirname -- "$2")" && pwd -P)/$(basename -- "$2")
  test -f "$nota"
  voz=(--mount "type=bind,src=$nota,dst=/qa/voz.ogg,readonly")
fi
"${motor[@]}" run "${seguro[@]}" --env PYTHONPATH=/app --entrypoint python \
  --mount "type=bind,src=$nea/scripts/check-luk-as01-linux.py,dst=/qa/check.py,readonly" \
  "${voz[@]}" "$imagen_nea" /qa/check.py
"${motor[@]}" image inspect "$imagen_vocero" "$imagen_nea" \
  --format '{{index .RepoTags 0}} {{.Id}} {{.Os}}/{{.Architecture}}'
