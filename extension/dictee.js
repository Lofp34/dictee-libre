'use strict';
const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map((e) => [e.id, e]));
const graphe = ui.onde.getContext('2d');
const vague = new Array(61).fill(0);
const reduit = matchMedia('(prefers-reduced-motion: reduce)');
let phase = 'initial',
  port,
  animation = 0,
  ferme = false,
  remise = 0;
let adapter = false;
function minute(ms) {
  const s = Math.floor(ms / 1000);
  return [Math.floor(s / 60), s % 60].map((n) => String(n).padStart(2, '0')).join(':');
}
function tracer() {
  cancelAnimationFrame(animation);
  const w = ui.onde.clientWidth,
    h = ui.onde.clientHeight,
    r = devicePixelRatio || 1;
  if (ui.onde.width !== Math.round(w * r) || ui.onde.height !== Math.round(h * r)) {
    ui.onde.width = Math.round(w * r);
    ui.onde.height = Math.round(h * r);
  }
  graphe.setTransform(r, 0, 0, r, 0, 0);
  graphe.clearRect(0, 0, w, h);
  const g = graphe.createLinearGradient(0, 0, w, 0);
  g.addColorStop(0, '#968be6');
  g.addColorStop(0.52, '#d3cfff');
  g.addColorStop(1, '#a0f4dc');
  graphe.lineCap = 'round';
  graphe.lineWidth = 2.65;
  graphe.strokeStyle = g;
  const mouvement = ['envoi', 'redaction'].includes(phase) && !reduit.matches;
  const modele = !['prise', 'pause'].includes(phase) || (phase === 'pause' && !vague.some(Boolean));
  for (let i = 0; i < vague.length; i++) {
    const t = i / (vague.length - 1);
    let a = vague[i];
    if (modele) {
      const enveloppe =
        0.78 * Math.exp(-(((t - 0.36) * 7) ** 2)) + 0.61 * Math.exp(-(((t - 0.66) * 9) ** 2)) + 0.12;
      a = enveloppe * (0.28 + 0.66 * Math.abs(Math.sin(i * 1.83) * Math.cos(i * 0.49)));
    }
    if (mouvement) a = 0.09 + 0.6 * Math.pow((Math.sin(i * 0.22 - performance.now() / 260) + 1) / 2, 4);
    const x = (w * (i + 0.5)) / vague.length,
      demi = Math.max(0.15, a * (h / 2 - 3));
    graphe.globalAlpha = phase === 'pause' ? 0.55 : 1;
    graphe.beginPath();
    graphe.moveTo(x, h / 2 - demi);
    graphe.lineTo(x, h / 2 + demi);
    graphe.stroke();
  }
  if (mouvement) animation = requestAnimationFrame(tracer);
}
function bouton(b, icone, texte) {
  b.querySelector('use').setAttribute('href', '#i-' + icone);
  b.querySelector('span').textContent = texte;
}
function alerte(texte = '') {
  ui.alerte.textContent = texte;
  ui.alerte.hidden = !texte;
}
function dimensionner() {
  ui.texte.style.height = 'auto';
  ui.texte.style.height = Math.min(140, ui.texte.scrollHeight + 2) + 'px';
}
function afficher(m) {
  if (m.type === 'niveau') {
    if (phase !== 'prise') return;
    ui.duree.textContent = minute(m.ms);
    vague.push(m.niveau);
    vague.shift();
    tracer();
    return;
  }
  if (m.type !== 'etat') return;
  const dernier = phase;
  phase = m.phase;
  if (m.configuration) {
    ui.traitement.value = m.configuration.mode;
    ui.traitement.disabled = !['repos', 'pret'].includes(phase);
    for (const option of ui.format.options) {
      option.disabled = option.value !== 'fidele' && !m.configuration.redaction;
    }
    ui.format.title = m.configuration.redaction
      ? 'Reformuler avec Ollama après la dictée'
      : 'Pour reformuler, active Ollama sur le serveur.';
  }
  ui.mesures.hidden = !m.metriques;
  if (m.metriques) {
    const f = (n) => (Number.isFinite(n) ? n.toFixed(2) + ' s' : '—');
    ui.mesures.hidden = false;
    ui.mesures.textContent =
      `${m.metriques.engine || 'Whisper'} · Audio ${f(m.metriques.audio_seconds)} · Reconnaissance ${f(m.metriques.inference_seconds)} · Après l’arrêt ${f(m.metriques.after_stop_seconds)}` +
      (m.metriques.reformulation_seconds
        ? ` · Reformulation ${f(m.metriques.reformulation_seconds)}`
        : '');
  }
  adapter = m.adapter;
  ui.format.value = m.mode;
  ui.format.disabled = phase !== 'pret';
  ui.avis.hidden = !m.avis || (phase === 'pret' && !adapter);
  ui.avis.textContent = m.avis;
  const actif = phase === 'prise',
    pause = phase === 'pause',
    termine = phase === 'pret';
  const reprendre = pause || (termine && !!m.texte);
  const noms = {
    repos: 'Prêt à dicter',
    ouverture: 'Accès au micro…',
    prise: 'À l’écoute',
    pause: 'En pause',
    fin: 'Fin de la dictée…',
    envoi: 'Transcription…',
    redaction: 'Rédaction en cours…',
    echec: 'En attente',
    limite: 'Prise en attente',
    pret: m.copie ? 'Texte copié' : 'Texte prêt',
  };
  ui.studio.dataset.etat = phase;
  ui.etat.textContent = noms[phase];
  ui.duree.textContent = minute(m.ms);
  ui.dicter.disabled = !['repos', 'pause', 'pret'].includes(phase);
  bouton(ui.dicter, reprendre ? 'reprise' : 'micro', reprendre ? 'Reprendre' : 'Dicter');
  ui.dicter.title = pause
    ? 'Reprendre la même dictée'
    : reprendre
      ? 'Ajouter la suite au texte'
      : 'Commencer à dicter';
  ui.pause.disabled = !actif;
  ui.nouveau.disabled = ['repos', 'fin', 'envoi', 'redaction', 'ouverture'].includes(phase);
  ui.transcrire.disabled = !(
    actif ||
    pause ||
    phase === 'limite' ||
    phase === 'echec' ||
    (termine && m.texte.trim())
  );
  const titre =
    phase === 'echec'
      ? 'Réessayer'
      : termine
        ? adapter
          ? 'Adapter'
          : 'Copier'
        : phase === 'redaction'
          ? 'Rédaction…'
          : phase === 'envoi'
            ? 'Transcription…'
            : 'Transcrire';
  bouton(ui.transcrire, phase === 'echec' ? 'retry' : 'copier', titre);
  ui.transcrire.title = termine
    ? adapter
      ? 'Adapter au réseau choisi et copier'
      : 'Copier à nouveau'
    : 'Transcrire et copier dans le presse-papiers';
  ui.resultat.hidden = !m.texte && !m.hypothese;
  if (ui.texte.value !== m.texte) ui.texte.value = m.texte;
  ui.provisoire.hidden = !m.hypothese;
  ui.provisoire.textContent = m.hypothese ? 'Texte provisoire : ' + m.hypothese : '';
  ui.texte.readOnly = !termine;
  if (m.texte) {
    ui.legendeTexte.textContent =
      adapter || m.mode === 'fidele' ? 'Dictée fidèle' : FormatsDictee.options[m.mode];
    if (ui.texte.value !== m.texte) ui.texte.value = m.texte;
    ui.info.textContent = m.copie ? 'Prêt à coller' : adapter ? 'À adapter' : 'Modifiable';
    dimensionner();
    if (dernier === 'envoi') ui.texte.scrollTop = ui.texte.scrollHeight;
    if (dernier === 'redaction') ui.texte.scrollTop = 0;
  }
  if (actif && dernier !== 'pause') vague.fill(0);
  alerte(m.alerte);
  tracer();
}
function envoyer(type, suite = {}) {
  if (ferme) return;
  try {
    port.postMessage({ type, ...suite });
  } catch {
    alerte('Connexion interrompue. Rouvre le panneau de dictée.');
  }
}
async function connecter() {
  try {
    const r = await chrome.runtime.sendMessage({ type: 'preparer' });
    if (!r?.ok) throw new Error();
    if (ferme) return;
    const lien = chrome.runtime.connect({ name: 'panneau' });
    port = lien;
    lien.onMessage.addListener((m) => {
      remise = 0;
      afficher(m);
    });
    lien.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (ferme) return;
      if (++remise <= 2) setTimeout(connecter, 100);
      else alerte('Rouvre la dictée pour rétablir la connexion.');
    });
    envoyer('etat');
  } catch {
    alerte('La dictée n’a pas pu démarrer. Recharge l’extension dans Chrome.');
  }
}
ui.dicter.addEventListener('click', async () => {
  if (ui.dicter.disabled) return;
  ui.dicter.disabled = true;
  alerte();
  try {
    if (phase !== 'pause') {
      const permission = await navigator.permissions.query({ name: 'microphone' });
      if (permission.state !== 'granted') {
        const flux = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        flux.getTracks().forEach((piste) => piste.stop());
      }
    }
    envoyer('dicter');
  } catch (e) {
    ui.dicter.disabled = false;
    alerte(
      e.name === 'NotAllowedError'
        ? 'Autorise le microphone de cette extension dans Chrome et l’accès de Chrome au micro dans les réglages de ton ordinateur.'
        : 'Le micro est indisponible. Vérifie ton entrée audio et réessaie.',
    );
  }
});
ui.format.addEventListener('change', () => envoyer('choisir', { mode: ui.format.value }));
ui.traitement.addEventListener('change', () => envoyer('moteur', { mode: ui.traitement.value }));
ui.pause.addEventListener('click', () => envoyer('pause'));
ui.transcrire.addEventListener('click', async () => {
  if (phase === 'pret' && !adapter) {
    try {
      await navigator.clipboard.writeText(ui.texte.value);
      ui.info.textContent = 'Copié';
      ui.etat.textContent = 'Texte copié';
      alerte();
      envoyer('modifier', { texte: ui.texte.value, copie: true });
    } catch {
      ui.texte.select();
      alerte('Texte sélectionné. Copie-le avec Ctrl+C ou ⌘C.');
    }
    return;
  }
  envoyer('transcrire');
});
ui.nouveau.addEventListener('click', () => envoyer('nouveau'));
ui.texte.addEventListener('input', () => {
  envoyer('modifier', { texte: ui.texte.value });
  ui.transcrire.disabled = !ui.texte.value.trim();
  ui.info.textContent = 'Modifié';
  ui.etat.textContent = 'Texte prêt';
  bouton(ui.dicter, ui.texte.value ? 'reprise' : 'micro', ui.texte.value ? 'Reprendre' : 'Dicter');
  alerte();
  dimensionner();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.repeat && !e.isComposing) {
    e.preventDefault();
    ui.transcrire.click();
  }
});
window.addEventListener('pagehide', () => {
  ferme = true;
  cancelAnimationFrame(animation);
  try {
    port?.disconnect();
  } catch {
    /* Déjà déconnecté. */
  }
});
tracer();
void connecter();
