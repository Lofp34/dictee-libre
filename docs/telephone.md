# Dicter depuis le téléphone

Commencez par [vérifier la dictée sur l’ordinateur](../README.md#essayer-sur-lordinateur). Le téléphone enregistre la voix et l’envoie à cet ordinateur. Vous devez donc pouvoir le joindre depuis le téléphone. L’adresse `127.0.0.1` saisie sur le téléphone désignerait le téléphone lui-même.

## Exemple avec un réseau privé Tailscale

Vous pouvez aussi utiliser votre propre infrastructure HTTPS. L’exemple ci-dessous suppose que vous avez installé [Tailscale](https://tailscale.com/download) sur les deux appareils et les avez connectés au même réseau privé. Cette solution nécessite un compte chez ce fournisseur. Limitez les appareils et les personnes autorisés à joindre le service.

1. Arrêtez la première commande de dictée avec `Ctrl+C`. Dans un terminal, vérifiez l’état de [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve) avec `tailscale serve status`. Si le port HTTPS par défaut sert déjà une autre application, utilisez un autre port libre, par exemple `tailscale serve --https=8443 8766`.
2. Sur un ordinateur où ce service est libre, lancez la commande suivante. Gardez ce terminal ouvert.

```sh
tailscale serve 8766
```

3. Tailscale affiche une adresse HTTPS privée. Suivez ses instructions si l’activation de HTTPS est demandée. Dans un deuxième terminal, ouvrez le dossier du projet et remplacez l’adresse d’exemple par **votre adresse exacte**, port compris s’il y en a un.

```sh
uv run --locked serveur.py --mobile https://mon-ordinateur.mon-reseau.ts.net
```

4. Ouvrez cette adresse sur votre téléphone. Saisissez le code privé affiché sur l’ordinateur. Ce code change à chaque démarrage du serveur. Gardez-le pour vous.
5. Autorisez le micro et gardez l’application au premier plan. Dictez puis touchez **Transcrire et copier**. Appuyez longuement à l’endroit où vous souhaitez insérer le texte, puis choisissez **Coller**.

**Sur iPhone**, ouvrez le lien dans Safari. Dans le menu de partage, choisissez **Sur l’écran d’accueil**, puis **Ajouter**. Si Safari propose **Ouvrir comme app web**, activez cette option. Vous devrez parfois saisir le code une seconde fois dans l’application installée.

**Sur Android**, ouvrez le lien dans Chrome, affichez le menu et choisissez **Ajouter à l’écran d’accueil** ou **Installer l’application**.

Pour arrêter l’accès, utilisez `Ctrl+C` dans les deux terminaux. L’ordinateur peut continuer à fonctionner seul avec la commande de base sans `--mobile`.

## Avec un autre relais HTTPS

Utilisez une adresse dédiée à la racine du domaine, un certificat accepté par le téléphone et un relais privé sur le même ordinateur. Transmettez le nom d’hôte d’origine, les cookies, l’en-tête `Origin` et les connexions WebSocket à `127.0.0.1:8766`. Autorisez les envois jusqu’à 16 Mio et un délai d’au moins cinq minutes pour les transcriptions longues. Désactivez la mise en cache des requêtes et des réponses.

Le port **8766** exige le code de connexion. Réservez le port **8765** à l’ordinateur et à l’extension. Ne le partagez jamais par un relais, même sur votre réseau local. Le serveur est conçu pour un usage personnel sur un réseau de confiance. Évitez les tunnels publics et les redirections de ports Internet.

## En cas de difficulté

- **Accès refusé** — comparez l’adresse complète avec celle donnée à `--mobile`, puis rechargez la page pour saisir le nouveau code.
- **Le téléphone ne trouve pas le serveur** — vérifiez que les deux appareils sont connectés au réseau privé, que l’ordinateur est éveillé et que les deux terminaux restent ouverts.
- **La dictée réussit uniquement à l’arrêt** — vérifiez le passage des connexions WebSocket sur `/api/live` et la prise en charge d’AudioWorklet sur votre navigateur.
- **Les commentaires sont grisés** — ajoutez le paramètre `--ollama` à la même commande que `--mobile` après avoir installé le modèle de votre choix.
