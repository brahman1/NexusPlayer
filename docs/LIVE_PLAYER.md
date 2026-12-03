# Écran de lecture Live — 16 octobre 2026

## Expérience livrée

- Vidéo placée directement sous un en-tête compact : retour, nom nettoyé et badge
  Direct. Les intitulés promotionnels du fournisseur (`#### Général HD/4K ####`)
  ne sont plus présentés comme de vrais noms de chaîne. Le nom `tvg-name` est
  utilisé s'il est exploitable, sinon un libellé neutre est affiché.
- Commandes intégrées à l'image : pause/reprise, son, variantes langue/qualité
  et plein écran. Aucun bouton Plein écran isolé sous la vidéo.
- Masquage après 3,5 secondes, réaffichage au toucher ou à la télécommande.
  Commandes conservées avec lecteur d'écran, en pause ou en erreur ; le calque
  tactile ne recouvre pas le bouton de nouvelle tentative en cas d'erreur.
- Plein écran immersif sans panneau d'informations et sans remonter le lecteur.
  Zones de sécurité respectées, barre d'état masquée et retour matériel qui
  quitte d'abord le plein écran. Rotation sérialisée et politique initiale
  restaurée à la sortie, y compris après des entrées/sorties rapides.
- Portrait : vidéo puis informations défilables. Grand écran/paysage : vidéo
  et panneau latéral. Dimensions de vidéo mesurées pour éviter qu'une contrainte
  de hauteur ne réduise sa largeur et laisse une zone vide à droite.
- Informations : logo, nom, langue/pays/qualité disponibles, favoris, variantes,
  émission actuelle avec progression et programme suivant si l'EPG le fournit.
  Aucune émission n'est inventée lorsque la source ne renseigne pas son guide.
- Zapping précédente/suivante, également dans le plein écran assez large.
  Sélection de chaînes proches du même groupe depuis le catalogue chaud, ou
  d'une sélection locale bornée du même dossier à défaut.
- Favoris cohérents avec la fiche groupée : mise à jour transactionnelle des
  variantes, par lots de 500 paramètres et protection contre les doubles taps.
- Tous les textes d'interface existent en français et en anglais.

## Organisation technique

- `PlayerScreen.tsx` orchestre le choix de chaîne, les candidats Xtream, les
  moteurs, les variantes, l'historique, les favoris et l'orientation.
- `LivePlaybackSurface.tsx` conserve expo-video et LibVLC ainsi que leur bascule
  de secours. Pause et son sont appliqués aux API des lecteurs, pas seulement
  aux libellés des boutons. Les options PiP existantes sont conservées.
- `LiveWatchLayout.tsx` gère la composition responsive et les programmes.
- `LivePlayerChrome.tsx` contient uniquement les commandes superposées.
- `livePlayerPresentation.ts` nettoie les titres et sélectionne l'émission
  effectivement en cours, en vérifiant les dates et les bornes de progression.
- Pas de nouveau module natif ni de nouvelle dépendance.

## Validation

- Suite complète : 44 suites / 164 tests réussis ; TypeScript et ESLint réussis.
- Exports JavaScript/assets réussis : iOS mobile `dist-ios-live-player`, Android
  mobile `dist-android-live-player` et Android TV `dist-tv-live-player`. Ces
  exports ne sont pas des IPA/APK signés ni des validations sur matériel Apple.
- Tests ciblés : masquage/réaffichage, lecteur d'écran, maintien de la vidéo en
  plein écran, tailles 320×740 / 800×369 / 1024×768, commandes native/VLC,
  favoris groupés, bascule de moteur et restauration de rotation.
- Lecture vidéo réelle du flux légal de démonstration sur Android TV API 36.
  Entrée en plein écran, disparition des commandes, retour au lecteur vérifiés.
- Contrôles visuels TV et fenêtres étroites portrait/paysage sur cet émulateur.
  Cela ne remplace pas une validation sur iPhone/iPad et TV physiques.

## À vérifier avant distribution

- iPhone/iPad physiques : rotation, encoches, grandes polices, VoiceOver et PiP.
- Android téléphone/tablette et télécommandes Android TV/Apple TV physiques.
- Unifier les pistes audio/sous-titres internes des deux moteurs dans le menu
  de lecture ; la sélection livrée ici concerne les variantes langue/qualité
  annoncées par le catalogue fournisseur, pas des pistes internes inventées.
- Une nouvelle version signée doit être distribuée pour tester depuis un
  ancien IPA/APK. Les sources locales ne modifient pas une installation existante.
- Aucun push Git, build EAS payant ni envoi à un testeur réalisé dans cette étape.
