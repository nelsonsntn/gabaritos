#!/bin/sh
# Copia o leitor do Corretor (fonte única em ../js) e muda a versão do cache, para os celulares receberem a nova versão.
set -e
cd "$(dirname "$0")"
cp ../js/layout.js ../js/omr.js ../js/pdf.js js/
v=$(date +%Y%m%d-%H%M%S)
sed -i "s/^const VERSAO=.*/const VERSAO=\"gabaritos-$v\";/" sw.js
echo "Pasta preparada (versão $v)."
