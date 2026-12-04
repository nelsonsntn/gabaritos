/* Leitura óptica da folha de respostas (OMR).
   Entrada: imagem em tons de cinza { width, height, gray: Uint8Array } (0 = preto, 255 = branco).
   Tudo aqui é função pura, sem DOM, para poder ser testado no Node. */
(function (root, factory) {
  const L = (typeof module === 'object' && module.exports) ? require('./layout.js') : root.CG_Layout;
  const m = factory(L);
  if (typeof module === 'object' && module.exports) module.exports = m;
  else root.CG_OMR = m;
})(typeof self !== 'undefined' ? self : this, function (L) {
  'use strict';

  const LIMITES = {
    marcada: 0.38,      // escuridão a partir da qual a bolha conta como pintada
    branco: 0.16,       // abaixo disso a bolha está vazia
    folgaRelativa: 0.55, // segunda bolha acima de 55% da primeira gera dúvida
    regiaoCanto: 0.22,  // fração da página onde se procura cada âncora
  };

  /** RGBA (ImageData) → cinza. */
  function paraCinza(imageData) {
    const { width, height, data } = imageData;
    const gray = new Uint8Array(width * height);
    for (let i = 0, j = 0; j < gray.length; i += 4, j++) {
      gray[j] = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000;
    }
    return { width, height, gray };
  }

  /** Limiar de Otsu sobre o histograma da imagem inteira. */
  function otsu(gray) {
    const hist = new Float64Array(256);
    for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
    const total = gray.length;
    let soma = 0;
    for (let t = 0; t < 256; t++) soma += t * hist[t];
    let somaB = 0, pesoB = 0, melhor = 0, limiar = 128;
    for (let t = 0; t < 256; t++) {
      pesoB += hist[t];
      if (pesoB === 0) continue;
      const pesoF = total - pesoB;
      if (pesoF === 0) break;
      somaB += t * hist[t];
      const mB = somaB / pesoB;
      const mF = (soma - somaB) / pesoF;
      const v = pesoB * pesoF * (mB - mF) * (mB - mF);
      if (v > melhor) { melhor = v; limiar = t; }
    }
    return limiar;
  }

  /** Componentes escuros dentro de um retângulo da imagem. */
  function componentes(img, limiar, x0, y0, x1, y1) {
    const w = x1 - x0, h = y1 - y0;
    const visto = new Uint8Array(w * h);
    const lista = [];
    const pilha = [];
    for (let yy = 0; yy < h; yy++) {
      for (let xx = 0; xx < w; xx++) {
        const k = yy * w + xx;
        if (visto[k] || img.gray[(y0 + yy) * img.width + x0 + xx] >= limiar) continue;
        visto[k] = 1;
        pilha.push(k);
        let n = 0, sx = 0, sy = 0, minX = xx, maxX = xx, minY = yy, maxY = yy;
        while (pilha.length) {
          const p = pilha.pop();
          const px = p % w, py = (p - px) / w;
          n++; sx += px; sy += py;
          if (px < minX) minX = px; if (px > maxX) maxX = px;
          if (py < minY) minY = py; if (py > maxY) maxY = py;
          const viz = [p - 1, p + 1, p - w, p + w];
          const ok = [px > 0, px < w - 1, py > 0, py < h - 1];
          for (let v = 0; v < 4; v++) {
            const q = viz[v];
            if (!ok[v] || visto[q]) continue;
            if (img.gray[(y0 + ((q - (q % w)) / w)) * img.width + x0 + (q % w)] < limiar) {
              visto[q] = 1;
              pilha.push(q);
            }
          }
        }
        lista.push({
          n, cx: x0 + sx / n + 0.5, cy: y0 + sy / n + 0.5,
          largura: maxX - minX + 1, altura: maxY - minY + 1,
        });
      }
    }
    return lista;
  }

  /** Procura as quatro âncoras, uma em cada canto da imagem. Ordem: sup.esq, sup.dir, inf.dir, inf.esq. */
  function acharAncoras(img, limiar) {
    const { width: W, height: H } = img;
    const ladoEsperado = Math.min(W, H) / L.PAGINA.largura * L.ANCORA_LADO;
    const min = ladoEsperado * 0.5, max = ladoEsperado * 1.9;
    const rx = Math.round(W * LIMITES.regiaoCanto), ry = Math.round(H * LIMITES.regiaoCanto);
    const cantos = [[0, 0], [W, 0], [W, H], [0, H]];
    const regioes = [[0, 0, rx, ry], [W - rx, 0, W, ry], [W - rx, H - ry, W, H], [0, H - ry, rx, H]];
    const achadas = [];
    for (let i = 0; i < 4; i++) {
      const [x0, y0, x1, y1] = regioes[i];
      const candidatas = componentes(img, limiar, x0, y0, x1, y1).filter((c) => {
        const aspecto = c.largura / c.altura;
        return c.largura >= min && c.largura <= max && c.altura >= min && c.altura <= max
          && aspecto > 0.7 && aspecto < 1.43 && c.n / (c.largura * c.altura) >= 0.7;
      });
      if (!candidatas.length) return null;
      const [kx, ky] = cantos[i];
      candidatas.sort((a, b) => Math.hypot(a.cx - kx, a.cy - ky) - Math.hypot(b.cx - kx, b.cy - ky));
      achadas.push({ x: candidatas[0].cx, y: candidatas[0].cy, lado: (candidatas[0].largura + candidatas[0].altura) / 2 });
    }
    return achadas;
  }

  /** Resolve o sistema 8×8 da homografia que leva src[i] → dst[i]. */
  function homografia(src, dst) {
    const A = [];
    for (let i = 0; i < 4; i++) {
      const { x, y } = src[i], { x: u, y: v } = dst[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
    }
    for (let c = 0; c < 8; c++) {
      let piv = c;
      for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[piv][c])) piv = r;
      if (Math.abs(A[piv][c]) < 1e-12) return null;
      [A[c], A[piv]] = [A[piv], A[c]];
      for (let r = 0; r < 8; r++) {
        if (r === c) continue;
        const f = A[r][c] / A[c][c];
        for (let k = c; k < 9; k++) A[r][k] -= f * A[c][k];
      }
    }
    const h = A.map((linha, i) => linha[8] / linha[i]);
    return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
  }

  function aplicar(H, x, y) {
    const w = H[6] * x + H[7] * y + H[8];
    return { x: (H[0] * x + H[1] * y + H[2]) / w, y: (H[3] * x + H[4] * y + H[5]) / w };
  }

  function pixel(img, x, y) {
    const xi = Math.round(x), yi = Math.round(y);
    if (xi < 0 || yi < 0 || xi >= img.width || yi >= img.height) return 255;
    return img.gray[yi * img.width + xi];
  }

  /** Valores de cinza num anel (mm) em torno de (cx, cy) na folha. raioInterno 0 = disco. */
  function amostras(img, H, passo, cx, cy, raioInterno, raioExterno) {
    const vals = [];
    for (let dy = -raioExterno; dy <= raioExterno; dy += passo) {
      for (let dx = -raioExterno; dx <= raioExterno; dx += passo) {
        const d = Math.hypot(dx, dy);
        if (d > raioExterno || d < raioInterno) continue;
        const p = aplicar(H, cx + dx, cy + dy);
        vals.push(pixel(img, p.x, p.y));
      }
    }
    return vals;
  }

  const media = (v) => v.reduce((a, b) => a + b, 0) / (v.length || 1);
  function mediana(v) {
    const s = v.slice().sort((a, b) => a - b);
    return s.length ? s[s.length >> 1] : 255;
  }

  /** 0 = papel limpo, 1 = tão escuro quanto as âncoras. */
  function escuridao(contexto, cx, cy, raio, aneis) {
    const { img, H, passo, tinta } = contexto;
    const dentro = media(amostras(img, H, passo, cx, cy, 0, raio));
    const fundo = mediana(amostras(img, H, passo, cx, cy, aneis[0], aneis[1]));
    const faixa = Math.max(fundo - tinta, 40);
    return Math.min(1, Math.max(0, (fundo - dentro) / faixa));
  }

  function montarContexto(img, ancorasImagem, giro) {
    const canon = L.ANCORAS;
    const dst = canon.map((_, i) => ancorasImagem[(i + giro) % 4]);
    const H = homografia(canon, dst);
    if (!H) return null;
    const distImg = Math.hypot(dst[1].x - dst[0].x, dst[1].y - dst[0].y);
    const pxPorMm = distImg / (canon[1].x - canon[0].x);
    const passo = Math.max(0.12, 0.9 / pxPorMm);
    const tinta = media(canon.flatMap((a) => amostras(img, H, passo, a.x, a.y, 0, L.ANCORA_LADO * 0.3)));
    return { img, H, passo, tinta, pxPorMm };
  }

  function escuridaoQuadrado(ctx, p, lado) {
    return escuridao(ctx, p.x, p.y, lado * 0.32, [lado * 0.8, lado * 1.1]);
  }

  function classificar(escores, letras) {
    const ordem = escores.map((e, i) => ({ e, i })).sort((a, b) => b.e - a.e);
    const [p1, p2] = ordem;
    const e2 = p2 ? p2.e : 0;
    if (p1.e < LIMITES.branco) return { resposta: null, estado: 'branco' };
    const marcadas = ordem.filter((o) => o.e >= LIMITES.marcada).length;
    if (marcadas >= 2 && e2 >= p1.e * 0.7) return { resposta: null, estado: 'dupla' };
    const duvidosa = p1.e < LIMITES.marcada || (e2 >= LIMITES.branco && e2 >= p1.e * LIMITES.folgaRelativa);
    return { resposta: letras[p1.i], estado: duvidosa ? 'duvida' : 'ok' };
  }

  /**
   * Lê uma folha.
   * @returns {{ ok: boolean, erro?: string, H?: number[], giro?: number, nQuestoes?: number,
   *   nAlternativas?: number, questoes?: Array<{numero:number, escores:number[], resposta:string|null, estado:string}> }}
   */
  /** Limiares a tentar: Otsu e, como reserva, o meio entre o papel (mediana) e os pixels mais escuros. */
  function limiaresCandidatos(gray) {
    const hist = new Uint32Array(256);
    for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
    const percentil = (p) => {
      const alvo = gray.length * p;
      let acc = 0;
      for (let t = 0; t < 256; t++) { acc += hist[t]; if (acc >= alvo) return t; }
      return 255;
    };
    const reserva = Math.round((percentil(0.5) + percentil(0.001)) / 2);
    const o = otsu(gray);
    return Math.abs(o - reserva) < 8 ? [o] : [o, reserva];
  }

  function lerFolha(img) {
    let ancoras = null;
    for (const limiar of limiaresCandidatos(img.gray)) {
      ancoras = acharAncoras(img, limiar);
      if (ancoras) break;
    }
    if (!ancoras) return { ok: false, erro: 'Não achei os quatro quadrados pretos dos cantos.' };

    let melhor = null;
    for (let giro = 0; giro < 4; giro++) {
      const ctx = montarContexto(img, ancoras, giro);
      if (!ctx) continue;
      const o = L.MARCA_ORIENTACAO;
      const e = escuridaoQuadrado(ctx, o, o.lado);
      if (!melhor || e > melhor.e) melhor = { e, ctx, giro };
    }
    if (!melhor || melhor.e < 0.5) return { ok: false, erro: 'Não consegui descobrir a orientação da folha.' };
    const ctx = melhor.ctx;

    const bits = L.posicoesCodigo().map((p) => (escuridaoQuadrado(ctx, p, L.CODIGO.lado) >= 0.5 ? 1 : 0));
    const codigo = L.decodificar(bits);
    if (!codigo) return { ok: false, erro: 'O código do rodapé da folha está ilegível.' };

    const layout = L.montar(codigo.nQuestoes, codigo.nAlternativas);
    const letras = L.letrasDe(codigo.nAlternativas);
    const r = L.BOLHA_RAIO;
    const questoes = layout.questoes.map((q) => {
      const escores = q.bolhas.map((b) => escuridao(ctx, b.x, b.y, r * 0.7, [r + 0.9, r + 1.7]));
      return { numero: q.numero, escores: escores.map((e) => Math.round(e * 100) / 100), ...classificar(escores, letras) };
    });
    return {
      ok: true, H: ctx.H, giro: melhor.giro, pxPorMm: ctx.pxPorMm,
      nQuestoes: codigo.nQuestoes, nAlternativas: codigo.nAlternativas, questoes,
    };
  }

  /** Recorta um retângulo da folha (em mm) já endireitado, com a resolução pedida. */
  function desentortar(img, H, rect, pxPorMm) {
    const width = Math.round(rect.largura * pxPorMm);
    const height = Math.round(rect.altura * pxPorMm);
    const gray = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const p = aplicar(H, rect.x + (x + 0.5) / pxPorMm, rect.y + (y + 0.5) / pxPorMm);
        gray[y * width + x] = pixel(img, p.x, p.y);
      }
    }
    return { width, height, gray };
  }


  /**
   * Procura as quatro âncoras numa foto em que a folha pode ocupar só parte da imagem (mesa em volta).
   * Ordem devolvida: sup.esq, sup.dir, inf.dir, inf.esq da imagem. null se não houver folha confiável.
   */
  function acharAncorasLivre(img) {
    for (const limiar of limiaresCandidatos(img.gray)) {
      const a = ancorasNaImagemToda(img, limiar);
      if (a) return a;
    }
    return null;
  }

  function ancorasNaImagemToda(img, limiar) {
    const { width: W, height: H } = img;
    const ladoPagina = Math.min(W, H) / L.PAGINA.largura * L.ANCORA_LADO;
    const min = Math.max(5, ladoPagina * 0.25), max = ladoPagina * 1.9;
    const quadrados = componentes(img, limiar, 0, 0, W, H).filter((c) => {
      const aspecto = c.largura / c.altura;
      return c.largura >= min && c.largura <= max && c.altura >= min && c.altura <= max
        && aspecto > 0.6 && aspecto < 1.67 && c.n / (c.largura * c.altura) >= 0.55;
    });
    if (quadrados.length < 4) return null;
    const area = (c) => c.n;
    const quarto = quadrados.map(area).sort((a, b) => b - a)[3];
    // Âncoras são os maiores quadrados da folha; bolinhas pintadas e o código do rodapé são menores.
    const grandes = quadrados.filter((c) => area(c) >= quarto * 0.55);
    const extremo = (f) => grandes.reduce((m, c) => (f(c) > f(m) ? c : m));
    const cantos = [
      extremo((c) => -c.cx - c.cy), extremo((c) => c.cx - c.cy),
      extremo((c) => c.cx + c.cy), extremo((c) => -c.cx + c.cy),
    ];
    if (new Set(cantos).size < 4) return null;
    const pts = cantos.map((c) => ({ x: c.cx, y: c.cy, lado: (c.largura + c.altura) / 2 }));
    return quadrilateroPlausivel(pts) ? pts : null;
  }

  /** Confere se os quatro pontos parecem os cantos de uma folha A4 vista de frente ou um pouco de lado. */
  function quadrilateroPlausivel(p) {
    const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    const lados = [d(p[0], p[1]), d(p[1], p[2]), d(p[2], p[3]), d(p[3], p[0])];
    const curto = Math.min(lados[0] + lados[2], lados[1] + lados[3]) / 2;
    const longo = Math.max(lados[0] + lados[2], lados[1] + lados[3]) / 2;
    const razaoA4 = (L.ANCORAS[1].x - L.ANCORAS[0].x) / (L.ANCORAS[2].y - L.ANCORAS[1].y);
    const razao = curto / longo;
    if (razao < razaoA4 * 0.7 || razao > Math.min(1, razaoA4 * 1.35)) return false;
    // Cada lado oposto parecido com o outro (perspectiva moderada).
    if (Math.min(lados[0], lados[2]) / Math.max(lados[0], lados[2]) < 0.6) return false;
    if (Math.min(lados[1], lados[3]) / Math.max(lados[1], lados[3]) < 0.6) return false;
    // Convexo, sem cruzar.
    let sinal = 0;
    for (let i = 0; i < 4; i++) {
      const a = p[i], b = p[(i + 1) % 4], c = p[(i + 2) % 4];
      const z = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      if (sinal && Math.sign(z) !== sinal) return false;
      sinal = Math.sign(z);
    }
    // As quatro âncoras do mesmo tamanho (com folga para a perspectiva).
    const tam = p.map((a) => a.lado);
    if (Math.max(...tam) / Math.min(...tam) > 1.6) return false;
    // Tamanho das âncoras coerente com o tamanho da folha.
    const ladoEsperado = longo / (L.ANCORAS[2].y - L.ANCORAS[1].y) * L.ANCORA_LADO;
    return p.every((a) => a.lado > ladoEsperado * 0.45 && a.lado < ladoEsperado * 1.8);
  }

  /**
   * Endireita a folha fotografada numa página A4 em pé, como se viesse do scanner.
   * Fora da área impressa fica branco, para a mesa não confundir a leitura depois.
   * @returns {{ width, height, gray } | null}
   */
  function endireitar(img, ancorasImagem, pxPorMm) {
    let melhor = null;
    for (let giro = 0; giro < 4; giro++) {
      const ctx = montarContexto(img, ancorasImagem, giro);
      if (!ctx) continue;
      const o = L.MARCA_ORIENTACAO;
      const e = escuridaoQuadrado(ctx, o, o.lado);
      if (!melhor || e > melhor.e) melhor = { e, ctx };
    }
    if (!melhor || melhor.e < 0.5) return null;
    const pagina = desentortar(img, melhor.ctx.H, { x: 0, y: 0, largura: L.PAGINA.largura, altura: L.PAGINA.altura }, pxPorMm);
    const m = MARGEM_LIMPA;
    const x0 = Math.round(m.esquerda * pxPorMm), x1 = Math.round((L.PAGINA.largura - m.direita) * pxPorMm);
    const y0 = Math.round(m.topo * pxPorMm), y1 = Math.round((L.PAGINA.altura - m.baixo) * pxPorMm);
    for (let y = 0; y < pagina.height; y++) {
      for (let x = 0; x < pagina.width; x++) {
        if (x < x0 || x >= x1 || y < y0 || y >= y1) pagina.gray[y * pagina.width + x] = 255;
      }
    }
    return pagina;
  }

  // Faixa da borda (mm) que fica branca na página endireitada: nada impresso ali.
  const MARGEM_LIMPA = { esquerda: 3, direita: 3, topo: 3, baixo: 2 };

  return { LIMITES, paraCinza, otsu, acharAncoras, homografia, aplicar, classificar, lerFolha, desentortar,
    acharAncorasLivre, endireitar };
});
