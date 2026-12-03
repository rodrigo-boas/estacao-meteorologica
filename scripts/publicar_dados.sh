#!/usr/bin/env bash
# Publica um arquivo na branch "dados" sem histórico (um commit só, force-push),
# mantendo os outros arquivos que já estão lá (mundo.json e externas.json).
# Uso no GitHub Actions: GH_TOKEN=... bash scripts/publicar_dados.sh caminho/do/arquivo.json
set -euo pipefail
ARQUIVO="$(realpath "$1")"
PASTA="$(mktemp -d)"
cd "$PASTA"
git init -q -b dados
git remote add origin "https://x-access-token:${GH_TOKEN}@github.com/${GITHUB_REPOSITORY}.git"
if git fetch -q --depth 1 origin dados 2>/dev/null; then
  git checkout -q FETCH_HEAD -- .
fi
cp "$ARQUIVO" .
git add -A
git -c user.name="github-actions[bot]" -c user.email="41898282+github-actions[bot]@users.noreply.github.com" \
  commit -q -m "Dados $(date -u +%Y-%m-%dT%H:%MZ)"
git push -q -f origin HEAD:dados
echo "Publicado $(basename "$ARQUIVO") na branch dados"
