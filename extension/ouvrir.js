'use strict';
// Chrome affiche lui-même le panneau défini dans le manifeste.
// Le document hors écran conserve la prise en pause et termine un envoi déjà demandé.
async function preparer() {
  await navigator.locks.request('atelier-dictee', async () => {
    const url = chrome.runtime.getURL('atelier.html');
    const contextes = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [url],
    });
    if (contextes.length) return;
    await chrome.offscreen.createDocument({
      url: 'atelier.html',
      reasons: ['USER_MEDIA', 'CLIPBOARD'],
      justification:
        'Conserver la dictée en pause quand le panneau se ferme et copier la transcription demandée.',
    });
  });
  return { ok: true };
}
async function traiter(msg, source) {
  if (source.id !== chrome.runtime.id) return { error: 'origine' };
  if (source.url === chrome.runtime.getURL('dictee.html') && msg.type === 'preparer') return preparer();
  if (source.url !== chrome.runtime.getURL('atelier.html')) return { error: 'origine' };
  if (msg.type === 'restaurer') {
    const { brouillon } = await chrome.storage.session.get('brouillon');
    return { brouillon };
  }
  if (msg.type === 'memoire') {
    if (msg.texte)
      await chrome.storage.session.set({
        brouillon: { texte: msg.texte, copie: !!msg.copie, duree: msg.duree || 0, formats: msg.formats },
      });
    else await chrome.storage.session.remove('brouillon');
    return { ok: true };
  }
  if (msg.type === 'presse') {
    try {
      if (!msg.texte || !navigator.clipboard?.writeText) return { ok: false };
      await navigator.clipboard.writeText(msg.texte);
      return { ok: true };
    } catch {
      return { ok: false };
    }
  }
  if (msg.type === 'badge') {
    const styles = {
      prise: ['●', '#c8354c'],
      pause: ['Ⅱ', '#7653c0'],
      envoi: ['…', '#5545c8'],
      redaction: ['…', '#5545c8'],
      pret: ['✓', '#12705e'],
      echec: ['!', '#a3540c'],
      limite: ['Ⅱ', '#7653c0'],
    };
    const [text, color] = styles[msg.phase] || ['', '#5545c8'];
    await chrome.action.setBadgeBackgroundColor({ color });
    await chrome.action.setBadgeText({ text });
    return { ok: true };
  }
  return { error: 'inconnu' };
}
chrome.runtime.onMessage.addListener((msg, source, repondre) => {
  (async () => {
    try {
      repondre(await traiter(msg, source));
    } catch {
      repondre({ error: 'host' });
    }
  })();
  return true;
});
