/* Fila de folhas fotografadas, guardada no IndexedDB do celular (sobrevive a recarregar a página). */
(function (root) {
  'use strict';
  const BANCO = 'gabaritos', LOJA = 'folhas';
  let aberto = null;

  function abrir() {
    if (aberto) return aberto;
    aberto = new Promise((ok, falha) => {
      const req = indexedDB.open(BANCO, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(LOJA, { keyPath: 'id', autoIncrement: true });
      req.onsuccess = () => ok(req.result);
      req.onerror = () => falha(req.error);
    });
    return aberto;
  }

  async function operar(modo, acao) {
    const db = await abrir();
    return new Promise((ok, falha) => {
      const tx = db.transaction(LOJA, modo);
      const req = acao(tx.objectStore(LOJA));
      tx.oncomplete = () => ok(req && req.result);
      tx.onerror = () => falha(tx.error);
      tx.onabort = () => falha(tx.error || new Error('Não deu para guardar a folha no celular.'));
    });
  }

  root.CG_Fila = {
    listar: () => operar('readonly', (s) => s.getAll()),
    adicionar: (folha) => operar('readwrite', (s) => s.add(folha)),
    apagar: (id) => operar('readwrite', (s) => s.delete(id)),
    limpar: () => operar('readwrite', (s) => s.clear()),
  };
})(self);
