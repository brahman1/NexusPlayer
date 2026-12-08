# Feuille de route NexusPlayer

Ce document est la référence durable du projet. NexusPlayer cible les téléphones,
les tablettes, Android TV et Apple TV à partir d'un socle TypeScript partagé, puis
les TV Samsung et LG (voir « Passer un cap sur tous les appareils »).

## Principes produit

- Aucun contenu IPTV n'est fourni avec l'application.
- L'utilisateur importe uniquement des sources qu'il est autorisé à utiliser.
- L'expérience mobile est tactile ; l'expérience TV est entièrement utilisable à
  la télécommande avec un focus visible.
- Les secrets ne sont jamais consignés dans les logs.
- Le catalogue existant reste disponible si une synchronisation échoue.

## Architecture retenue

- Expo SDK 57 et Development Builds
- React Native TV 0.86 pour les quatre familles d'appareils
- Expo Router, basé sur React Navigation 7
- Expo Video
- SQLite pour les catalogues et l'EPG
- MMKV pour les préférences rapides
- SecureStore pour les identifiants
- Zustand pour l'état applicatif

Sur Apple TV, la base SQLite est traitée comme un cache reconstructible, car tvOS
peut purger son répertoire. Les préférences et identifiants indispensables restent
donc séparés dans MMKV et SecureStore.

## Jalons

### J0 — Socle multi-plateforme

- [x] Projet Expo et TypeScript strict
- [x] Alias React Native TV et plugin de génération TV
- [x] Navigation mobile et pile commune
- [x] Thème sombre et composants compatibles avec le focus TV
- [x] Écran d'accueil vierge et choix d'une source
- [x] Tests et builds Android mobile/TV
- [ ] Diagnostic Expo sans dépendance React héritée du dossier parent
- [x] Validation visuelle sur émulateur Android TV

### J1 — Domaine et persistance

- [x] Modèles Playlist, Channel, Category et SourceCredentials
- [x] Schéma SQLite et première migration
- [x] Préférences MMKV
- [x] Coffre SecureStore
- [x] Contrat de repository et implémentation SQLite des playlists
- [x] Initialisation contrôlée de la base au démarrage

### J2 — Import M3U

- [x] URL distante avec timeout, annulation et progression par étape
- [x] Fichier local via Document Picker
- [x] Parser Extended M3U parcourant le texte ligne par ligne
- [x] Déduplication et rapport d'import
- [x] Test automatisé sur 10 000 entrées
- [ ] Téléchargement réseau réellement progressif pour les très gros fichiers

### J3 — Xtream Codes

- [x] Validation de connexion
- [x] Stockage sécurisé des identifiants
- [x] Catégories Live, VOD et séries
- [ ] Synchronisation et gestion des erreurs

### J4 — Catalogue Live TV

- [x] Liste des chaînes d'une playlist et recherche locale
- [x] Catégories, favoris et récents
- [x] Listes tactiles et TV virtualisées
- [x] Logos avec fallback
- [x] Restauration du dernier focus
- [x] Pagination incrémentale du catalogue
- [x] Parser validé sur une playlist synthétique de 50 000 chaînes
- [ ] Restauration précise du défilement sur un grand catalogue

### J5 — Lecteur

- [x] Première lecture Live/HLS avec Expo Video et contrôles natifs
- [ ] Validation des formats HLS adaptatif et MP4 sur appareils
- [ ] Plein écran, orientation, PiP et format d'image
- [x] États de chargement, diagnostic d'erreur et relance
- [ ] Reprise automatique après une interruption réseau
- [ ] Pistes audio et sous-titres disponibles
- [x] Changement précédent/suivant au D-pad
- [ ] Préchargement pour accélérer le zapping

### J6 — EPG

- [x] XMLTV et XMLTV gzip
- [x] Fuseaux horaires, cache et expiration
- [x] Association tvg-id avec correspondance de secours
- [x] Maintenant/suivant dans le lecteur
- [ ] Guide détaillé

### J7 — Multi-playlist

- [x] Ajouter, renommer, actualiser et supprimer
- [x] Détection des imports identiques et rapport différentiel
- [x] Synchronisation conditionnelle avec ETag/Last-Modified
- [x] Conservation de la dernière version valide

### J8 — VOD et séries

- [ ] Fiches, saisons et épisodes
- [ ] Favoris, historique et reprise de lecture
- [ ] Continuer à regarder

### J9 — Finalisation TV

- [ ] Navigation directionnelle complète
- [ ] Retour, menu, appui long et restauration du focus
- [ ] Validation Android TV physique
- [ ] Validation Apple TV sur macOS/Xcode ou appareil

### J10 — Stalker optionnel

- [ ] Spécification du portail autorisé
- [ ] Authentification et cycle de session
- [ ] Aucun contournement ni falsification d'appareil

### J11 — Livraison

- [ ] Tests unitaires, intégration et scénarios de panne
- [ ] Mesures de performance et accessibilité
- [ ] Builds Android, Android TV, iOS et tvOS
- [ ] Documentation et préparation des stores

## Critères du MVP

Le MVP est atteint quand un utilisateur peut importer une source M3U ou Xtream,
parcourir et rechercher ses chaînes, gérer ses favoris, lire un flux HLS, consulter
le programme actuel et utiliser l'ensemble au toucher comme à la télécommande.

## Objectif concurrentiel — Passer un cap sur tous les appareils

Plan adopté le 7 décembre 2026, après un test sur une vraie source Xtream
(44 897 chaînes, environ 207 000 titres) sur émulateur Android TV.

### Constat

| Mesure | Valeur | Cible |
|---|---|---|
| Premier import, avant de pouvoir regarder | 18 min 30 | 90 s pour le Live, 5 min pour tout |
| Actualisation complète | 8 min, dont environ 6 min d'enregistrement | 60 s d'enregistrement |
| Classement complet (207 226 titres) | 755 s | 60 s si cœur natif |
| Base de données avec le WAL | environ 2,3 Go | 600 Mo |
| Recherche juste après le démarrage | jusqu'à 30 s | 500 ms, même pendant un import |
| Accueil utilisable à froid | 1,4 s | 1,5 s sur Fire TV 4K Max, 3 s sur Fire TV Stick Lite |

**Cause commune :** le travail lourd passe par du JavaScript et expo-sqlite :
- écritures ligne par ligne dans `XtreamSyncRepository` ;
- 3 appels natifs par chaîne dans l'import M3U ;
- le JSON brut du fournisseur gardé pour chaque titre.

**Règle constante :** aucune base de métadonnées externe. Tout est classé sur l'appareil.

### Familles d'appareils

| Niveau | Appareils | Technologie |
|---|---|---|
| 1 | Android TV, Google TV, Fire TV, boîtiers Android ; téléphones et tablettes Android | React Native (en place) |
| 2 | iPhone, iPad, Apple TV ; Vision Pro en compatibilité iPad | React Native (en place) |
| 3 | TV Samsung (Tizen) et LG (webOS) | Application web TypeScript, cœur partagé |
| 4 | Windows et Mac | Tauri, en option |
| À surveiller | Fire TV sous Vega OS | À évaluer en P0 |

**Écartés :**
- **Web public :** CORS et flux en http, il faudrait un relais, donc un portail.
- **Roku :** réécriture totale.
- **Xbox, Vizio, voitures :** audience faible ou store fermé.
- **Hisense VIDAA :** seulement s'il y a de la demande.

### Phases

**P0 — Mesurer sur de vrais appareils**
- Banc d'essai sur une vraie source (`scripts/bench-import.cjs`, identifiants en variables d'environnement, jamais écrits).
- Jalons de l'actualisation.
- Appareils de référence : Fire TV Stick Lite et 4K Max, Chromecast avec Google TV, boîtier Amlogic 2 Go, téléphone Android d'entrée de gamme.
- Contrôles CI : nombre d'appels SQLite, équivalence du classement, taille de la base.

**P1 — Stockage rapide**
- op-sqlite à la place d'expo-sqlite, derrière la même interface (`src/storage/database.ts`, `databaseWrites.ts`, `preparedStatements.ts`).
- Un seul adaptateur de test `node:sqlite`.
- Écritures en lot dans `XtreamSyncRepository`, `M3uImportRepository`, `EpgRepository.replaceEpg` et la synchronisation des épisodes.
- Bascule d'un coup vers la nouvelle version, pour garder la dernière version valide.
- Le Live d'abord, les films et séries ensuite.
- Catalogue allégé et recherche en FTS5.

**P2 — Démarrage, fluidité et zapping**
- Priorité à l'écran (`foregroundWork`).
- Classement des seuls changements, en pause pendant la lecture.
- Catalogue des chaînes reconstruit par différence.
- Préconnexion des chaînes voisines.

**Décision — cœur Rust :** on le lance si, sur Fire TV Stick Lite, le premier import dépasse 10 min ou le classement 3 min.

**P3 — Téléphones Android et diffusion**
- Import en arrière-plan (WorkManager et service au premier plan).
- Chromecast : fait sur téléphone et tablette (bouton Cast dans les lecteurs, récepteur par défaut de Google, direct en HLS, reprise de la position dans les deux sens). Reste à essayer sur un vrai Chromecast ; certains fournisseurs bloquent la lecture hors de l'app (CORS), et les MKV dépendent du modèle.
- Guide en Wi-Fi uniquement par défaut, sur 48 h.
- Ergonomie au doigt et tailles d'écran communes : fait (module `src/theme/screen.ts`, boutons d'au moins 48 dp, double-tap pour avancer ou reculer de 10 s dans le lecteur VLC, glisser pour changer de chaîne en plein écran). Le lecteur natif garde ses commandes système. Le volume et la luminosité au geste ne sont pas faits (module natif nécessaire).
- Tests sur émulateur téléphone.

**P4 — Cœur Rust `nexus-core`, si décidé**
- Lecture en continu des listes, écritures, classement.
- uniffi pour React Native, WebAssembly pour P6.

**P5 — Apple**
- AirPlay.
- Import repris au retour dans l'app.
- Point de départ : `docs/IOS_BETA.md`.

**P6 — Samsung et LG**
- Cœur TypeScript isolé de MMKV, SecureStore, fichiers et `Platform`.
- SQLite en WebAssembly ; AVPlay chez Samsung, vidéo HTML5 chez LG.
- Langues sorties du code (arabe, turc, espagnol…).

**P7 — Ordinateur, en option :** Tauri.

### Ordre de réalisation (8 décembre 2026)

**Appareils de test :** 2 iPhone, une TV Samsung et les émulateurs. Aucun appareil n'est acheté : les
boîtiers de référence de P0 sont remplacés par un émulateur TV bridé (1 Go de mémoire, 2 cœurs), et
la TV Samsung passe avant l'iPhone, car son mode développeur est gratuit.

À la fin, il ne reste que l'abonnement et la licence (`docs/ACCOUNT_SUBSCRIPTION_ARCHITECTURE.md`).

| Étape | Contenu | Taille |
|---|---|---|
| A | Favoris visibles ; indicateur du chargement en fond et Live direct ; pays préférés ; recherche de programmes sans accents ; guide vérifié pendant un import | Petit |
| B | Mesures répétées (médiane de 3), émulateur bridé, contrôles avant commit, jalons de l'actualisation | Petit |
| C | P1 : op-sqlite, écritures en lot, bascule d'un coup, catalogue allégé (préféré à la lecture du classement), FTS5 | Gros |
| D | P2, puis décision sur le cœur Rust | Moyen |
| E | P6 : cœur isolé, application web pour TV Samsung, testée sur la vraie TV ; LG sur émulateur | Gros |
| F | P5 : AirPlay, test sur les iPhone (compte Apple ou Mac emprunté) | Moyen |
| G | P3 : téléphones Android et Chromecast, sur émulateur | Moyen |
| H | Replay des chaînes (fait le 8 décembre pour Xtream : « Revoir ce programme » dans le guide), contrôle parental par code, sous-titres, profils, transfert par QR code, diagnostic, langues dont l'arabe de droite à gauche | Gros |
| I | Finition, captures, fiches et test fermé Google Play | Moyen |

### Stores

- **Règle commune :** « apportez votre propre liste », sans contenu fourni ni logo de vraie chaîne sur les captures.
- **Google Play :** test fermé de 12 testeurs pendant 14 jours pour un nouveau compte personnel, et revue TV séparée.
- **Autres stores :** Amazon Appstore pour Fire TV. Revues strictes chez Apple, Samsung et LG.

### À couper ou reporter

- **Portails Stalker (J10) :** coupés.
- **Profils et recommandations avancées :** après P2.
- **Synchronisation entre appareils :** sans serveur, par export chiffré ou QR code sur le réseau local.

### Décisions en attente

1. Cœur Rust, après P1 et P2.
2. iPhone : compte Apple Developer (99 $ par an, installation par TestFlight) ou Mac emprunté (réinstallation tous les 7 jours).
3. Comptes des stores : Google Play (25 $, à ouvrir tôt pour le test de 14 jours) ; Samsung, LG et Amazon gratuits, à vérifier.
4. Synchronisation sans serveur.

Plus d'achat d'appareil : décidé le 7 décembre 2026.

### Fonctions concurrentielles à ajouter

- [ ] Contrôle parental par PIN et masquage des catégories
- [ ] Interface multilingue (P6)
- [ ] Profils utilisateur (après P2)
- [ ] Personnalisation des sous-titres
- [ ] Lecture automatique de l'épisode suivant
- [ ] Passer l'introduction
- [ ] Sélection de qualité et format d'image
- [ ] Import et export des réglages
- [ ] Diagnostic de source avec données sensibles masquées
- [ ] Synchronisation multi-appareil sans serveur
- [x] Diffusion Chromecast (P3), à essayer sur un vrai Chromecast
- [ ] AirPlay (P5)

### Différenciation NexusPlayer

- Fonctionnement local sans portail ni compte obligatoire.
- Catalogue rangé sur l'appareil : doublons regroupés, versions par langue, guide propre.
- Identifiants protégés dans SecureStore et URLs sensibles masquées.
- Conservation de la dernière version valide après un échec de synchronisation.
- Synchronisation non bloquante avec rapport des ajouts, modifications et suppressions.
- Recherche globale Live, VOD et séries ; reprise de lecture.

### Objectifs de qualité

- Live regardable en 90 s ou moins après l'ajout d'une source.
- Recherche en 500 ms ou moins, même pendant un import.
- Défilement fluide jusqu'à 50 000 éléments.
- Démarrage à chaud en moins de deux secondes sur les appareils cibles.
- Zapping en 1 s ou moins en médiane, jamais plus de 5 s si la source le permet.
- Plus de 99,5 % des sessions sans crash.
