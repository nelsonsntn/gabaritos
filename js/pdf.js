/* Monta um PDF com uma folha A4 por página, cada uma com uma imagem JPEG (sem biblioteca).
   Função pura: recebe os bytes dos JPEGs e devolve os bytes do PDF. */
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.CG_PDF = m;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const A4_PT = { largura: 595.28, altura: 841.89 };

  function bytesDeTexto(texto) {
    const out = new Uint8Array(texto.length);
    for (let i = 0; i < texto.length; i++) out[i] = texto.charCodeAt(i) & 0xff;
    return out;
  }

  /**
   * @param {Array<{ jpeg: Uint8Array, largura: number, altura: number, cinza?: boolean }>} paginas
   *   largura/altura em pixels da imagem; cinza = JPEG de um só canal.
   * @returns {Uint8Array}
   */
  function montarPdf(paginas) {
    if (!paginas.length) throw new Error('Nenhuma página para o PDF.');
    const partes = [];
    const offsets = [];
    let tamanho = 0;
    const escrever = (dado) => {
      const b = typeof dado === 'string' ? bytesDeTexto(dado) : dado;
      partes.push(b);
      tamanho += b.length;
    };
    const objeto = (numero, corpo) => {
      offsets[numero] = tamanho;
      escrever(`${numero} 0 obj\n`);
      corpo();
      escrever('\nendobj\n');
    };

    escrever('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
    const n = paginas.length;
    // 1 catálogo, 2 árvore de páginas; cada página usa 3 objetos: página, conteúdo, imagem.
    const idPagina = (i) => 3 + i * 3;
    objeto(1, () => escrever('<< /Type /Catalog /Pages 2 0 R >>'));
    const kids = paginas.map((_, i) => `${idPagina(i)} 0 R`).join(' ');
    objeto(2, () => escrever(`<< /Type /Pages /Count ${n} /Kids [${kids}] >>`));

    const { largura: W, altura: H } = A4_PT;
    paginas.forEach((p, i) => {
      const id = idPagina(i);
      objeto(id, () => escrever(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] `
        + `/Resources << /XObject << /Im0 ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`));
      const desenho = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
      objeto(id + 1, () => escrever(`<< /Length ${desenho.length} >>\nstream\n${desenho}\nendstream`));
      objeto(id + 2, () => {
        escrever(`<< /Type /XObject /Subtype /Image /Width ${p.largura} /Height ${p.altura} `
          + `/ColorSpace /${p.cinza ? 'DeviceGray' : 'DeviceRGB'} /BitsPerComponent 8 `
          + `/Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`);
        escrever(p.jpeg);
        escrever('\nendstream');
      });
    });

    const total = 3 + n * 3;
    const inicioXref = tamanho;
    let xref = `xref\n0 ${total}\n0000000000 65535 f \n`;
    for (let i = 1; i < total; i++) xref += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
    escrever(xref);
    escrever(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${inicioXref}\n%%EOF\n`);

    const out = new Uint8Array(tamanho);
    let pos = 0;
    for (const b of partes) { out.set(b, pos); pos += b.length; }
    return out;
  }

  return { montarPdf, A4_PT };
});
