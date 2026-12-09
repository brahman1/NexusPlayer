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

**Décision — cœur Rust :** prise le 8 décembre 2026, voir « Plan révisé ». Le critère (classement de plus de 3 min) est dépassé dès l'émulateur.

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

### Plan révisé : le cœur Rust d'abord (8 décembre 2026)

**Décision prise le 8 décembre 2026 :** le cœur Rust est lancé tout de suite, sans attendre la fin de P1 et P2. Tout le travail lourd sortira du JavaScript. On n'optimise donc plus ce travail en TypeScript : seules les corrections de bugs y restent.

**Ce qui ne change pas de langage :** l'interface, le lecteur et les écrans restent en React Native et TypeScript. Le travail fait dessus n'est pas perdu.

**Ce qui passe en Rust :** la lecture des listes Xtream et M3U et du guide XMLTV, l'enregistrement, l'actualisation, le classement, l'index de recherche et le catalogue Live.

**Pourquoi maintenant :**
- **Critère atteint :** il était fixé à « classement de plus de 3 min sur un Fire TV Stick Lite ». On mesure déjà 3 à 4,5 min sur un émulateur plus rapide qu'une TV.
- **Code interprété :** sur boîtier, Hermes n'a pas de JIT. En mode interprété, nos boucles de texte sont 4 à 10 fois plus lentes qu'avec JIT.
- **Mémoire :** le tas JavaScript monte à 384 Mo pendant un import et Hermes le rend mal au système.
- **Code partagé :** le même code Rust tourne en WebAssembly dans l'app Samsung et LG.

**Principe d'architecture :** la base appartient au cœur Rust.
- **Le risque :** deux copies de SQLite dans un même processus (expo-sqlite et celle du cœur) peuvent corrompre la base, car leurs verrous de fichier s'ignorent.
- **La solution :** le cœur ouvre la base, et l'app lui passe toutes ses requêtes par un adaptateur qui garde l'interface actuelle (`getAllAsync`, `runAsync`, transactions). Les 25 fichiers qui lisent la base ne changent pas tout de suite.

**Outils :** `uniffi-bindgen-react-native` (Mozilla). Il génère, à partir d'une seule crate, un module natif React Native (Turbo Module, JSI) et une version WebAssembly.

**Points vérifiés le 8 décembre 2026 :**
- **tvOS :** cible `aarch64-apple-tvos` en tier 2, avec la bibliothèque standard fournie par rustup.
- **Vega OS (nouveaux Fire TV) :** il accepte des Turbo Modules en C++. Le cœur Rust y passerait par une interface C, à essayer.

| Étape | Contenu | Fin d'étape (émulateur TV, vraie source) | Taille |
|---|---|---|---|
| ~~R0 — Fondations~~ ✅ 8 déc. 2026 | Outils Rust sur le PC (rustup, chaîne GNU, cibles Android, cargo-ndk, WinLibs). Crate `core/` (`nexus-core`) et module React Native `modules/nexus-core` généré par ubrn ; l'autolinking d'Expo suffit, sans plugin. Premier appel Rust depuis l'app. Compilation WebAssembly d'essai. Tests Rust dans `npm run validate` et la CI. Voir `docs/RUST_CORE.md`. | fait : `perf:app:core 2ms` sur l'émulateur TV (chargement du module et premier appel) | Moyen |
| ~~R1 — La base au cœur~~ ✅ 8 déc. 2026 | Adaptateur SQLite fourni par le cœur sur Android (`sqliteDriver.android.ts`, un fil par connexion). expo-sqlite retiré du build Android, gardé pour iOS et le web. Même fichier, même schéma, migrations conservées. Fuite du C++ d'ubrn corrigée par `scripts/patch-ubrn.cjs`. Reste : une connexion dédiée aux lectures. Voir `docs/PERF_BASELINE.md`. | fait : tests verts ; import plus rapide (recherche prête 7 min 03 au lieu de 8 min 46, tas JS 304 Mo au lieu de 384) ; démarrage plus rapide sauf l'accueil prêt (+80 ms) | Moyen |
| R2 — Import et actualisation (fait) | Téléchargement et lecture en flux des listes Xtream et M3U dans le cœur, écritures en lot, bascule d'un coup, actualisation par différence. Fait le 8 déc. 2026 : les listes Xtream du premier import sont lues et écrites par le cœur sur Android (`core/src/xtream.rs`), à l'identique du chemin JavaScript ; catalogue enregistré en 70 s au lieu de 2 min 08. Actualisation Xtream par différence dans le cœur (`core/src/refresh.rs`) : 48 s au lieu de 2 min 15 sur émulateur, tas JS 124 Mo au lieu de 752. Listes M3U lues et écrites par le cœur (`core/src/m3u.rs`, `m3u_store.rs`), import et actualisation : 44 900 chaînes enregistrées en 9 s au lieu de 36 s, tas JS 20 Mo au lieu de 96 ; actualisation en 34 à 47 s au lieu de 71 à 74 s. Premier import Xtream : catalogue enregistré en 72,8 s réseau compris, 38 s au plus hors réseau, tas JS à 144 Mo jusque-là (`docs/PERF_BASELINE.md`, « R2 : critère du premier import Xtream »). Le classement qui suit l'import (93 s pour 44 900 chaînes) relève de R3. | catalogue enregistré en 60 s ou moins, hors réseau ; tas JavaScript sous 150 Mo pendant l'import | Gros |
| R3 — Classement (fait, critère non tenu sur émulateur) | Normalisation, règles, annuaire des chaînes, identification, doublons et écritures, sur plusieurs cœurs. D'abord exécuté en parallèle de la version TypeScript, jusqu'à un résultat identique (`verify:aggregation`, vraie source). Une écriture d'import ne relance plus tout le classement. Fait le 8 déc. 2026 : normalisation et classement des sources par le cœur sur Android (`core/src/normalize.rs`), identiques au TypeScript sur les 326 071 contenus de la vraie source ; 27,5 s au lieu de 74,4 s sur émulateur, mais le classement complet ne passe que de 283 à 272 s, car les écritures fixent la durée. Boucle d'écriture du classement dans le cœur (`core/src/aggregate.rs`), identique au TypeScript ligne par ligne sur la vraie source : classement complet en 210,9 s au lieu de 271,8 s, tas JS 148 Mo au lieu de 232 ; puis 187,8 s en construisant à la fin du premier classement les index que seuls les écrans lisent. Catalogue allégé (migration V37 : colonnes et empreinte au lieu du JSON de chaque source, genres sans rowid) : base de 1 249 Mo au lieu de 1 807 après le premier classement, 1 603 pages par transaction au lieu de 2 270, mais classement à 183 s seulement sur émulateur. Plusieurs pages par transaction (jusqu'à 1,5 s, sauf si une autre écriture attend) : 29 % de pages écrites en moins, classement en 160 s ; le guide importé en même temps prend 35 s de plus, l'import entier finit 36 s plus tôt. Le classement est limité par le volume écrit sur le disque (environ 3 Go). Reste : lecture des pages (37 s), validation des transactions (34 s), préparation des entrées (14 s). | classement en 60 s ou moins | Gros |
| R4 — Recherche, guide, Live (fait) | Index de recherche (FTS5 si plus rapide), lecture du guide XMLTV, catalogue Live dans un format compact. Fait le 9 déc. 2026 : catalogue Live enregistré dans un format compact (`liveCatalogCodec.ts`), dérivations à part, lecture et décodage qui se chevauchent : démarrage du Live en 0,67 à 0,73 s au lieu de 1,5 s sur émulateur (critère tenu). Index de recherche préparé par le cœur (`core/src/search.rs`, mots identiques vérifiés par `npm run verify:search-index`) : 36 s au lieu de 50 s, recherche prête à 259 s au lieu de 266 s. Guide XMLTV lu, décompressé et écrit par le cœur (`core/src/guide.rs`, programmes identiques vérifiés par `npm run verify:guide`) : 36,5 s au lieu de 128,6 s ; recherche prête à 224 et 254 s (moyenne 239 s, critère tenu en moyenne sur émulateur). | recherche prête en 4 min ou moins après « Continuer » ; démarrage du Live en moins de 1 s | Moyen |
| R5 — Nettoyage (en partie) | Suppression du code TypeScript remplacé ; les tests suivent. Fait le 9 déc. 2026 : client TMDB jamais activé retiré (aucune base externe), deux composants, un service et neuf exports que rien n'utilisait supprimés, `verify-aggregation.cjs` réparé. Le TypeScript que le cœur remplace sur Android (lecture Xtream, M3U et XMLTV, classement, index de recherche) reste celui d'iOS, du web et des tests : il ne partira qu'avec le cœur sur Apple (A) et en WebAssembly (S). | une seule implémentation | Petit |

**Ensuite, dans l'ordre :**

| Étape | Contenu | Taille |
|---|---|---|
| S — Samsung et LG | App web TV (télécommande, AVPlay chez Samsung, vidéo HTML5 chez LG) avec le cœur en WebAssembly et SQLite en WebAssembly. Testée sur la vraie TV Samsung ; LG sur émulateur. À vérifier tôt : la mémoire des TV d'entrée de gamme et le stockage durable (IndexedDB ou OPFS). | Gros |
| L — Lecteur | Passer l'introduction, épisode suivant automatique, style des sous-titres, qualité et format d'image, préconnexion des chaînes voisines. | Moyen |
| P — Confort | Profils, contrôle parental par code (vérifier l'existant), import et export des réglages (fichier ou QR code), diagnostic de source sans données sensibles. | Moyen |
| T — Téléphones Android | Import qui continue en arrière-plan (WorkManager), guide en Wi-Fi par défaut, tests sur émulateur téléphone. | Moyen |
| A — Apple | Builds iPhone, iPad et Apple TV avec le cœur, AirPlay. Le 9 déc. 2026, le cœur est branché dans le code sur iPhone et Apple TV (base, import Xtream et M3U, guide, classement, index de recherche), compilé par EAS faute de Mac ; premier build EAS à lancer avec ton accord (`docs/RUST_CORE.md`, « iPhone et Apple TV »). Import en arrière-plan d'iOS 26 à faire ensuite. | Moyen |
| F — Finition | Feuille de route à jour, captures, fiches des stores, test fermé Google Play. | Moyen |

**Remplacé par ce plan :** op-sqlite (P1) est remplacé par R1. Le catalogue allégé et le classement des seuls changements (P1, P2) sont intégrés à R2–R4. P4 devient R0–R5. L'ancien ordre A–I s'arrête là : A, B et la partie Chromecast de G sont faits.

**À ton accord le moment venu :**
- ~~**R0 :** outils Rust~~ : installés le 8 décembre 2026. La chaîne GNU de Rust demande un vrai MinGW-w64 : WinLibs GCC (variante msvcrt) a été ajouté, plutôt que les outils de Visual Studio.
- **A :** un Mac et un compte Apple.

### Stores

- **Règle commune :** « apportez votre propre liste », sans contenu fourni ni logo de vraie chaîne sur les captures.
- **Google Play :** test fermé de 12 testeurs pendant 14 jours pour un nouveau compte personnel, et revue TV séparée.
- **Autres stores :** Amazon Appstore pour Fire TV. Revues strictes chez Apple, Samsung et LG.

### À couper ou reporter

- **Portails Stalker (J10) :** coupés.
- **Profils et recommandations avancées :** après P2.
- **Synchronisation entre appareils :** sans serveur, par export chiffré ou QR code sur le réseau local.

### Décisions en attente

1. ~~Cœur Rust~~ : lancé le 8 décembre 2026 (plan révisé ci-dessus).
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
