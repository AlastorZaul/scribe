# Scribe

Assistant d'écriture de roman qui s'ouvre dans le navigateur, sur ordinateur comme sur téléphone, sans rien installer.

## Utilisation

Ouvrez la page publiée sur GitHub Pages. Le roman est organisé en chapitres et s'enregistre automatiquement dans le navigateur de l'appareil.

- **Exporter** télécharge une sauvegarde complète du roman (fichier `.json`).
- **Importer** recharge une sauvegarde.
- Le menu ⋮ d'un chapitre permet de le déplacer, de le télécharger en texte ou de le supprimer.

Sur téléphone, « Ajouter à l'écran d'accueil » donne une icône qui ouvre Scribe comme une application, même hors ligne.

## Feuille de route

1. Éditeur de roman dans le navigateur ✅
2. Historique et synchronisation entre appareils via ce dépôt GitHub
3. Aides à l'écriture : fiches personnages et lieux, objectifs, aide par IA
4. Essais sur PC et téléphone, finitions

## Développement

Aucun outil de compilation : ce sont des fichiers HTML, CSS et JavaScript servis tels quels. Pour tester en local, `python3 -m http.server` puis ouvrir http://localhost:8000.
