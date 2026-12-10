# Données et limites

## Trajet d’une dictée

| Élément | Destination et durée |
| --- | --- |
| Son dans Chrome | L’extension parle à `127.0.0.1:8765` sur votre ordinateur. Elle conserve la prise en mémoire pour permettre une nouvelle tentative jusqu’à la réussite, à l’abandon ou à la fermeture de la session. |
| Son sur le téléphone | La web app joint votre serveur par HTTPS. Le relais que vous choisissez termine le chiffrement, il doit être de confiance. |
| Reconnaissance | Le serveur décode le son en mémoire et exécute Whisper sur le processeur. Il ne crée ni fichier audio ni historique de transcription. |
| Aperçus | Quand vous activez un aperçu, les fragments partent pendant que vous parlez. Annuler arrête les envois suivants. Une opération de calcul déjà commencée peut se terminer. |
| Texte | Le dernier brouillon et ses variantes restent dans la session du navigateur. Sur l’application web, **Effacer** permet encore de rétablir le texte dans la page ouverte. Pour supprimer cette copie temporaire, effacez puis fermez la page. Dans Chrome, utilisez **Nouveau**. |
| Presse-papiers | Une copie réussie remplace son contenu. Les réglages du système peuvent le conserver ou le synchroniser avec d’autres appareils. |
| Commentaires | La reformulation est désactivée par défaut. Si vous l’activez, choisir un réseau transmet le texte à Ollama sur `127.0.0.1:11434`. Configurez un modèle local et vérifiez les réglages de ce service tiers. |

L’installation et les téléchargements de modèles nécessitent une connexion Internet. Une fois les dépendances et le modèle en cache, la dictée sur l’ordinateur peut fonctionner hors ligne. Le projet n’intègre ni outil de mesure d’audience, ni publicité, ni connexion à vos réseaux sociaux.

## Permissions Chrome

- **Microphone** pour capturer la voix après une action de votre part.
- **Document hors écran** pour mettre la prise en pause à la fermeture du panneau et terminer une transcription demandée.
- **Stockage de session** pour retrouver le brouillon en rouvrant le panneau.
- **Écriture dans le presse-papiers** pour copier le résultat.
- **Accès à 127.0.0.1** pour joindre le serveur local. La politique de sécurité limite les connexions au port 8765. L’extension ne demande aucun accès aux onglets ni au contenu des sites visités.

## Avant de partager un accès

Les deux ports écoutent uniquement sur la boucle locale. Le port 8765 fait confiance aux processus et extensions installés sur votre ordinateur. Utilisez un ordinateur personnel de confiance. Les contrôles d’origine et d’hôte réduisent le risque d’appel par une page web tierce. Ils n’authentifient pas les autres programmes locaux.

Le port 8766 est facultatif. Il accepte l’origine HTTPS configurée et demande un code aléatoire. Le cookie de session est sécurisé, inaccessible aux scripts et renouvelé au redémarrage du serveur. Redémarrez-le pour révoquer tous les accès. Utilisez un réseau privé et un relais HTTPS correctement configuré.

Le logiciel est gratuit. Le matériel, l’électricité, un serveur loué, un nom de domaine ou un fournisseur de réseau peuvent entraîner des frais. Le projet n’inclut aucun service hébergé.
