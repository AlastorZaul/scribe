# Scribe

Assistant d'écriture de roman qui s'ouvre dans le navigateur, sur ordinateur comme sur téléphone, sans rien installer.

## Utilisation

Ouvrez la page publiée sur GitHub Pages. Le roman est organisé en chapitres et s'enregistre automatiquement dans le navigateur de l'appareil.

- **Exporter** télécharge une sauvegarde complète du roman (fichier `.json`).
- **Importer** recharge une sauvegarde.
- Le menu ⋮ d'un chapitre permet de le déplacer, de le télécharger en texte ou de le supprimer.

## Synchronisation et historique

Le bouton **Synchronisation** relie Scribe à un dépôt GitHub **privé** (par exemple `scribe-manuscrit`, distinct de ce dépôt public). Il faut un jeton « fine-grained » limité à ce dépôt, avec la permission *Contents : Read and write*. À faire une fois par appareil.

- Le roman est envoyé 20 secondes après la dernière frappe (au moins toutes les 2 minutes pendant l'écriture), et quand l'appli passe en arrière-plan.
- À l'ouverture, Scribe récupère ce qui a été écrit sur un autre appareil. Si les deux ont changé, la fusion se fait chapitre par chapitre (la modification la plus récente l'emporte) et la version écartée reste dans l'historique.
- **Historique** liste les versions : on peut relire un ancien chapitre, le restaurer, récupérer un chapitre supprimé ou revenir à une version complète.

## Aides à l'écriture

- **Fiches** (onglet à côté des chapitres) : personnages, lieux, objets, intrigues. Elles sont synchronisées avec le roman et servent de mémoire à l'assistant.
- **Objectifs** : mots par jour et longueur visée du roman, avec une barre de progression sous le titre.
- **Assistant** (bouton ✦ en haut) : Claude, l'IA d'Anthropic, propose de reformuler ou corriger un passage, écrire la suite, donner des idées ou un avis de lecteur, vérifier la cohérence avec le reste du roman, et répond aux questions. Rien n'est modifié sans un clic sur « Remplacer » ou « Insérer ».

**Importer des conversations ChatGPT** : demandez l'export de vos données dans ChatGPT (Paramètres > Gestion des données > Exporter les données), puis choisissez l'archive .zip reçue par e-mail avec le bouton Importer. Cochez les conversations utiles : elles sont rangées dans les fiches, et « Extraire des fiches » demande à l'assistant d'en tirer personnages, lieux et intrigue.

Deux façons d'utiliser l'assistant, au choix dans ses réglages :
- **Gratuit, par copier-coller** : Scribe prépare la demande complète (consignes, fiches, chapitre), vous la collez dans l'IA web de votre choix (Claude, ChatGPT, Gemini ou Le Chat de Mistral) avec un compte gratuit, puis vous recollez la réponse dans Scribe.
- **Intégré, avec une clé API Anthropic** (console Claude, paiement à l'usage), saisie une fois par appareil et jamais synchronisée. Modèle au choix : Claude Opus 5.5 (meilleure qualité) ou Claude Haiku 5.5 (économique). Le coût estimé de la session s'affiche sous la conversation. Le SDK officiel `@anthropic-ai/sdk` est inclus dans `vendor/` (licence Apache 2.0) pour ne dépendre d'aucun CDN.

Sur téléphone, « Ajouter à l'écran d'accueil » donne une icône qui ouvre Scribe comme une application, même hors ligne.

## Feuille de route

1. Éditeur de roman dans le navigateur ✅
2. Historique et synchronisation entre appareils via un dépôt GitHub privé ✅
3. Aides à l'écriture : fiches personnages et lieux, objectifs, aide par IA ✅
4. Essais sur PC et téléphone, finitions

## Développement

Aucun outil de compilation : ce sont des fichiers HTML, CSS et JavaScript servis tels quels. Pour tester en local, `python3 -m http.server` puis ouvrir http://localhost:8000.
