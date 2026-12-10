'use strict';

const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map((e) => [e.id, e]));
const CLE = 'dictee-libre-v1';
const LIMITE = 600_000;
const MAX_OCTETS = 16 * 1024 * 1024;
const erreurs = {
  auth: 'Dictée Libre a refusé la connexion. Vérifie son accès sur le serveur.',
  server: 'Dictée Libre ne répond pas correctement.',
  busy: 'Dictée Libre est en cours de chargement ou occupé.',
  timeout: 'Dictée Libre met trop de temps à répondre.',
  audio: 'Le son enregistré est illisible. Recommence la dictée.',
  empty: 'Aucune parole reconnue. Rapproche-toi du micro et réessaie.',
  size: 'La dictée est trop longue. Recommence avec un passage plus court.',
  host: 'Serveur inaccessible. Vérifie ta connexion et ton serveur.',
  interdit: 'Accès refusé. Recharge cette page pour te reconnecter.',
  request: 'Impossible de lire la réponse. Réessaie.',
};
const microErreurs = {
  NotAllowedError:
    'Accès au micro refusé. Autorise le micro dans les réglages de ce site ou dans les réglages de confidentialité de ton téléphone.',
  NotFoundError: 'Aucun microphone détecté. Vérifie le microphone du téléphone.',
  NotReadableError:
    'Le micro est indisponible. Ferme les autres applications qui l’utilisent et réessaie.',
  AbortError: 'Le micro ne s’est pas ouvert. Réessaie dans un instant.',
};

// La prise audio et l’éventuel texte à rétablir ne vivent que dans cette fenêtre.
const formats = new FormatsDictee();
let phase = 'repos';
let prise = null;
let attente = null;
let ancien = null;
let copie = false;
let valide = false;
let copieEnAttente = null;
let derniereDuree = 0;
let messageCopie = 0;
let charge = false;
let configuration = { mode: 'full', redaction: false },
  metriques = null;
function montrerMesures(value) {
  metriques = value;
  const f = (n) => (Number.isFinite(n) ? n.toFixed(2) + ' s' : '—');
  ui.mesures.hidden = false;
  ui.mesures.textContent =
    `${value.engine || 'Whisper'} · Audio ${f(value.audio_seconds)} · Reconnaissance ${f(value.inference_seconds)} · Après l’arrêt ${f(value.after_stop_seconds)}` +
    (value.reformulation_seconds ? ` · Reformulation ${f(value.reformulation_seconds)}` : '');
}
async function etatMoteur() {
  const r = await liaison({ action: 'health' });
  configuration.redaction = !!r.redaction;
  for (const option of ui.format.options) {
    option.disabled =
      option.value !== 'fidele' && !configuration.redaction && !formats.versions[option.value];
  }
  ui.format.title = configuration.redaction
    ? 'Reformuler avec Ollama après la dictée'
    : 'Pour reformuler, active Ollama sur le serveur.';
  return r;
}

let dessin = 0;
const reduit = matchMedia('(prefers-reduced-motion: reduce)');
const vague = new Array(73).fill(0);
const graphe = ui.onde.getContext('2d');

function changerBouton(bouton, symbole, libelle, tourne = false) {
  bouton.querySelector('use').setAttribute('href', '#i-' + symbole);
  bouton.querySelector('svg').classList.toggle('tourne', tourne);
  const texte = bouton.querySelector('span');
  if (texte) texte.textContent = libelle;
  else {
    bouton.title = libelle;
    bouton.setAttribute('aria-label', libelle);
  }
}
function avertir(texte = '') {
  ui.alerte.textContent = texte;
  ui.alerte.hidden = !texte;
}
function libre() {
  return phase === 'repos' || phase === 'pret';
}
function contenu() {
  return Boolean(ui.texte.value.trim());
}
function minute(ms) {
  const secondes = Math.floor(ms / 1000);
  return [Math.floor(secondes / 60), secondes % 60].map((n) => String(n).padStart(2, '0')).join(':');
}
function duree(p) {
  return Math.min(LIMITE, p.cumul + (p.debut === null ? 0 : performance.now() - p.debut));
}
function compter() {
  const n = Array.from(ui.texte.value).length;
  ui.compteur.textContent = n.toLocaleString('fr-FR') + (n > 1 ? ' caractères' : ' caractère');
  ui.copier.disabled = !contenu() || !charge || !libre();
  if (libre() && formats.aAdapter) changerBouton(ui.copier, 'copier', 'Adapter et copier');
  ui.format.value = formats.mode;
  ui.format.disabled = !libre() || !contenu();
  ui.traitement.disabled = !libre();
  ui.avis.hidden = formats.mode === 'fidele' || (phase === 'pret' && !formats.aAdapter);
  ui.avis.textContent = formats.avis();
  ui.effacer.disabled = !libre() || (!ui.texte.value && !ancien);
  const retablir = !ui.texte.value && !!ancien;
  changerBouton(ui.effacer, retablir ? 'retour' : 'effacer', retablir ? 'Rétablir' : 'Effacer');
  ui.nouveau.hidden = !libre() || !contenu();
  if (libre()) changerBouton(ui.principal, 'micro', contenu() ? 'Dicter la suite' : 'Dicter');
}
function afficher(etat) {
  phase = etat;
  const enCours = etat === 'prise' || etat === 'pause';
  ui.studio.dataset.etat = etat;
  ui.texte.disabled = false;
  ui.texte.readOnly = !libre();
  ui.legendeTexte.textContent =
    contenu() && (prise?.remplacer || attente?.remplacer) ? 'Texte précédent' : 'Mon texte';
  if (libre() && contenu())
    ui.legendeTexte.textContent =
      formats.aAdapter || formats.mode === 'fidele' ? 'Dictée fidèle' : formats.plateforme;
  ui.principal.disabled = ['ouverture', 'fin', 'envoi', 'redaction'].includes(etat);
  ui.pause.hidden = !enCours;
  ui.annuler.hidden = !(enCours || etat === 'echec' || etat === 'ouverture');
  ui.duree.textContent = minute(prise ? duree(prise) : (attente?.duree ?? derniereDuree));
  const etats = {
    repos: 'Prêt à dicter',
    ouverture: 'Accès au micro…',
    prise: 'À l’écoute',
    pause: 'En pause',
    fin: 'Fin de la dictée…',
    envoi: 'Transcription en cours',
    echec: 'Dictée en attente',
    redaction: 'Rédaction en cours…',
    pret: formats.mode !== 'fidele' && !formats.aAdapter ? 'Commentaire prêt' : 'Transcription prête',
  };
  ui.etat.textContent = etats[etat];
  if (etat === 'ouverture') changerBouton(ui.principal, 'micro', 'Activation du micro…');
  if (enCours) {
    changerBouton(ui.principal, 'fin', 'Transcrire et copier');
    changerBouton(
      ui.pause,
      etat === 'prise' ? 'pause' : 'reprise',
      etat === 'prise' ? 'Mettre en pause' : 'Reprendre la dictée',
    );
  }
  if (etat === 'fin' || etat === 'envoi') changerBouton(ui.principal, 'retry', 'Transcription…', true);
  if (etat === 'redaction') changerBouton(ui.principal, 'retry', 'Rédaction…', true);
  if (etat === 'echec') changerBouton(ui.principal, 'retry', 'Réessayer');
  compter();
  tracer();
}
function auRepos() {
  afficher(contenu() && valide ? 'pret' : 'repos');
}

function memoriser() {
  try {
    if (ui.texte.value)
      sessionStorage.setItem(
        CLE,
        JSON.stringify({ texte: ui.texte.value, valide, duree: derniereDuree, formats: formats.etat() }),
      );
    else sessionStorage.removeItem(CLE);
  } catch {
    /* Le texte reste dans cette page si le stockage est indisponible. */
  }
}
function preparerCopie() {
  if (!navigator.clipboard?.write || !window.ClipboardItem) return;
  let ok, echec;
  const texte = new Promise((resolve, reject) => {
    ok = resolve;
    echec = reject;
  });
  // WebKit vérifie le geste au moment de write(), avant la réponse réseau.
  try {
    const operation = navigator.clipboard.write([new ClipboardItem({ 'text/plain': texte })]);
    const confirme = (async () => {
      try {
        await operation;
        return true;
      } catch {
        return false;
      }
    })();
    texte.catch(() => {});
    copieEnAttente = { ok, echec, confirme };
  } catch {
    texte.catch(() => {});
  }
}
function interrompreCopie() {
  if (copieEnAttente) copieEnAttente.echec(new Error('Aucun texte à copier.'));
  copieEnAttente = null;
}
function retourCopie() {
  clearTimeout(messageCopie);
  ui.copier.classList.add('copie');
  changerBouton(ui.copier, 'valide', 'Texte copié');
  ui.conseil.textContent = 'Appuie longuement dans ton message, puis choisis « Coller ».';
  messageCopie = setTimeout(effacerRetourCopie, 3900);
}
function effacerRetourCopie() {
  clearTimeout(messageCopie);
  ui.copier.classList.remove('copie');
  ui.conseil.textContent = 'Après la transcription, appuie longuement pour coller.';
  changerBouton(ui.copier, 'copier', formats.aAdapter ? 'Adapter et copier' : 'Copier le texte');
}
async function copier() {
  if (!contenu() || !libre()) return;
  if (formats.aAdapter) {
    preparerCopie();
    await adapterEtCopier(true);
    return;
  }
  const texte = ui.texte.value;
  try {
    await navigator.clipboard.writeText(texte);
    if (texte !== ui.texte.value) return;
    copie = true;
    memoriser();
    retourCopie();
  } catch {
    ui.texte.focus();
    ui.texte.select();
    avertir('Le texte est sélectionné. Utilise la commande Copier de ton téléphone.');
  }
}

function tracer() {
  cancelAnimationFrame(dessin);
  const w = ui.onde.clientWidth,
    h = ui.onde.clientHeight;
  const ratio = window.devicePixelRatio || 1;
  if (ui.onde.width !== Math.round(w * ratio) || ui.onde.height !== Math.round(h * ratio)) {
    ui.onde.width = Math.round(w * ratio);
    ui.onde.height = Math.round(h * ratio);
  }
  graphe.setTransform(ratio, 0, 0, ratio, 0, 0);
  graphe.clearRect(0, 0, w, h);
  const p = prise;
  const actif = phase === 'prise' && !!p;
  const maintenant = performance.now();
  if (actif && maintenant - p.derniereMesure > (reduit.matches ? 150 : 40)) {
    let volume = 0;
    if (p.analyseur && p.contexte.state === 'running') {
      p.analyseur.getFloatTimeDomainData(p.echantillons);
      let energie = 0;
      for (const valeur of p.echantillons) energie += valeur * valeur;
      volume = Math.sqrt(energie / p.echantillons.length);
      p.pic = Math.max(p.pic, volume);
      p.mesures++;
    }
    vague.push(Math.min(1, Math.log1p(32 * volume) / Math.log(23)));
    vague.shift();
    p.derniereMesure = maintenant;
  }
  const degrade = graphe.createLinearGradient(0, 0, w, 0);
  degrade.addColorStop(0, '#968be6');
  degrade.addColorStop(0.52, '#d3cfff');
  degrade.addColorStop(1, '#a0f4dc');
  graphe.strokeStyle = degrade;
  graphe.lineCap = 'round';
  graphe.lineWidth = Math.max(1.7, Math.min(3, (w / vague.length) * 0.55));
  for (let i = 0; i < vague.length; i++) {
    const x = w * ((i + 0.5) / vague.length);
    let amplitude = vague[i];
    if (libre() || phase === 'ouverture') {
      const t = i / (vague.length - 1);
      const enveloppe =
        0.78 * Math.exp(-(((t - 0.36) * 7) ** 2)) + 0.61 * Math.exp(-(((t - 0.66) * 9) ** 2)) + 0.12;
      amplitude = enveloppe * (0.28 + 0.66 * Math.abs(Math.sin(i * 1.83) * Math.cos(i * 0.49)));
    }
    if (['envoi', 'redaction'].includes(phase) && !reduit.matches)
      amplitude = 0.1 + 0.56 * Math.pow((Math.sin(i * 0.21 - maintenant / 260) + 1) / 2, 4);
    const a = Math.max(0.15, amplitude * (h / 2 - 3));
    graphe.globalAlpha = phase === 'pause' ? 0.5 : 1;
    graphe.beginPath();
    graphe.moveTo(x, h / 2 - a);
    graphe.lineTo(x, h / 2 + a);
    graphe.stroke();
  }
  if (actif || (['envoi', 'redaction'].includes(phase) && !reduit.matches))
    dessin = requestAnimationFrame(tracer);
}

async function verifierMicro(p) {
  try {
    p.contexte = new AudioContext();
    p.analyseur = p.contexte.createAnalyser();
    p.analyseur.fftSize = 1024;
    p.echantillons = new Float32Array(p.analyseur.fftSize);
    p.source = p.contexte.createMediaStreamSource(p.flux);
    p.source.connect(p.analyseur);
    if (p.contexte.state === 'suspended') await p.contexte.resume();
  } catch {
    /* L’enregistrement reste utilisable même sans indicateur de niveau. */
  }
}
function liberer(p) {
  clearInterval(p.horloge);
  clearTimeout(p.but);
  if (p.flux)
    for (const piste of p.flux.getTracks()) {
      piste.onended = null;
      piste.stop();
    }
  if (p.contexte && p.contexte.state !== 'closed') {
    try {
      p.source?.disconnect();
    } catch {
      /* Déjà déconnecté. */
    }
    p.contexte.close().catch(() => {});
  }
}
function annuler() {
  ui.provisoire.hidden = true;
  ui.provisoire.textContent = '';
  interrompreCopie();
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
        /* La piste a pu être retirée. */
      }
    }
    liberer(p);
  }
  avertir();
  auRepos();
}
function limite(p) {
  clearTimeout(p.but);
  p.but = setTimeout(
    () => {
      if (prise === p && phase === 'prise') finir();
    },
    Math.max(0, LIMITE - duree(p)),
  );
}
async function demarrer(remplacer = false) {
  if (!libre() || !charge) return;
  formats.choisir('fidele');
  ui.texte.value = formats.texte;
  ui.provisoire.hidden = true;
  ui.provisoire.textContent = '';
  effacerRetourCopie();
  avertir();
  vague.fill(0);
  metriques = null;
  ui.mesures.hidden = true;
  const p = {
    morceaux: [],
    cumul: 0,
    debut: null,
    remplacer,
    mesures: 0,
    pic: 0,
    derniereMesure: 0,
    octets: 0,
    interrompue: false,
  };
  prise = p;
  afficher('ouverture');
  try {
    const flux = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      video: false,
    });
    if (prise !== p) {
      flux.getTracks().forEach((piste) => piste.stop());
      return;
    }
    p.flux = flux;
    const format = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm'].find(
      (t) => MediaRecorder.isTypeSupported(t),
    );
    p.rec = new MediaRecorder(flux, {
      ...(format ? { mimeType: format } : {}),
      audioBitsPerSecond: 64000,
    });
    p.rec.ondataavailable = ({ data }) => {
      if (prise !== p || !data.size) return;
      p.octets += data.size;
      if (p.octets > MAX_OCTETS) {
        annuler();
        avertir(erreurs.size);
        return;
      }
      p.morceaux.push(data);
    };
    p.rec.onerror = () => {
      if (prise !== p) return;
      annuler();
      avertir('Enregistrement interrompu. Vérifie ton micro et recommence.');
    };
    p.rec.onstop = () => {
      if (prise !== p) return;
      const volontaire = phase === 'fin';
      const dureePrise = duree(p);
      liberer(p);
      prise = null;
      const blob = new Blob(p.morceaux, { type: p.rec.mimeType || p.morceaux[0]?.type || 'audio/mp4' });
      p.morceaux.length = 0;
      if (!blob.size || dureePrise < 350 || (p.mesures >= 10 && p.pic < 0.00025)) {
        interrompreCopie();
        auRepos();
        avertir('Aucune voix détectée. Vérifie le micro et dicte à nouveau.');
        return;
      }
      attente = { blob, duree: dureePrise, remplacer: p.remplacer, live: p.live, stop: p.stop };
      if (!volontaire || p.interrompue || !p.demandeEnvoi) {
        interrompreCopie();
        afficher('echec');
        changerBouton(ui.principal, 'retry', 'Transcrire la prise');
        avertir(
          dureePrise >= LIMITE - 500
            ? 'Limite de 10 minutes atteinte. Touche Transcrire pour envoyer cette prise.'
            : 'Le micro a été déconnecté. Tu peux transcrire la partie enregistrée ou l’annuler.',
        );
      } else {
        void transcrire();
      }
    };
    flux.getAudioTracks()[0].onended = () => {
      if (prise === p) {
        p.interrompue = true;
        finir();
      }
    };
    if (configuration.mode !== 'full') {
      const base = remplacer ? '' : formats.versions.fidele;
      p.turbo = await TurboSession.open(flux, configuration.mode, await transportDirect(), (event) => {
        if (prise !== p) return;
        if (event.type === 'lag') {
          avertir(`Traitement en retard d’environ ${Math.round(event.seconds)} secondes.`);
          return;
        }
        if (event.type === 'error') {
          avertir('Le flux est interrompu. La prise complète est conservée pour réessayer.');
          return;
        }
        ui.texte.value = [base, event.text].filter(Boolean).join(' ');
        ui.provisoire.hidden = !event.partial;
        ui.provisoire.textContent = event.partial ? 'Texte provisoire : ' + event.partial : '';
        compter();
      });
      if (prise !== p) {
        await p.turbo.cancel();
        return;
      }
    }
    p.rec.start(500);
    p.debut = performance.now();
    void verifierMicro(p);
    afficher('prise');
    limite(p);
    p.horloge = setInterval(() => {
      if (prise !== p || phase !== 'prise') return;
      const temps = duree(p);
      ui.duree.textContent = minute(temps);
      if (temps >= LIMITE - 60000 && !p.averti) {
        p.averti = true;
        avertir('À 10 minutes, la prise s’arrêtera. Tu pourras ensuite la transcrire.');
      }
      if (temps >= LIMITE) finir();
    }, 200);
  } catch (e) {
    if (prise !== p) return;
    annuler();
    if (p.flux) {
      avertir('Connexion au flux impossible. Vérifie le serveur ou choisis « À l’arrêt ».');
      return;
    }
    avertir(
      microErreurs[e.name] || 'Impossible de démarrer la dictée. Vérifie les autorisations du micro.',
    );
  }
}
function pause() {
  const p = prise;
  if (!p || !['prise', 'pause'].includes(phase)) return;
  try {
    if (phase === 'prise') {
      p.rec.pause();
      p.turbo?.pause(true);
      p.cumul = duree(p);
      p.debut = null;
      clearTimeout(p.but);
      p.flux.getAudioTracks()[0].enabled = false;
      afficher('pause');
    } else {
      p.flux.getAudioTracks()[0].enabled = true;
      avertir();
      p.rec.resume();
      p.turbo?.pause(false);
      p.debut = performance.now();
      limite(p);
      afficher('prise');
    }
  } catch {
    p.interrompue = true;
    finir();
  }
}
function finir(geste = false) {
  const p = prise;
  if (!p || !['prise', 'pause'].includes(phase)) return;
  p.cumul = duree(p);
  p.debut = null;
  p.stop = performance.now();
  if (p.turbo) {
    p.live = p.turbo.finish();
    p.live.catch(() => {});
  }
  p.demandeEnvoi = geste;
  if (geste) preparerCopie();
  afficher('fin');
  clearTimeout(p.but);
  clearInterval(p.horloge);
  if (p.rec.state !== 'inactive') {
    try {
      p.rec.stop();
    } catch {
      annuler();
      avertir('Impossible de terminer la prise. Vérifie le micro et réessaie.');
    }
  }
}

async function transcrire() {
  const a = attente;
  if (!a || phase === 'envoi') return;
  afficher('envoi');
  avertir();
  let reponse;
  const depart = performance.now();
  try {
    reponse = a.live ? await a.live : await liaison({ action: 'transcribe', audio: a.blob });
  } catch {
    reponse = { error: 'audio' };
  }
  if (attente !== a) return;
  if (!reponse.ok || typeof reponse.text !== 'string' || !reponse.text.trim()) {
    interrompreCopie();
    const raison = reponse.error || 'empty';
    if (a.live) {
      a.live = null;
      ui.texte.value = formats.texte;
      afficher('echec');
      avertir('Le flux est interrompu. Réessaie pour transcrire la prise complète.');
      return;
    }
    if (['audio', 'empty', 'size'].includes(raison)) {
      attente = null;
      auRepos();
      avertir(erreurs[raison]);
    } else {
      afficher('echec');
      avertir(
        (erreurs[raison] || erreurs.server) +
          ' Garde cette fenêtre ouverte pour réessayer sans redicter.',
      );
    }
    return;
  }

  ancien = null;
  ui.provisoire.hidden = true;
  ui.provisoire.textContent = '';
  formats.choisir('fidele');
  formats.ajouter(reponse.text, a.remplacer, '\n\n');
  montrerMesures({
    ...reponse.metrics,
    client_seconds: (performance.now() - depart) / 1000,
    after_stop_seconds: (performance.now() - (a.stop || depart)) / 1000,
  });
  ui.texte.value = formats.texte;
  derniereDuree = a.duree;
  attente = null;
  valide = true;
  copie = false;
  effacerRetourCopie();
  memoriser();
  await adapterEtCopier(a.remplacer);
}
async function adapterEtCopier(debut) {
  avertir();
  if (formats.aAdapter) {
    const origine = formats.versions.fidele,
      mode = formats.mode,
      depart = performance.now();
    afficher('redaction');
    const r = await liaison({
      action: 'commentaire',
      mode: formats.mode,
      texte: formats.versions.fidele,
    });
    if (formats.mode !== mode || formats.versions.fidele !== origine) return;
    if (!r.ok || !r.text?.trim()) {
      interrompreCopie();
      auRepos();
      avertir(FormatsDictee.erreur(r.error));
      return;
    }
    formats.adopter(r.text);
    montrerMesures({ ...metriques, reformulation_seconds: (performance.now() - depart) / 1000 });
    ui.texte.value = formats.texte;
    valide = true;
    copie = false;
    debut = true;
    effacerRetourCopie();
    memoriser();
  }
  auRepos();
  ui.texte.scrollTop = debut ? 0 : ui.texte.scrollHeight;
  const final = ui.texte.value;
  const demande = copieEnAttente;
  copieEnAttente = null;
  let reussi = false;
  if (demande) {
    demande.ok(new Blob([final], { type: 'text/plain' }));
    reussi = await demande.confirme;
  }
  if (final !== ui.texte.value || !libre()) return;
  if (reussi) {
    copie = true;
    retourCopie();
  } else ui.conseil.textContent = 'Texte prêt. Touche « Copier le texte » pour le copier.';
}

ui.format.addEventListener('change', async () => {
  if (ui.format.disabled) return;
  formats.choisir(ui.format.value);
  ui.texte.value = formats.texte;
  copie = false;
  effacerRetourCopie();
  avertir();
  memoriser();
  if (libre()) auRepos();
  else afficher(phase);
  if (formats.aAdapter && libre()) {
    preparerCopie();
    await adapterEtCopier(true);
  }
});
ui.traitement.addEventListener('change', () => {
  if (libre()) configuration.mode = ui.traitement.value;
});
ui.principal.addEventListener('click', () => {
  if (libre()) void demarrer();
  else if (phase === 'echec') {
    preparerCopie();
    void transcrire();
  } else finir(true);
});
ui.nouveau.addEventListener('click', () => {
  formats.choisir('fidele');
  ui.texte.value = formats.texte;
  void demarrer(true);
});
ui.annuler.addEventListener('click', annuler);
ui.pause.addEventListener('click', pause);
ui.copier.addEventListener('click', copier);
ui.texte.addEventListener('input', () => {
  formats.modifier(ui.texte.value);
  copie = false;
  ancien = null;
  if (!contenu()) {
    derniereDuree = 0;
    valide = false;
  }
  effacerRetourCopie();
  memoriser();
  auRepos();
});
ui.effacer.addEventListener('click', () => {
  if (!libre()) return;
  if (ui.texte.value) {
    ancien = { texte: ui.texte.value, duree: derniereDuree, valide, formats: formats.etat() };
    formats.effacer();
    ui.texte.value = '';
    ui.mesures.hidden = true;
    derniereDuree = 0;
    valide = false;
  } else if (ancien) {
    formats.charger(ancien.formats, ancien.texte);
    ui.texte.value = ancien.texte;
    derniereDuree = ancien.duree;
    valide = ancien.valide;
    ancien = null;
  }
  copie = false;
  effacerRetourCopie();
  avertir();
  memoriser();
  auRepos();
});
ui.aide.addEventListener('click', () => ui.guide.showModal());
ui.fermer.addEventListener('click', () => ui.guide.close());
ui.tester.addEventListener('click', async () => {
  ui.tester.disabled = true;
  ui.diagnostic.hidden = false;
  ui.diagnostic.textContent = 'Vérification en cours…';
  const etat = await etatMoteur();
  ui.diagnostic.textContent = etat.ok
    ? 'Le serveur répond. ' + (etat.redaction ? 'Reformulation activée.' : 'Reformulation désactivée.')
    : erreurs[etat.error] || erreurs.server;
  ui.tester.disabled = false;
});
document.addEventListener('keydown', (e) => {
  if (e.repeat || e.isComposing || ui.guide.open || e.key !== 'Enter' || !(e.metaKey || e.ctrlKey))
    return;
  e.preventDefault();
  if (['prise', 'pause'].includes(phase)) finir(true);
  else if (libre() && contenu()) void copier();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && phase === 'prise') {
    pause();
    avertir('Dictée en pause. Reprends-la avec le bouton ▶ ou transcris la prise.');
  }
});
window.addEventListener('pagehide', () => {
  if (prise) {
    const p = prise;
    prise = null;
    void p.turbo?.cancel();
    liberer(p);
  }
  interrompreCopie();
  attente = null;
  ancien = null;
  cancelAnimationFrame(dessin);
});
window.addEventListener('pageshow', (event) => {
  if (event.persisted) auRepos();
});
window.addEventListener('resize', tracer);
try {
  const brouillon = JSON.parse(sessionStorage.getItem(CLE) || 'null');
  if (brouillon?.texte) {
    formats.charger(brouillon.formats, brouillon.texte);
    ui.texte.value = formats.texte;
    derniereDuree = brouillon.duree || 0;
    valide = Boolean(brouillon.valide);
  }
} catch {
  /* La dictée fonctionne sans stockage. */
}
charge = true;
auRepos();
void etatMoteur();
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {});
}
