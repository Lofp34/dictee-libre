'use strict';
// Une dictée et ses variantes restent séparées. Changer de format ne fait aucun envoi.
class FormatsDictee {
  static options = Object.freeze({
    fidele: 'Dictée fidèle',
    youtube: 'YouTube',
    linkedin: 'LinkedIn',
    x: 'X',
  });
  constructor() {
    this.effacer();
  }
  static accepte(mode) {
    return typeof mode === 'string' && Object.hasOwn(FormatsDictee.options, mode);
  }
  static orthographe(texte) {
    // Une forme adjectivale (« pression anthropique », « bilan entropique »)
    // ne doit pas être transformée en marque par simple ressemblance phonétique.
    return texte
      .replace(/(?<![\p{L}\p{N}])anthropic(?![\p{L}\p{N}])/giu, 'Anthropic')
      .replace(
        /(?<![\p{L}\p{N}])(anthropique|entropique|entropiq|entropik|antropique|antropic|entropic)(?![\p{L}\p{N}])/giu,
        (mot, forme, index, saisie) => {
          const avant = saisie.slice(Math.max(0, index - 82), index);
          const apres = saisie.slice(index + mot.length, index + mot.length + 72);
          const entreprise =
            /(?:\b(?:chez|la société|l[’']entreprise|la firme|la start-up|la startup|le laboratoire|l[’']éditeur) +|(?:développ[ée]e?s?|annonc[ée]e?s?|cré[ée]e?s?|conçu(?:e|s|es)?) +par +|(?:annonces|équipes|outils|modèles|chercheurs|ingénieurs|dirigeants|PDG) +d[’'])$/iu.test(
              avant,
            );
          const editeur =
            /^\s+(?:développe|commercialise|vient de lancer|a lancé|présente|a conçu|édite)\s+(?:Claude|des outils|des modèles|une IA|son modèle|un assistant)/iu.test(
              apres,
            );
          const claude =
            /(?:Claude|Claude Code)\s+(?:est (?:développé|édité) par |d[’']|de )$/iu.test(avant) ||
            /^[\s,]+(?:qui |l[’'](?:éditeur|entreprise) (?:de |derrière ))(?:a créé |développe |édite )?Claude\b/iu.test(
              apres,
            );
          return entreprise || editeur || claude ? 'Anthropic' : mot;
        },
      );
  }
  effacer(mode = 'fidele') {
    this.mode = FormatsDictee.accepte(mode) ? mode : 'fidele';
    this.versions = { fidele: '' };
    this.corrige = false;
  }
  charger(donnees, defaut = '') {
    this.effacer(donnees?.mode);
    this.versions.fidele =
      typeof donnees?.versions?.fidele === 'string' ? donnees.versions.fidele : defaut;
    for (const k of ['youtube', 'linkedin', 'x']) {
      if (typeof donnees?.versions?.[k] === 'string' && donnees.versions[k])
        this.versions[k] = donnees.versions[k];
    }
    this.corrige = !!donnees?.corrige;
  }
  etat() {
    return { mode: this.mode, versions: { ...this.versions }, corrige: this.corrige };
  }
  choisir(mode) {
    if (!FormatsDictee.accepte(mode)) return;
    this.mode = mode;
    this.corrige = false;
  }
  get texte() {
    return this.versions[this.mode] ?? this.versions.fidele;
  }
  get aAdapter() {
    return this.mode !== 'fidele' && !!this.versions.fidele.trim() && !this.versions[this.mode];
  }
  get plateforme() {
    return FormatsDictee.options[this.mode];
  }
  modifier(texte) {
    if (texte === this.texte) return;
    if (this.mode === 'fidele' || this.aAdapter || !texte.trim()) {
      this.versions = { fidele: texte };
      this.corrige = false;
    } else {
      this.versions[this.mode] = texte;
      this.corrige = true;
    }
  }
  ajouter(texte, remplacer = false, separateur = ' ') {
    const avant = remplacer ? '' : (this.corrige ? this.texte : this.versions.fidele).trimEnd();
    this.versions = {
      fidele: (avant ? avant + separateur : '') + FormatsDictee.orthographe(texte.trim()),
    };
    this.corrige = false;
  }
  adopter(commentaire) {
    if (this.aAdapter && typeof commentaire === 'string' && commentaire.trim())
      this.versions[this.mode] = commentaire.trim();
    this.corrige = false;
  }
  avis() {
    if (this.mode === 'fidele') return '';
    return 'Seul le texte est transmis à Ollama pour la reformulation. Rien n’est publié.';
  }
  static erreur(code) {
    const debut =
      {
        desactive: 'La reformulation avec Ollama est désactivée.',
        taille: 'La proposition est trop longue pour ce format.',
        invalide: 'La dictée doit faire au maximum 12 000 caractères.',
      }[code] || 'La reformulation a échoué.';
    return debut + ' Ta dictée est conservée. Réessaie ou choisis « Dictée fidèle ».';
  }
}
