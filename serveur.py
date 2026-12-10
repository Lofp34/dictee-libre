"""Serveur personnel de Dictée Libre. Les deux ports écoutent uniquement en boucle locale."""

import argparse
import asyncio
import base64
import contextlib
import json
import re
import secrets
from pathlib import Path
from urllib.parse import urlsplit

from aiohttp import WSMsgType, web

from moteur import HZ, MAX_SAMPLES, MODELES, Erreur, Moteur

RACINE = Path(__file__).resolve().parent
PARTAGES = ("formats.js", "pcm-worklet.js", "turbo-session.js", "serveur.js")
FICHIERS = ("app.js", "style.css", "sw.js", "manifest.webmanifest")
ENTETES = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin",
    "Permissions-Policy": "microphone=(self), camera=(), geolocation=()",
    "Content-Security-Policy": (
        "default-src 'self'; script-src 'self'; object-src 'none'; frame-ancestors 'none'; "
        "base-uri 'none'; form-action 'self'; worker-src 'self'; connect-src 'self'"
    ),
}


def erreur(code, statut=400):
    return web.json_response({"error": code}, status=statut)


async def direct(request, moteur):
    """Les aperçus portent sur les 30 dernières secondes. La fin recalcule la prise entière."""
    ws = web.WebSocketResponse(
        max_msg_size=96000, receive_timeout=360, heartbeat=25, compress=False
    )
    await ws.prepare(request)
    tampon = bytearray()
    mode = None
    numero = 0
    pause = False
    apercu = None
    prochain = 0

    async def previsualiser(audio):
        try:
            resultat = await moteur.transcrire(audio, pcm=True)
            await ws.send_json({"type": "partial", "partial": resultat["text"]})
        except (Erreur, ConnectionError):
            pass  # Une fenêtre silencieuse ne met pas fin à la dictée.

    try:
        async with asyncio.timeout(30 * 60):
            async for message in ws:
                if message.type != WSMsgType.TEXT:
                    break
                demande = json.loads(message.data)
                if not isinstance(demande, dict):
                    raise Erreur("invalide")
                action = demande.get("action")
                if action == "cancel":
                    break
                if mode is None:
                    mode = demande.get("mode")
                    if action != "start" or mode not in ("blocks", "progressive"):
                        raise Erreur("invalide")
                    intervalle = (30 if mode == "blocks" else 5) * HZ * 2
                    prochain = intervalle
                    await ws.send_json({"type": "ready"})
                elif action in ("pause", "resume"):
                    pause = action == "pause"
                elif action == "audio" and not pause:
                    if demande.get("seq") != numero or not isinstance(
                        demande.get("audio"), str
                    ):
                        raise Erreur("audio")
                    bloc = base64.b64decode(demande["audio"], validate=True)
                    if (
                        not bloc
                        or len(bloc) % 2
                        or len(bloc) > HZ * 4
                        or numero >= 3000
                    ):
                        raise Erreur("audio")
                    if len(tampon) + len(bloc) > MAX_SAMPLES * 2:
                        raise Erreur("size")
                    tampon.extend(bloc)
                    await ws.send_json({"type": "ack", "seq": numero})
                    numero += 1
                    if len(tampon) >= prochain and (apercu is None or apercu.done()):
                        prochain = len(tampon) + intervalle
                        apercu = asyncio.create_task(
                            previsualiser(bytes(tampon[-60 * HZ :]))
                        )
                elif action == "finish":
                    if apercu:
                        apercu.cancel()
                    final = await moteur.transcrire(bytes(tampon), pcm=True)
                    await ws.send_json({"type": "final", **final})
                    break
                else:
                    raise Erreur("invalide")
    except (ValueError, RecursionError, TimeoutError, Erreur) as exc:
        if not ws.closed:
            await ws.send_json(
                {
                    "type": "error",
                    "error": str(exc) if isinstance(exc, Erreur) else "audio",
                }
            )
    except ConnectionError:
        pass
    finally:
        if apercu:
            apercu.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await apercu
        await ws.close()
    return ws


def application(moteur, places, origine=None, code=None):
    mobile = origine is not None
    if mobile and not code:
        raise ValueError("Un code de connexion est requis.")
    session = secrets.token_urlsafe(32)
    noms = (
        {urlsplit(origine).netloc} if mobile else {"127.0.0.1:8765", "localhost:8765"}
    )

    @web.middleware
    async def proteger(request, handler):
        hote = request.headers.get("Host", "")
        if hote not in noms:
            return erreur("interdit", 403)
        origine_attendue = origine or "http://" + hote
        source = request.headers.get("Origin")
        extension = not mobile and re.fullmatch(
            r"chrome-extension://[a-p]{32}", source or ""
        )
        origine_requise = (
            bool(source) or request.method != "GET" or request.path == "/api/live"
        )
        if origine_requise and source != origine_attendue and not extension:
            return erreur("interdit", 403)
        if mobile and not secrets.compare_digest(
            request.cookies.get("__Host-dictee", "").encode(), session.encode()
        ):
            if request.path == "/" and request.method == "GET":
                return web.FileResponse(RACINE / "web/connexion.html")
            if request.path == "/connexion" and request.method == "POST":
                if (
                    request.content_type != "application/x-www-form-urlencoded"
                    or not request.content_length
                    or request.content_length > 512
                ):
                    return erreur("interdit", 403)
                formulaire = await request.post()
                if secrets.compare_digest(
                    formulaire.get("code", "").strip().encode(), code.encode()
                ):
                    reponse = web.Response(status=303, headers={"Location": "/"})
                    reponse.set_cookie(
                        "__Host-dictee",
                        session,
                        secure=True,
                        httponly=True,
                        samesite="Strict",
                        path="/",
                    )
                    return reponse
                await asyncio.sleep(0.7)
                return web.Response(
                    text="Code incorrect. Reviens en arrière et réessaie.", status=403
                )
            if request.method != "GET" or not (
                request.path in ("/style.css", "/manifest.webmanifest")
                or request.path.startswith("/icones/")
            ):
                return erreur("interdit", 403)
        if request.path.startswith("/api/"):
            if request.path != "/api/live" and request.headers.get("X-Dictee") != "1":
                return erreur("interdit", 403)
            if places.locked():
                return erreur("busy", 429)
            async with places:
                try:
                    return await handler(request)
                except Erreur as exc:
                    return erreur(str(exc))
                except web.HTTPRequestEntityTooLarge:
                    return erreur("size", 413)
                except web.HTTPException:
                    raise
                except (ValueError, RecursionError):
                    return erreur("invalide")
                except Exception:  # noqa: BLE001
                    # Éviter de journaliser la dictée, le contenu audio ou une réponse du modèle.
                    return erreur("server", 500)
        return await handler(request)

    async def entetes(request, response):
        response.headers.update(ENTETES)
        if request.path == "/manifest.webmanifest":
            response.content_type = "application/manifest+json"

    async def etat(request):
        return web.json_response({"ok": True, "redaction": bool(moteur.ollama)})

    async def transcrire(request):
        if request.content_type not in {
            "audio/webm",
            "audio/mp4",
            "audio/ogg",
            "audio/wav",
        }:
            return erreur("audio", 415)
        return web.json_response(await moteur.transcrire(await request.read()))

    async def commentaire(request):
        if (
            request.content_type != "application/json"
            or (request.content_length or 0) > 65536
        ):
            return erreur("invalide")
        data = await request.json()
        if not isinstance(data, dict):
            return erreur("invalide")
        return web.json_response(
            await moteur.reformuler(data.get("mode"), data.get("texte"))
        )

    async def flux(request):
        return await direct(request, moteur)

    def fichier(chemin):
        async def servir(request):
            return web.FileResponse(RACINE / chemin)

        return servir

    app = web.Application(client_max_size=16 * 1024 * 1024 + 1, middlewares=[proteger])
    app.on_response_prepare.append(entetes)
    app.router.add_get("/", fichier("web/index.html"))
    for nom in FICHIERS + tuple(
        f"icones/micro-{n}.png" for n in (32, 48, 180, 192, 512)
    ):
        app.router.add_get("/" + nom, fichier("web/" + nom))
    for nom in PARTAGES:
        app.router.add_get("/" + nom, fichier("extension/" + nom))
    app.router.add_get("/api/etat", etat)
    app.router.add_post("/api/transcrire", transcrire)
    app.router.add_post("/api/commentaire", commentaire)
    app.router.add_get("/api/live", flux)
    return app


async def servir(args):
    moteur = Moteur(args.modele, args.lexique, args.ollama)
    print(
        f"Chargement de Whisper {args.modele}… Le premier lancement télécharge le modèle.",
        flush=True,
    )
    await asyncio.to_thread(moteur.charger)
    places = asyncio.Semaphore(3)
    services = []

    async def lancer(app, port):
        runner = web.AppRunner(app, access_log=None, shutdown_timeout=3)
        await runner.setup()
        services.append(runner)
        await web.TCPSite(runner, "127.0.0.1", port).start()

    try:
        await lancer(application(moteur, places), 8765)
        print("Dictée Libre est prête sur http://127.0.0.1:8765", flush=True)
        if args.mobile:
            code = secrets.token_hex(8)
            await lancer(application(moteur, places, args.mobile, code), 8766)
            print(
                f"Accès mobile via {args.mobile} → 127.0.0.1:8766\nCode privé de connexion  {code}",
                flush=True,
            )
        await asyncio.Event().wait()
    finally:
        for runner in services:
            await runner.cleanup()
        moteur.pool.shutdown(wait=False, cancel_futures=True)


def options():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument(
        "--modele", choices=MODELES, default="base", help="Modèle Whisper multilingue"
    )
    p.add_argument(
        "--lexique", default="", help="Mots à privilégier, séparés par des virgules"
    )
    p.add_argument(
        "--ollama", help="Nom d’un modèle Ollama installé en local pour reformuler"
    )
    p.add_argument(
        "--mobile", help="Origine HTTPS privée, sans chemin, relayée vers le port 8766"
    )
    args = p.parse_args()
    if args.mobile:
        args.mobile = args.mobile.rstrip("/")
        if not re.fullmatch(r"https://[a-z0-9.-]+(?::[0-9]{1,5})?", args.mobile):
            p.error(
                "Utilisez une origine HTTPS sans chemin, par exemple https://dictee.example.org"
            )
    if args.ollama and (
        not re.fullmatch(r"[\w./:-]+", args.ollama) or "cloud" in args.ollama.lower()
    ):
        p.error("Choisissez un modèle local Ollama.")
    return args


if __name__ == "__main__":
    try:
        asyncio.run(servir(options()))
    except KeyboardInterrupt:
        pass
