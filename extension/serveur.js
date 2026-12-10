'use strict';
// Cette couche réseau est partagée par le document hors écran et l’application web.
const extension = location.protocol === 'chrome-extension:';
const origine = extension ? 'http://127.0.0.1:8765' : location.origin;

async function liaison({ action, audio, mode, texte }) {
  const etat = action === 'health';
  const redaction = action === 'commentaire';
  const route = etat ? 'etat' : redaction ? 'commentaire' : 'transcrire';
  const controleur = new AbortController();
  const delai = setTimeout(() => controleur.abort(), etat ? 5000 : 300000);
  try {
    const reponse = await fetch(origine + '/api/' + route, {
      method: etat ? 'GET' : 'POST',
      headers: redaction ? { 'X-Dictee': '1', 'Content-Type': 'application/json' } : { 'X-Dictee': '1' },
      body: etat ? undefined : redaction ? JSON.stringify({ mode, texte }) : audio,
      credentials: extension ? 'omit' : 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      signal: controleur.signal,
    });
    if (reponse.status === 403) return { error: 'interdit' };
    return await reponse.json();
  } catch {
    return { error: controleur.signal.aborted ? 'timeout' : 'host' };
  } finally {
    clearTimeout(delai);
  }
}

async function transportDirect() {
  const ws = new WebSocket(origine.replace(/^http/, 'ws') + '/api/live');
  await new Promise((resolve, reject) => {
    const delai = setTimeout(() => {
      ws.close();
      reject(new Error('Délai dépassé'));
    }, 10000);
    ws.addEventListener(
      'open',
      () => {
        clearTimeout(delai);
        resolve();
      },
      { once: true },
    );
    ws.addEventListener(
      'error',
      () => {
        clearTimeout(delai);
        reject(new Error('Connexion impossible'));
      },
      { once: true },
    );
  });
  return {
    listen(fn) {
      ws.addEventListener('message', (e) => fn(JSON.parse(e.data)));
      ws.addEventListener('close', () => fn({ type: 'closed' }));
    },
    send(v) {
      if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(v));
    },
    close() {
      ws.close();
    },
  };
}
