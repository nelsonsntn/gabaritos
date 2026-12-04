/* Da imagem da câmera (ou da galeria) à página A4 endireitada, em JPEG, já conferida pelo leitor do Corretor. */
(function (root) {
  'use strict';
  const OMR = root.CG_OMR;
  const PX_MM = 6;            // página final: 1260 × 1782 px (~150 dpi)
  const LADO_DETECCAO = 480;  // quadro pequeno para procurar a folha ao vivo
  const LADO_MAX = 2000;      // quadro grande para endireitar
  const QUALIDADE_JPEG = 0.85;

  const tela = document.createElement('canvas');
  const ctxTela = tela.getContext('2d', { willReadFrequently: true });

  /** Desenha a fonte reduzida para caber em `ladoMax` e devolve a imagem em cinza. */
  function cinza(fonte, largura, altura, ladoMax) {
    const escala = Math.min(1, ladoMax / Math.max(largura, altura));
    tela.width = Math.round(largura * escala);
    tela.height = Math.round(altura * escala);
    ctxTela.drawImage(fonte, 0, 0, tela.width, tela.height);
    return { img: OMR.paraCinza(ctxTela.getImageData(0, 0, tela.width, tela.height)), escala };
  }

  /** Procura a folha no quadro: cantos em frações (0–1) da imagem, ou null. */
  function detectar(fonte, largura, altura) {
    const { img } = cinza(fonte, largura, altura, LADO_DETECCAO);
    const a = OMR.acharAncorasLivre(img);
    if (!a) return null;
    const area = Math.abs(a.reduce((s, p, i) => {
      const q = a[(i + 1) % 4];
      return s + p.x * q.y - q.x * p.y;
    }, 0)) / 2 / (img.width * img.height);
    return { cantos: a.map((p) => ({ x: p.x / img.width, y: p.y / img.height })), area };
  }

  function paraCanvas(pagina) {
    const c = document.createElement('canvas');
    c.width = pagina.width;
    c.height = pagina.height;
    const ctx = c.getContext('2d');
    const dados = ctx.createImageData(pagina.width, pagina.height);
    for (let i = 0, j = 0; i < pagina.gray.length; i++, j += 4) {
      const v = pagina.gray[i];
      dados.data[j] = v; dados.data[j + 1] = v; dados.data[j + 2] = v; dados.data[j + 3] = 255;
    }
    ctx.putImageData(dados, 0, 0);
    return c;
  }

  function miniatura(canvas, largura) {
    const c = document.createElement('canvas');
    c.width = largura;
    c.height = Math.round(canvas.height * largura / canvas.width);
    c.getContext('2d').drawImage(canvas, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.7);
  }

  const emJpeg = (canvas) => new Promise((ok, falha) => canvas.toBlob(
    (b) => (b ? ok(b) : falha(new Error('Não deu para gravar a foto.'))), 'image/jpeg', QUALIDADE_JPEG));

  /**
   * Endireita e confere uma folha.
   * @returns {Promise<{ok: true, folha: object} | {ok: false, erro: string}>}
   */
  async function processar(fonte, largura, altura) {
    const { img } = cinza(fonte, largura, altura, LADO_MAX);
    const ancoras = OMR.acharAncorasLivre(img);
    if (!ancoras) return { ok: false, erro: 'Não achei os quatro quadrados pretos.' };
    const pagina = OMR.endireitar(img, ancoras, PX_MM);
    if (!pagina) return { ok: false, erro: 'Não consegui saber qual é o lado de cima da folha.' };
    const leitura = OMR.lerFolha(pagina);
    if (!leitura.ok) return { ok: false, erro: leitura.erro };
    const canvas = paraCanvas(pagina);
    return {
      ok: true,
      folha: {
        criada: Date.now(),
        jpeg: await emJpeg(canvas),
        largura: pagina.width,
        altura: pagina.height,
        mini: miniatura(canvas, 180),
        nQuestoes: leitura.nQuestoes,
        emBranco: leitura.questoes.filter((q) => q.estado === 'branco').length,
      },
    };
  }

  /** PDF com todas as folhas, na ordem em que foram fotografadas. */
  async function montarPdf(folhas) {
    const paginas = await Promise.all(folhas.map(async (f) => ({
      jpeg: new Uint8Array(await f.jpeg.arrayBuffer()), largura: f.largura, altura: f.altura, cinza: false,
    })));
    return root.CG_PDF.montarPdf(paginas);
  }

  root.CG_Folhas = { detectar, processar, montarPdf };
})(self);
