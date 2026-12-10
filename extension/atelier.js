'use strict';

const DUREE_MAX = 600000;
const VOLUME_MAX = 12 * 1024 * 1024;
const erreurs = {
  host: 'Démarre le serveur Dictée Libre sur ton ordinateur, puis clique sur Réessayer.',
  busy: 'Dictée Libre est occupé. Réessaie dans un instant.',
  interdit: 'Connexion refusée. Vérifie que le serveur local est à jour.',
  timeout: 'Le serveur a mis trop de temps à répondre. Réessaie.',
  server: 'Dictée Libre est indisponible. Réessaie.',
  empty: 'Aucune parole reconnue. Dicte à nouveau.',
  size: 'Enregistrement trop volumineux. Dicte un passage plus court.',
  audio: 'La prise est illisible. Recommence la dictée.',
};
const panneaux = new Set();
const formats = new FormatsDictee();
let phase = 'repos',
  prise = null,
  attente = null,
  texte = '',
  copie = false,
  dureeAvant = 0,
  alerte = '';
let derniereMemoire = Promise.resolve();
let configuration = { mode: 'full', redaction: false },
  metriques = null,
  hypothese = '';
async function etatMoteur() {
  const etat = await liaison({ action: 'health' });
  configuration.redaction = !!etat.redaction;
  afficher();
}
async function demander(msg) {
  try {
    return (await chrome.runtime.sendMessage(msg)) || { error: 'host' };
  } catch {
    return { error: 'host' };
  }
}
const initialisation = (async () => {
  const { brouillon } = await demander({ type: 'restaurer' });
  if (brouillon?.texte) {
    formats.charger(brouillon.formats, brouillon.texte);
    texte = formats.texte;
    copie = !!brouillon.copie;
    dureeAvant = Number(brouillon.duree) || 0;
    phase = 'pret';
  }
})();
function sauvegarder() {
  const etat = { type: 'memoire', texte, copie, duree: dureeAvant, formats: formats.etat() };
  derniereMemoire = (async (avant) => {
    await avant;
    await demander(etat);
  })(derniereMemoire);
}
function duree(p) {
  return Math.min(DUREE_MAX, p.cumul + (p.debut === null ? 0 : performance.now() - p.debut));
}
function informer(msg) {
  for (const panneau of panneaux) {
    try {
      panneau.postMessage(msg);
    } catch {
      /* Fermeture en cours. */
    }
  }
}
function afficher() {
  informer({
    type: 'etat',
    phase,
    texte,
    hypothese,
    copie,
    alerte,
    mode: formats.mode,
    adapter: formats.aAdapter,
    avis: formats.avis(),
    configuration,
    metriques,
    ms: prise ? duree(prise) : (attente?.ms ?? dureeAvant),
  });
}
function definir(valeur, avis = '') {
  phase = valeur;
  alerte = avis;
  afficher();
  void demander({ type: 'badge', phase });
}
function repos(avis = '') {
  definir(texte ? 'pret' : 'repos', avis);
}
function liberer(p) {
  clearInterval(p.horloge);
  clearTimeout(p.expiration);
  clearTimeout(p.finPause);
  for (const piste of p.flux?.getTracks() || []) {
    piste.onended = null;
    piste.stop();
  }
  if (p.contexte && p.contexte.state !== 'closed') p.contexte.close().catch(() => {});
}
function jeter() {
  hypothese = '';
  const p = prise;
  prise = null;
  attente = null;
  if (p) {
    void p.turbo?.cancel();
    p.morceaux.length = 0;
    if (p.rec && p.rec.state !== 'inactive') {
      try {
        p.rec.stop();
      } catch {
        /* La piste est déjà fermée. */
      }
    }
    liberer(p);
  }
}
function horloge(p) {
  clearTimeout(p.expiration);
  p.expiration = setTimeout(
    () => {
      if (p === prise && phase === 'prise') arreter(false);
    },
    Math.max(0, DUREE_MAX - duree(p)),
  );
  clearInterval(p.horloge);
  p.horloge = setInterval(() => {
    if (prise !== p || phase !== 'prise') return;
    if (!panneaux.size) {
      suspendre();
      return;
    }
    const ms = duree(p);
    if (ms >= DUREE_MAX) {
      arreter(false);
      return;
    }
    let niveau = 0;
    if (p.analyseur && p.contexte.state === 'running') {
      p.analyseur.getFloatTimeDomainData(p.echantillons);
      let somme = 0;
      for (const f of p.echantillons) somme += f * f;
      const rms = Math.sqrt(somme / p.echantillons.length);
      p.pic = Math.max(p.pic, rms);
      p.mesures++;
      niveau = Math.min(1, Math.log1p(32 * rms) / Math.log(23));
    }
    informer({ type: 'niveau', ms, niveau });
  }, 45);
}
async function demarrer() {
  if (phase === 'pause' && prise) {
    const p = prise;
    try {
      clearTimeout(p.finPause);
      p.flux.getAudioTracks()[0].enabled = true;
      p.rec.resume();
      p.debut = performance.now();
      p.turbo?.pause(false);
      definir('prise');
      horloge(p);
    } catch {
      arreter(false);
    }
    return;
  }
  if (!['repos', 'pret'].includes(phase) || !panneaux.size) return;
  formats.choisir('fidele');
  texte = formats.texte;
  hypothese = '';
  metriques = null;
  const p = { cumul: 0, debut: null, morceaux: [], octets: 0, mesures: 0, pic: 0, envoyer: false };
  prise = p;
  definir('ouverture');
  try {
    const flux = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, noiseSuppression: true, echoCancellation: true },
      video: false,
    });
    if (prise !== p || !panneaux.size) {
      flux.getTracks().forEach((t) => t.stop());
      if (prise === p) {
        prise = null;
        repos();
      }
      return;
    }
    p.flux = flux;
    p.rec = new MediaRecorder(flux, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 48000 });
    p.rec.ondataavailable = ({ data }) => {
      if (prise !== p || !data.size) return;
      p.octets += data.size;
      if (p.octets > VOLUME_MAX) {
        jeter();
        repos(erreurs.size);
        return;
      }
      p.morceaux.push(data);
    };
    p.rec.onerror = () => {
      if (prise === p) {
        jeter();
        repos('Prise interrompue. Vérifie ton micro et réessaie.');
      }
    };
    p.rec.onstop = () => {
      if (prise !== p) return;
      const ms = duree(p);
      liberer(p);
      prise = null;
      const blob = new Blob(p.morceaux, { type: 'audio/webm' });
      p.morceaux.length = 0;
      if (!blob.size || ms < 300 || (p.mesures >= 10 && p.pic < 0.00025)) {
        repos('Aucune voix détectée. Vérifie ton micro et réessaie.');
        return;
      }
      attente = { ms, blob, live: p.live, stop: p.stop };
      if (p.envoyer) void transcrire();
      else
        definir(
          'limite',
          ms >= DUREE_MAX
            ? 'Limite de 10 minutes atteinte. Transcris cette prise pour poursuivre.'
            : 'Prise conservée. Transcris-la avant de reprendre.',
        );
    };
    flux.getAudioTracks()[0].onended = () => {
      if (p === prise) arreter(false);
    };
    if (configuration.mode !== 'full') {
      const base = texte;
      p.turbo = await TurboSession.open(flux, configuration.mode, await transportDirect(), (event) => {
        if (prise !== p) return;
        if (event.type === 'lag') {
          alerte = `Traitement en retard d’environ ${Math.round(event.seconds)} secondes.`;
          afficher();
          return;
        }
        if (event.type === 'error') {
          alerte = 'Le flux est interrompu. La prise complète est conservée pour réessayer.';
          afficher();
          return;
        }
        texte = [base, event.text].filter(Boolean).join(' ');
        hypothese = event.partial || '';
        afficher();
      });
      if (prise !== p) {
        await p.turbo.cancel();
        return;
      }
    }
    p.rec.start(500);
    p.debut = performance.now();
    try {
      p.contexte = new AudioContext();
      p.analyseur = p.contexte.createAnalyser();
      p.analyseur.fftSize = 1024;
      p.echantillons = new Float32Array(p.analyseur.fftSize);
      p.source = p.contexte.createMediaStreamSource(flux);
      p.source.connect(p.analyseur);
      if (p.contexte.state === 'suspended') p.contexte.resume().catch(() => {});
    } catch {
      /* Le micro reste utilisable sans analyse de niveau. */
    }
    definir('prise');
    horloge(p);
  } catch (e) {
    if (prise !== p) return;
    jeter();
    if (p.flux) {
      repos('Connexion au flux impossible. Vérifie le serveur ou choisis « À l’arrêt ».');
      return;
    }
    repos(
      e.name === 'NotAllowedError'
        ? 'Autorise le microphone pour la dictée dans Chrome et dans les réglages de ton ordinateur.'
        : 'Micro indisponible. Vérifie les réglages audio de ton ordinateur.',
    );
  }
}
function suspendre() {
  if (phase !== 'prise' || !prise) return;
  const p = prise;
  try {
    p.rec.pause();
    p.cumul = duree(p);
    p.debut = null;
    p.turbo?.pause(true);
    p.flux.getAudioTracks()[0].enabled = false;
    clearTimeout(p.expiration);
    clearInterval(p.horloge);
    p.finPause = setTimeout(
      () => {
        if (p === prise && phase === 'pause') arreter(false);
      },
      15 * 60 * 1000,
    );
    definir('pause');
  } catch {
    arreter(false);
  }
}
function arreter(envoyer) {
  const p = prise;
  if (!p || !['prise', 'pause'].includes(phase)) return;
  p.cumul = duree(p);
  p.debut = null;
  p.envoyer = envoyer;
  p.stop = performance.now();
  if (p.turbo) {
    p.live = p.turbo.finish();
    p.live.catch(() => {});
  }
  clearTimeout(p.expiration);
  clearInterval(p.horloge);
  clearTimeout(p.finPause);
  definir('fin');
  try {
    if (p.rec.state !== 'inactive') p.rec.stop();
  } catch {
    jeter();
    repos(erreurs.audio);
  }
}
async function copier() {
  const valeur = texte;
  if (!valeur.trim()) return;
  let reussi = (await demander({ type: 'presse', texte: valeur })).ok;
  if (!reussi) {
    // Dans les versions antérieures à Chrome 157, le worker ne dispose pas de clipboard.
    const presse = document.getElementById('presse');
    try {
      presse.value = valeur;
      presse.focus();
      presse.select();
      reussi = document.execCommand('copy');
    } catch {
      reussi = false;
    } finally {
      presse.value = '';
    }
  }
  if (valeur !== texte) return;
  copie = !!reussi;
  sauvegarder();
  repos(
    copie
      ? ''
      : 'Copie automatique indisponible. Clique sur « Copier » ou sélectionne ton texte et fais Ctrl+C ou ⌘C.',
  );
}
async function adapterEtCopier() {
  if (formats.aAdapter) {
    const origine = formats.versions.fidele,
      mode = formats.mode,
      depart = performance.now();
    definir('redaction');
    const r = await liaison({
      action: 'commentaire',
      mode: formats.mode,
      texte: formats.versions.fidele,
    });
    if (formats.mode !== mode || formats.versions.fidele !== origine) return;
    if (!r.ok || typeof r.text !== 'string' || !r.text.trim()) {
      copie = false;
      sauvegarder();
      repos(FormatsDictee.erreur(r.error));
      return;
    }
    formats.adopter(r.text);
    texte = formats.texte;
    metriques = { ...metriques, reformulation_seconds: (performance.now() - depart) / 1000 };
    sauvegarder();
  }
  await copier();
}
async function transcrire() {
  if (!attente || phase === 'envoi') return;
  const a = attente;
  definir('envoi');
  let r;
  const depart = performance.now();
  try {
    r = a.live ? await a.live : await liaison({ action: 'transcribe', audio: a.blob });
  } catch {
    r = { error: 'audio' };
  }
  if (attente !== a) return;
  if (!r.ok || typeof r.text !== 'string' || !r.text.trim()) {
    const motif = r.error || 'empty';
    if (a.live) {
      a.live = null;
      texte = formats.texte;
      definir(
        'echec',
        'Le flux est interrompu. Clique sur Réessayer pour transcrire la prise complète.',
      );
      return;
    }
    if (['empty', 'size', 'audio'].includes(motif)) {
      attente = null;
      repos(erreurs[motif]);
    } else definir('echec', (erreurs[motif] || erreurs.server) + ' La prise est conservée.');
    return;
  }
  hypothese = '';
  formats.choisir('fidele');
  formats.ajouter(r.text);
  texte = formats.texte;
  metriques = {
    ...r.metrics,
    client_seconds: (performance.now() - depart) / 1000,
    after_stop_seconds: (performance.now() - (a.stop || depart)) / 1000,
  };
  attente = null;
  copie = false;
  dureeAvant = a.ms;
  sauvegarder();
  await copier();
}
async function action(msg, panneau) {
  await initialisation;
  if (!panneaux.has(panneau)) return;
  if (msg.type === 'etat') {
    afficher();
    void etatMoteur();
    return;
  }
  if (
    msg.type === 'moteur' &&
    ['repos', 'pret'].includes(phase) &&
    ['full', 'blocks', 'progressive'].includes(msg.mode)
  ) {
    configuration.mode = msg.mode;
    afficher();
    return;
  }
  if (
    msg.type === 'choisir' &&
    !['fin', 'envoi', 'redaction', 'ouverture'].includes(phase) &&
    FormatsDictee.accepte(msg.mode)
  ) {
    if (msg.mode !== 'fidele' && !configuration.redaction && !formats.versions[msg.mode]) return;
    formats.choisir(msg.mode);
    texte = formats.texte;
    copie = false;
    alerte = '';
    sauvegarder();
    afficher();
    if (phase === 'pret' && formats.aAdapter) await adapterEtCopier();
    return;
  }
  if (msg.type === 'modifier' && phase === 'pret' && typeof msg.texte === 'string') {
    formats.modifier(msg.texte);
    texte = formats.texte;
    copie = !!msg.copie;
    alerte = '';
    sauvegarder();
    return;
  }
  if (msg.type === 'dicter') {
    await demarrer();
    return;
  }
  if (msg.type === 'pause') {
    suspendre();
    return;
  }
  if (msg.type === 'nouveau' && !['fin', 'envoi', 'redaction'].includes(phase)) {
    jeter();
    formats.effacer();
    texte = '';
    dureeAvant = 0;
    copie = false;
    metriques = null;
    sauvegarder();
    repos();
    void etatMoteur();
    return;
  }
  if (msg.type === 'transcrire') {
    if (['prise', 'pause'].includes(phase)) arreter(true);
    else if (['limite', 'echec'].includes(phase)) await transcrire();
    else if (phase === 'pret' && texte) await adapterEtCopier();
  }
}
chrome.runtime.onConnect.addListener((panneau) => {
  if (
    panneau.name !== 'panneau' ||
    panneau.sender?.id !== chrome.runtime.id ||
    panneau.sender.url !== chrome.runtime.getURL('dictee.html')
  )
    return;
  panneaux.add(panneau);
  panneau.onMessage.addListener((msg) => {
    void action(msg, panneau).catch(() => {
      jeter();
      repos(erreurs.server);
    });
  });
  panneau.onDisconnect.addListener(() => {
    panneaux.delete(panneau);
    if (!panneaux.size) {
      if (phase === 'ouverture') {
        jeter();
        repos();
      } else suspendre();
    }
  });
  void action({ type: 'etat' }, panneau);
});
