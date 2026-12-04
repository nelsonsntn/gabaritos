#!/bin/sh
# Prepara a nova versão e publica no GitHub Pages.
set -e
cd "$(dirname "$0")"
./atualizar.sh
git add -A
git commit -q -m "Atualiza os Gabaritos ($(date +%Y-%m-%d))" || { echo "Nada mudou desde a última publicação."; exit 0; }
git push -q
echo "Publicado. Em 1 ou 2 minutos estará em https://clarejo.com.br/gabaritos/"
