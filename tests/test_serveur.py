"""Tests sans micro ni téléchargement de modèle. L’inférence est remplacée par un double."""

import asyncio
import base64
import io
import unittest
import wave
from unittest.mock import AsyncMock, patch

from aiohttp.test_utils import AioHTTPTestCase

from moteur import HZ, Erreur, Moteur, decoder
from serveur import application

LOCAL = "127.0.0.1:8765"
ENTETES = {"Host": LOCAL, "Origin": "http://" + LOCAL, "X-Dictee": "1"}
MOBILE = "dictee.example.org"
DISTANT = {"Host": MOBILE, "Origin": "https://" + MOBILE, "X-Dictee": "1"}


class Serveur(AioHTTPTestCase):
    async def get_application(self):
        self.moteur = Moteur("base")
        self.moteur.transcrire = AsyncMock(
            return_value={"ok": True, "text": "Bonjour."}
        )
        return application(self.moteur, asyncio.Semaphore(3))

    async def test_origine(self):
        for entetes in (
            {**ENTETES, "Host": "autre.example.org"},
            {**ENTETES, "Origin": "https://autre.example.org"},
            {**ENTETES, "Origin": "null"},
            {"Host": LOCAL},
        ):
            r = await self.client.get("/api/etat", headers=entetes)
            self.assertEqual(r.status, 403)
        for origine in ("http://" + LOCAL, "chrome-extension://" + "a" * 32):
            r = await self.client.get(
                "/api/etat", headers={**ENTETES, "Origin": origine}
            )
            self.assertEqual(await r.json(), {"ok": True, "redaction": False})
            self.assertEqual(r.headers["Cache-Control"], "no-store")

    async def test_fichiers_publics(self):
        for chemin in (
            "/",
            "/serveur.js",
            "/icones/micro-192.png",
            "/manifest.webmanifest",
        ):
            r = await self.client.get(chemin, headers=ENTETES)
            self.assertEqual(r.status, 200)
            self.assertIn(
                "frame-ancestors 'none'", r.headers["Content-Security-Policy"]
            )
        for chemin in ("/serveur.py", "/.env", "/.git/config", "/manifest.json"):
            r = await self.client.get(chemin, headers=ENTETES)
            self.assertEqual(r.status, 404)

    async def test_sans_ollama(self):
        r = await self.client.post(
            "/api/commentaire", headers=ENTETES, json={"mode": "x", "texte": "Bonjour."}
        )
        self.assertEqual(await r.json(), {"error": "desactive"})

    async def test_audio(self):
        r = await self.client.post(
            "/api/transcrire", headers=ENTETES, data=b"quelconque"
        )
        self.assertEqual(r.status, 415)
        self.moteur.transcrire.assert_not_called()
        r = await self.client.post(
            "/api/transcrire",
            headers={**ENTETES, "Content-Type": "audio/webm"},
            data=b"exemple",
        )
        self.assertEqual((await r.json())["text"], "Bonjour.")
        self.moteur.transcrire.assert_awaited_once_with(b"exemple")

    async def test_direct(self):
        async with self.client.ws_connect("/api/live", headers=ENTETES) as ws:
            await ws.send_json({"action": "start", "mode": "blocks"})
            self.assertEqual((await ws.receive_json())["type"], "ready")
            for seq in range(31):
                bloc = base64.b64encode(bytes(HZ * 2)).decode()
                await ws.send_json({"action": "audio", "seq": seq, "audio": bloc})
                self.assertEqual(await ws.receive_json(), {"type": "ack", "seq": seq})
                if seq == 3:
                    await ws.send_json({"action": "pause"})
                    await ws.send_json({"action": "resume"})
                if seq == 29:
                    self.assertEqual((await ws.receive_json())["partial"], "Bonjour.")
            await ws.send_json({"action": "finish"})
            self.assertEqual((await ws.receive_json())["type"], "final")
        self.assertEqual(len(self.moteur.transcrire.await_args.args[0]), 31 * HZ * 2)

    async def test_direct_incomplet(self):
        async with self.client.ws_connect("/api/live", headers=ENTETES) as ws:
            await ws.send_json({"action": "start", "mode": "progressive"})
            await ws.receive_json()
            await ws.send_json({"action": "audio", "seq": 2, "audio": "AAAA"})
            self.assertEqual((await ws.receive_json())["type"], "error")
        self.moteur.transcrire.assert_not_called()


class AccesMobile(AioHTTPTestCase):
    async def get_application(self):
        return application(
            Moteur("base"), asyncio.Semaphore(3), "https://" + MOBILE, "exemple-test"
        )

    async def test_connexion(self):
        r = await self.client.get("/", headers=DISTANT)
        self.assertIn("Code de connexion", await r.text())
        r = await self.client.get("/api/etat", headers=DISTANT)
        self.assertEqual(r.status, 403)
        r = await self.client.post("/connexion", headers=DISTANT, data={"code": "faux"})
        self.assertEqual(r.status, 403)
        r = await self.client.post(
            "/connexion",
            headers=DISTANT,
            data={"code": "exemple-test"},
            allow_redirects=False,
        )
        self.assertEqual(r.status, 303)
        cookie = r.cookies["__Host-dictee"]
        self.assertTrue(cookie["secure"] and cookie["httponly"])
        self.assertEqual(cookie["samesite"], "Strict")
        h = {**DISTANT, "Cookie": "__Host-dictee=" + cookie.value}
        r = await self.client.get("/api/etat", headers=h)
        self.assertEqual(r.status, 200)
        for origine in (
            "https://inconnu.example.org",
            "chrome-extension://" + "b" * 32,
        ):
            r = await self.client.get("/api/etat", headers={**h, "Origin": origine})
            self.assertEqual(r.status, 403)


class Audio(unittest.TestCase):
    def test_decodage(self):
        flux = io.BytesIO()
        with wave.open(flux, "wb") as w:
            w.setparams((1, 2, HZ, 0, "NONE", ""))
            w.writeframes(bytes(2 * HZ))
        self.assertEqual(len(decoder(flux.getvalue())), 2 * HZ)

    def test_media_invalide(self):
        for donnees in (b"pas un son", b"OggSxxx", b"RIFF1234WAVE"):
            with self.assertRaises(Erreur):
                decoder(donnees)


class Redaction(unittest.IsolatedAsyncioTestCase):
    async def test_modes_et_limites(self):
        moteur = Moteur("base", ollama="modele-local")
        with patch("aiohttp.ClientSession.post") as post:
            reponse = post.return_value.__aenter__.return_value
            reponse.status = 200
            reponse.json = AsyncMock(
                return_value={"response": "Très juste.", "done": True}
            )
            for mode in ("youtube", "linkedin", "x"):
                resultat = await moteur.reformuler(mode, "Je trouve ça très juste.")
                self.assertEqual(resultat["text"], "Très juste.")
                self.assertEqual(
                    post.call_args.args[0], "http://127.0.0.1:11434/api/generate"
                )
                self.assertNotIn("audio", post.call_args.kwargs["json"])
                self.assertFalse(post.call_args.kwargs["allow_redirects"])
            reponse.json.return_value = {"response": "a" * 281, "done": True}
            with self.assertRaisesRegex(Erreur, "taille"):
                await moteur.reformuler("x", "Un avis.")
            with self.assertRaisesRegex(Erreur, "invalide"):
                await moteur.reformuler("autre", "Un avis.")
