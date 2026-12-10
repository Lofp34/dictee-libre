# Dictée Libre

**Dictez une réponse sans quitter la page que vous lisez.** Cliquez sur le micro, parlez, puis choisissez **Transcrire**. Relisez le texte, corrigez-le si besoin et collez-le dans un commentaire, un e-mail ou une note.

Dictée Libre comprend une **extension Chrome**, une **application web installable sur téléphone** et un petit serveur qui exécute [Whisper](https://github.com/openai/whisper) sur votre ordinateur. Le logiciel est gratuit et libre sous [licence MIT](LICENSE). La dictée fonctionne sans compte, sans abonnement et sans clé API.

<p align="center">
  <img src="docs/extension.png" alt="Fenêtre de l’extension Chrome pendant une dictée, avec les boutons Dicter, Pause, Transcrire et Nouveau" width="350" valign="top" />
  &nbsp;&nbsp;
  <img src="docs/mobile.png" alt="Application mobile après relecture et copie du texte" width="239" valign="top" />
</p>

## Essayer sur l’ordinateur

Prévoyez un micro, un navigateur récent et une connexion Internet pour l’installation. Le modèle de départ fonctionne sur le processeur. Vous n’avez pas besoin d’une carte graphique dédiée.

1. Installez [uv](https://docs.astral.sh/uv/getting-started/installation/), puis rouvrez le terminal. Cet outil installe Python et les dépendances du projet.
2. [Téléchargez le projet complet](https://github.com/Lofp34/dictee-libre/archive/refs/heads/main.zip), décompressez-le et ouvrez un terminal dans le dossier qui contient `serveur.py`.
3. Lancez le serveur en laissant cette fenêtre ouverte.

```sh
uv run --locked serveur.py
```

Au premier démarrage, le serveur télécharge le modèle multilingue `base` depuis Hugging Face. Attendez le message **Dictée Libre est prête**, puis ouvrez [l’application locale](http://127.0.0.1:8765). Cliquez sur **Dicter**, autorisez le micro et essayez une phrase. Pour arrêter le serveur, utilisez `Ctrl+C` dans le terminal. Pour le relancer, répétez la même commande.

<details>
<summary>Vous utilisez déjà Git</summary>

```sh
git clone https://github.com/Lofp34/dictee-libre.git
cd dictee-libre
uv run --locked serveur.py
```

</details>

## Ajouter le micro à Chrome

Le serveur doit tourner sur le même ordinateur que Chrome. Le dossier `extension` est déjà dans le projet téléchargé.

1. Ouvrez `chrome://extensions` et activez le **Mode développeur**.
2. Cliquez sur **Charger l’extension non empaquetée** et sélectionnez le dossier `extension` qui contient `manifest.json`. Conservez ce dossier à cet emplacement.
3. Dans le menu des extensions de Chrome, épinglez **Dictée Libre**. Cliquez sur son icône pour ouvrir la petite fenêtre au-dessus de votre page.
4. Cliquez sur **Dicter**, puis sur **Pause** et **Reprendre** si nécessaire. **Transcrire** lance la transcription et tente de copier le texte. Si vous le modifiez, cliquez à nouveau sur **Copier** avant de le coller.

Fermer la fenêtre pendant une prise la met en pause. Rouvrez-la pour continuer. **Nouveau** efface la dictée en cours. L’extension ne lit pas la page, n’y insère aucun texte et ne publie rien.

[Guide officiel de chargement dans Chrome](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked) · [Télécharger seulement l’extension](https://github.com/Lofp34/dictee-libre/releases/latest/download/dictee-libre-chrome.zip)

## Utiliser le téléphone

L’ordinateur fait la transcription. Il doit rester allumé et joignable. Le téléphone ouvre l’application web en HTTPS sur votre réseau privé, puis vous pouvez l’ajouter à l’écran d’accueil. **Le téléphone ne fait pas tourner Whisper tout seul.**

[Suivre les étapes pour iPhone et Android](docs/telephone.md) · [Comprendre où passent les données](docs/confidentialite.md)

## Choisir sa façon de dicter

| Mode | Ce que vous obtenez |
| --- | --- |
| À l’arrêt | Le son est envoyé au serveur quand vous demandez la transcription. C’est le réglage de départ. |
| Aperçu toutes les 30 s | Un aperçu de la dernière fenêtre de 30 secondes pendant une prise longue. |
| Aperçu progressif | Une nouvelle estimation environ toutes les 5 secondes, selon la vitesse de l’ordinateur. |

Les aperçus sont provisoires. **Transcrire** reprend la totalité de la prise, jusqu’à 10 minutes. Vous pouvez ensuite dicter la suite. Relisez toujours les noms propres, les chiffres et les dates.

Pour améliorer la reconnaissance, essayez un modèle plus grand ou indiquez des mots fréquents. Les modèles plus grands demandent davantage de mémoire et de temps de calcul.

```sh
uv run --locked serveur.py --modele small --lexique "Anthropic, OpenAI, GitHub"
```

## Reformuler un commentaire en français

Cette fonction est facultative. Pour l’activer, installez [Ollama](https://ollama.com/download) sur le même ordinateur, lancez-le et téléchargez un modèle local compatible avec votre matériel. Exemple avec un modèle multilingue de la famille Qwen.

```sh
ollama pull qwen2.5:3b
uv run --locked serveur.py --ollama qwen2.5:3b
```

Après la transcription, choisissez **YouTube**, **LinkedIn** ou **X**. Seul le texte est transmis au service Ollama de l’ordinateur. Revenez à **Dictée fidèle** pour retrouver la version de départ. Si la reformulation échoue, elle reste accessible. Vérifiez le résultat avant de le publier vous-même.

## Si quelque chose ne fonctionne pas

- **Le micro ne s’ouvre pas.** Autorisez-le dans le navigateur et dans les réglages de l’ordinateur ou du téléphone. Sur téléphone, vérifiez l’adresse HTTPS.
- **Le serveur est introuvable.** Essayez d’abord [la page locale](http://127.0.0.1:8765) depuis l’ordinateur. Le premier téléchargement peut prendre quelques minutes.
- **Le navigateur refuse la copie.** Utilisez le bouton **Copier** ou sélectionnez le texte et copiez-le manuellement.
- **Un aperçu s’interrompt.** Gardez la fenêtre ouverte et choisissez **Réessayer**. L’application peut renvoyer la prise complète.
- **La liste des réseaux reste grisée.** Faites une première transcription et vérifiez que le serveur a bien été lancé avec `--ollama`. Rouvrez l’extension ou rechargez l’application.

## Participer

Le code de l’extension se trouve dans `extension/`. Le serveur fournit à la web app de `web/` les mêmes modules de capture, de connexion et de gestion des variantes. `serveur.py` gère les accès et les requêtes. `moteur.py` décode l’audio et exécute [faster-whisper](https://github.com/SYSTRAN/faster-whisper). Les dépendances et les modèles conservent leurs licences respectives.

Exécutez les tests sans micro ni téléchargement de modèle avec la commande suivante.

```sh
uv run --locked python -m unittest discover -s tests -v
```

Pour une suggestion ou un problème, [ouvrez une discussion dans les tickets du projet](https://github.com/Lofp34/dictee-libre/issues). Indiquez le navigateur, le système et le mode de dictée. Gardez vos enregistrements, transcriptions, codes et adresses privées hors des tickets publics.
