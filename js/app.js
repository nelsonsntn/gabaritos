/* Telas, câmera e disparo automático. */
(function () {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const Fila = window.CG_Fila, Folhas = window.CG_Folhas;

  const INTERVALO_MS = 150;     // detecção ao vivo ~6–7 vezes por segundo
  const QUADROS_FIRMES = 3;     // quadros seguidos com a folha parada antes de fotografar
  const TREMOR_MAX = 0.015;     // deslocamento máximo dos cantos entre quadros (fração da imagem)
  const AREA_MIN = 0.12;        // a folha deve ocupar ao menos 12% do quadro
  const QUADROS_AUSENTE = 2;    // quadros sem folha que indicam troca de folha

  const estado = {
    folhas: [],
    fluxo: null,
    trilha: null,
    laco: null,
    firmes: 0,
    anterior: null,
    aguardandoTroca: false,
    ausente: 0,
    ocupado: false,
    travaTela: null,
  };

  /* ---------- Telas ---------- */
  function mostrar(tela) {
    for (const t of ['inicio', 'camera', 'revisao']) $('tela-' + t).hidden = t !== tela;
    if (tela !== 'camera') pararCamera();
    if (tela === 'revisao') desenharGrade();
    if (tela === 'inicio') atualizarInicio();
  }

  const plural = (n) => (n === 1 ? '1 folha' : `${n} folhas`);

  function atualizarInicio() {
    const n = estado.folhas.length;
    $('ver-fila').hidden = n === 0;
    $('ver-fila').textContent = `Ver as ${plural(n)} já fotografadas`;
  }

  function avisar(id, texto) {
    $(id).textContent = texto || '';
    $(id).hidden = !texto;
  }

  /* ---------- Câmera ---------- */
  let abrindo = false;
  async function abrirCamera() {
    if (abrindo || estado.fluxo) return; // toque duplo: uma câmera só
    abrindo = true;
    try { await abrirCameraDeFato(); } finally { abrindo = false; }
  }

  async function abrirCameraDeFato() {
    avisar('inicio-aviso', '');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      avisar('inicio-aviso', 'Este navegador não deixa usar a câmera aqui. Use "Usar fotos da galeria".');
      return;
    }
    try {
      estado.fluxo = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1440 } },
      });
    } catch (e) {
      const negado = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
      avisar('inicio-aviso', negado
        ? 'A câmera foi bloqueada. Libere a câmera para este site nas configurações do navegador e tente de novo.'
        : 'Não consegui abrir a câmera (' + (e && e.message || e) + ').');
      return;
    }
    mostrar('camera');
    const video = $('video');
    video.srcObject = estado.fluxo;
    await video.play().catch(() => {});
    if (!estado.fluxo) return; // fechada enquanto abria
    estado.trilha = estado.fluxo.getVideoTracks()[0];
    const capac = estado.trilha.getCapabilities ? estado.trilha.getCapabilities() : {};
    $('lanterna').hidden = !capac.torch;
    $('lanterna').setAttribute('aria-pressed', 'false');
    rearmar();
    manterTelaAcesa();
    estado.laco = setInterval(olhar, INTERVALO_MS);
  }

  function pararCamera() {
    clearInterval(estado.laco);
    estado.laco = null;
    if (estado.fluxo) estado.fluxo.getTracks().forEach((t) => t.stop());
    estado.fluxo = null;
    estado.trilha = null;
    if (estado.travaTela) estado.travaTela.release().catch(() => {});
    estado.travaTela = null;
    limparMoldura();
  }

  async function manterTelaAcesa() {
    try {
      if (!('wakeLock' in navigator)) return;
      const trava = await navigator.wakeLock.request('screen');
      if (estado.fluxo) estado.travaTela = trava; else trava.release().catch(() => {}); // câmera já fechou
    } catch (e) { /* sem trava, segue */ }
  }

  async function alternarLanterna() {
    if (!estado.trilha) return;
    const ligar = $('lanterna').getAttribute('aria-pressed') !== 'true';
    try {
      await estado.trilha.applyConstraints({ advanced: [{ torch: ligar }] });
      $('lanterna').setAttribute('aria-pressed', String(ligar));
    } catch (e) {
      $('lanterna').hidden = true;
    }
  }

  function rearmar() {
    estado.firmes = 0;
    estado.anterior = null;
    estado.aguardandoTroca = false;
    estado.ausente = 0;
  }

  function situacao(texto, tipo) {
    const el = $('situacao');
    el.textContent = texto;
    el.className = 'situacao' + (tipo ? ' ' + tipo : '');
  }

  function tremor(a, b) {
    return Math.max(...a.map((p, i) => Math.hypot(p.x - b[i].x, p.y - b[i].y)));
  }

  /** Um passo da detecção ao vivo. */
  function olhar() {
    const video = $('video');
    if (estado.ocupado || !video.videoWidth) return;
    const achado = Folhas.detectar(video, video.videoWidth, video.videoHeight);
    desenharMoldura(achado);

    if (!achado) {
      estado.firmes = 0;
      estado.anterior = null;
      estado.ausente++;
      if (estado.aguardandoTroca && estado.ausente >= QUADROS_AUSENTE) estado.aguardandoTroca = false;
      if (!estado.aguardandoTroca) situacao('Aponte para uma folha');
      return;
    }
    estado.ausente = 0;
    if (estado.aguardandoTroca) { situacao('Pronto. Troque a folha', 'boa'); return; }
    if (achado.area < AREA_MIN) { estado.firmes = 0; situacao('Chegue mais perto'); return; }

    const firme = estado.anterior && tremor(achado.cantos, estado.anterior) < TREMOR_MAX;
    estado.firmes = firme ? estado.firmes + 1 : 0;
    estado.anterior = achado.cantos;
    if (estado.firmes >= QUADROS_FIRMES) fotografar(false);
    else situacao('Segure firme…', 'boa');
  }

  async function fotografar(manual) {
    const video = $('video');
    if (estado.ocupado || !video.videoWidth) return;
    estado.ocupado = true;
    situacao('Fotografando…', 'boa');
    try {
      const r = await Folhas.processar(video, video.videoWidth, video.videoHeight);
      if (!r.ok) {
        situacao(r.erro + ' Tente de novo.', 'ruim');
        avisoSonoro(false);
        estado.firmes = 0;
        if (manual) estado.aguardandoTroca = false;
        return;
      }
      await guardar(r.folha);
      piscar();
      avisoSonoro(true);
      estado.aguardandoTroca = true;
      estado.firmes = 0;
      situacao(`Folha ${estado.folhas.length} guardada. Troque a folha`, 'boa');
    } catch (e) {
      situacao('Erro: ' + (e && e.message || e), 'ruim');
    } finally {
      estado.ocupado = false;
    }
  }

  async function guardar(folha) {
    let id;
    try { id = await Fila.adicionar(folha); } catch (e) { id = 'memoria-' + Date.now(); } // sem banco: fica só na memória
    estado.folhas.push({ ...folha, id });
    atualizarContador(true);
  }

  function piscar() {
    const f = $('flash');
    f.classList.add('ativo');
    requestAnimationFrame(() => requestAnimationFrame(() => f.classList.remove('ativo')));
  }

  let audio = null;
  function avisoSonoro(bom) {
    if (navigator.vibrate) navigator.vibrate(bom ? 60 : [40, 60, 40]);
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = bom ? 1320 : 330;
      g.gain.setValueAtTime(0.0001, audio.currentTime);
      g.gain.exponentialRampToValueAtTime(0.25, audio.currentTime + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + (bom ? 0.12 : 0.25));
      o.connect(g).connect(audio.destination);
      o.start();
      o.stop(audio.currentTime + 0.3);
    } catch (e) { /* sem som, segue */ }
  }

  /* ---------- Moldura sobre o vídeo ---------- */
  function limparMoldura() {
    const c = $('moldura');
    c.getContext('2d').clearRect(0, 0, c.width, c.height);
  }

  function desenharMoldura(achado) {
    const c = $('moldura'), video = $('video');
    const dpr = window.devicePixelRatio || 1;
    const cw = c.clientWidth, ch = c.clientHeight;
    if (c.width !== Math.round(cw * dpr)) { c.width = Math.round(cw * dpr); c.height = Math.round(ch * dpr); }
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cw, ch);
    if (!achado) return;
    // object-fit: cover
    const vw = video.videoWidth, vh = video.videoHeight;
    const s = Math.max(cw / vw, ch / vh);
    const ox = (cw - vw * s) / 2, oy = (ch - vh * s) / 2;
    const pts = achado.cantos.map((p) => ({ x: ox + p.x * vw * s, y: oy + p.y * vh * s }));
    const cor = estado.aguardandoTroca ? 'rgba(255,255,255,.7)' : '#2fbf71';
    ctx.lineWidth = 4;
    ctx.strokeStyle = cor;
    ctx.fillStyle = estado.aguardandoTroca ? 'rgba(255,255,255,.08)' : 'rgba(47,191,113,.16)';
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = cor;
    pts.forEach((p) => { ctx.beginPath(); ctx.arc(p.x, p.y, 7, 0, Math.PI * 2); ctx.fill(); });
  }

  /* ---------- Fila ---------- */
  function atualizarContador(nova) {
    $('contador').textContent = plural(estado.folhas.length);
    const tira = $('tira');
    tira.replaceChildren(...estado.folhas.slice(-12).map((f, i, arr) => {
      const img = new Image();
      img.src = f.mini;
      img.alt = '';
      if (nova && i === arr.length - 1) img.className = 'nova';
      return img;
    }));
    tira.scrollLeft = tira.scrollWidth;
  }

  function desenharGrade() {
    const n = estado.folhas.length;
    $('revisao-titulo').textContent = n ? plural(n) : 'Nenhuma folha ainda';
    $('enviar').disabled = $('baixar').disabled = n === 0;
    $('nova-turma').hidden = n === 0;
    avisar('revisao-aviso', '');
    const grade = $('grade');
    if (!n) {
      const p = document.createElement('p');
      p.className = 'vazio';
      p.textContent = 'Toque em "Fotografar mais" para começar.';
      grade.replaceChildren(p);
      return;
    }
    grade.replaceChildren(...estado.folhas.map((f, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-label', `Folha ${i + 1}`);
      const img = new Image();
      img.src = f.mini;
      img.alt = '';
      const num = document.createElement('span');
      num.textContent = i + 1;
      b.append(img, num);
      b.addEventListener('click', () => ampliar(i));
      return b;
    }));
  }

  let ampliadaIndice = -1, ampliadaUrl = null;
  function ampliar(i) {
    const f = estado.folhas[i];
    ampliadaIndice = i;
    if (ampliadaUrl) URL.revokeObjectURL(ampliadaUrl);
    ampliadaUrl = URL.createObjectURL(f.jpeg);
    $('ampliada-img').src = ampliadaUrl;
    const hora = new Date(f.criada).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    $('ampliada-info').textContent = `Folha ${i + 1} · ${f.nQuestoes} questões`
      + (f.emBranco ? ` · ${f.emBranco} em branco` : '') + ` · ${hora}`;
    $('ampliada').showModal();
  }

  async function apagarAmpliada() {
    const f = estado.folhas[ampliadaIndice];
    if (!f) return;
    await Fila.apagar(f.id).catch(() => {});
    estado.folhas.splice(ampliadaIndice, 1);
    atualizarContador(false);
    $('ampliada').close();
    desenharGrade();
  }

  async function novaTurma() {
    if (!confirm(`Apagar as ${plural(estado.folhas.length)} deste celular? Envie o PDF antes, se ainda não enviou.`)) return;
    await Fila.limpar().catch(() => {});
    estado.folhas = [];
    atualizarContador(false);
    mostrar('inicio');
  }

  /* ---------- PDF ---------- */
  function nomeArquivo() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `gabaritos-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}h${p(d.getMinutes())}.pdf`;
  }

  async function gerarArquivo() {
    const bytes = await Folhas.montarPdf(estado.folhas);
    return new File([bytes], nomeArquivo(), { type: 'application/pdf' });
  }

  async function enviar() {
    avisar('revisao-aviso', '');
    try {
      const arquivo = await gerarArquivo();
      if (navigator.canShare && navigator.canShare({ files: [arquivo] })) {
        await navigator.share({ files: [arquivo], title: arquivo.name });
      } else {
        baixarArquivo(arquivo);
      }
    } catch (e) {
      if (e && e.name === 'AbortError') return; // desistiu de compartilhar
      avisar('revisao-aviso', 'Não consegui enviar: ' + (e && e.message || e) + '. Tente "Baixar PDF".');
    }
  }

  async function baixar() {
    avisar('revisao-aviso', '');
    try { baixarArquivo(await gerarArquivo()); } catch (e) {
      avisar('revisao-aviso', 'Não consegui montar o PDF: ' + (e && e.message || e));
    }
  }

  function baixarArquivo(arquivo) {
    const url = URL.createObjectURL(arquivo);
    const a = document.createElement('a');
    a.href = url;
    a.download = arquivo.name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  /* ---------- Galeria ---------- */
  async function daGaleria(arquivos) {
    avisar('inicio-aviso', '');
    let falhas = 0;
    for (const arq of arquivos) {
      let bitmap;
      try {
        bitmap = await createImageBitmap(arq, { imageOrientation: 'from-image' });
        const r = await Folhas.processar(bitmap, bitmap.width, bitmap.height);
        if (r.ok) await guardar(r.folha); else falhas++;
      } catch (e) {
        falhas++;
      } finally {
        if (bitmap) bitmap.close();
      }
    }
    $('galeria').value = '';
    mostrar('revisao');
    if (falhas) {
      avisar('revisao-aviso', `${falhas === 1 ? '1 foto não foi lida' : falhas + ' fotos não foram lidas'}`
        + ': os quatro quadrados pretos precisam aparecer inteiros na foto.');
    }
  }

  /* ---------- Início ---------- */
  async function iniciar() {
    $('abrir-camera').addEventListener('click', abrirCamera);
    $('ver-fila').addEventListener('click', () => mostrar('revisao'));
    $('galeria').addEventListener('change', (e) => daGaleria([...e.target.files]));
    $('sair-camera').addEventListener('click', () => mostrar(estado.folhas.length ? 'revisao' : 'inicio'));
    $('terminar').addEventListener('click', () => mostrar('revisao'));
    $('disparar').addEventListener('click', () => fotografar(true));
    $('lanterna').addEventListener('click', alternarLanterna);
    $('continuar').addEventListener('click', abrirCamera);
    $('enviar').addEventListener('click', enviar);
    $('baixar').addEventListener('click', baixar);
    $('nova-turma').addEventListener('click', novaTurma);
    $('apagar').addEventListener('click', apagarAmpliada);
    $('fechar').addEventListener('click', () => $('ampliada').close());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && estado.fluxo) mostrar(estado.folhas.length ? 'revisao' : 'inicio');
    });

    try {
      estado.folhas = await Fila.listar();
    } catch (e) {
      avisar('inicio-aviso', 'Este navegador não deixa guardar as fotos (modo anônimo?). Elas se perdem se a página fechar.');
    }
    atualizarContador(false);
    mostrar(estado.folhas.length ? 'revisao' : 'inicio');

    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
  }

  iniciar();
})();
