/* Geometria da folha de respostas, em milímetros (A4 210 × 297).
   Funções puras: usadas tanto para desenhar a folha quanto para lê-la. */
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.CG_Layout = m;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const PAGINA = { largura: 210, altura: 297 };
  const ANCORA_LADO = 7;
  // Centros das quatro âncoras, na ordem: sup. esq., sup. dir., inf. dir., inf. esq.
  const ANCORAS = [
    { x: 12, y: 12 },
    { x: 198, y: 12 },
    { x: 198, y: 285 },
    { x: 12, y: 285 },
  ];
  // Quadradinho que marca o canto superior esquerdo (descobre se a folha está girada).
  const MARCA_ORIENTACAO = { x: 23, y: 12, lado: 3 };
  // Código no rodapé: 6 bits para o nº de questões + 1 bit para 4 alternativas.
  const CODIGO = { x0: 60, passo: 9, y: 285, lado: 3.5, bits: 7 };
  const NOME = { x: 18, y: 30, largura: 174, altura: 18 };
  // Escudos opcionais no cabeçalho (quadrado de 12 mm), alinhados com a caixa do nome.
  // Ficam longe das âncoras e da marca de orientação, para a leitura não se confundir.
  const ESCUDO = { lado: 12, y: 16.5, xEsquerda: 18, xDireita: 180 };

  const MAX_QUESTOES = 60;
  const POR_COLUNA = 20;
  const BOLHA_RAIO = 2.75;
  const BOLHA_PASSO = 8;
  const LINHA_PASSO = 9;
  const COLUNA_LARGURA = 60;
  const GRADE_TOPO = 84;
  const LETRAS = 'ABCDE';

  function validar(nQuestoes, nAlternativas) {
    if (!Number.isInteger(nQuestoes) || nQuestoes < 1 || nQuestoes > MAX_QUESTOES) {
      throw new Error('O número de questões deve ficar entre 1 e ' + MAX_QUESTOES + '.');
    }
    if (nAlternativas !== 4 && nAlternativas !== 5) {
      throw new Error('A folha aceita 4 ou 5 alternativas.');
    }
  }

  function letrasDe(nAlternativas) {
    return LETRAS.slice(0, nAlternativas).split('');
  }

  /** Posição de cada bolha: { nQuestoes, nAlternativas, colunas, questoes: [{ numero, x, y, bolhas }] } */
  function montar(nQuestoes, nAlternativas) {
    validar(nQuestoes, nAlternativas);
    const nColunas = Math.ceil(nQuestoes / POR_COLUNA);
    const porColuna = Math.ceil(nQuestoes / nColunas);
    const xInicio = (PAGINA.largura - nColunas * COLUNA_LARGURA) / 2;
    const letras = letrasDe(nAlternativas);
    const colunas = [];
    for (let c = 0; c < nColunas; c++) {
      const xCol = xInicio + c * COLUNA_LARGURA;
      colunas.push({
        x: xCol,
        cabecalho: letras.map((letra, j) => ({ letra, x: xCol + 16 + j * BOLHA_PASSO, y: GRADE_TOPO })),
      });
    }
    const questoes = [];
    for (let i = 0; i < nQuestoes; i++) {
      const xCol = colunas[Math.floor(i / porColuna)].x;
      const y = GRADE_TOPO + 8 + (i % porColuna) * LINHA_PASSO;
      questoes.push({
        numero: i + 1,
        x: xCol + 8,
        y,
        bolhas: letras.map((letra, j) => ({ letra, x: xCol + 16 + j * BOLHA_PASSO, y })),
      });
    }
    return { nQuestoes, nAlternativas, colunas, questoes };
  }

  function codificar(nQuestoes, nAlternativas) {
    validar(nQuestoes, nAlternativas);
    const bits = [];
    for (let i = 0; i < 6; i++) bits.push((nQuestoes >> i) & 1);
    bits.push(nAlternativas === 4 ? 1 : 0);
    return bits;
  }

  function decodificar(bits) {
    let n = 0;
    for (let i = 0; i < 6; i++) if (bits[i]) n |= 1 << i;
    if (n < 1 || n > MAX_QUESTOES) return null;
    return { nQuestoes: n, nAlternativas: bits[6] ? 4 : 5 };
  }

  function posicoesCodigo() {
    const out = [];
    for (let i = 0; i < CODIGO.bits; i++) out.push({ x: CODIGO.x0 + i * CODIGO.passo, y: CODIGO.y });
    return out;
  }

  return {
    PAGINA, ANCORAS, ANCORA_LADO, MARCA_ORIENTACAO, CODIGO, NOME, ESCUDO,
    MAX_QUESTOES, BOLHA_RAIO, BOLHA_PASSO, LETRAS,
    montar, codificar, decodificar, posicoesCodigo, letrasDe,
  };
});
