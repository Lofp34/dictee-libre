// Dictée Libre
'use strict';
// Installation sur l’écran d’accueil sans mettre les enregistrements ni les réponses en cache.
self.addEventListener('install', (event) => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || req.mode !== 'navigate') return;
  event.respondWith(
    (async () => {
      try {
        return await fetch(req);
      } catch {
        return new Response(
          '<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Dictée indisponible</title><body><h2>Dictée Libre est hors connexion</h2><p>Vérifie la connexion du téléphone et la disponibilité du serveur.</p><p><a href="/">Réessayer</a></p></body></html>',
          { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } },
        );
      }
    })(),
  );
});
