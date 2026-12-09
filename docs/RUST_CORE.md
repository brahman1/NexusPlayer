# Cœur Rust (`core/`)

Le cœur Rust est partagé par toutes les plateformes :

- Android, iOS et Apple TV l'appellent par un module React Native (`modules/nexus-core`) généré par uniffi-bindgen-react-native (ubrn).
- Samsung et LG l'exécuteront en WebAssembly.

Le plan est décrit dans `docs/ROADMAP.md` (étapes R0 à R5).

## Organisation

| Chemin | Rôle |
|---|---|
| `core/` | Le crate `nexus-core`. Il exporte ses fonctions avec `#[uniffi::export]`. |
| `modules/nexus-core/ubrn.config.yaml` | Où trouver le crate, les cibles Android, où écrire le code généré. |
| `modules/nexus-core/src/generated`, `cpp/`, `android/` | Code généré par ubrn, suivi par git pour que le typecheck marche sans Rust. |
| `modules/nexus-core/android/src/main/jniLibs/` | Bibliothèques compilées, non suivies : à produire avant chaque build Android. |
| `modules/nexus-core/NexusCore.podspec`, `ios/` | Le module iOS et Apple TV (Turbo Module en Objective-C++), généré par ubrn (`npm run core:ios-files`) et suivi par git. Le podspec déclare iOS et tvOS grâce à `scripts/patch-ubrn.cjs`. |
| `modules/nexus-core/NexusCoreFramework.xcframework` | La bibliothèque Rust pour iPhone ou Apple TV, non suivie : produite sur un Mac par `scripts/build-core-apple.sh`, sur EAS par `scripts/eas-build-pre-install.sh`. |
| `core/src/database.rs` | SQLite du cœur (rusqlite, SQLite intégré) : une connexion = un fil d'exécution ; lignes rendues en un texte JSON par appel. |
| `core/src/xtream.rs` | Une section Xtream (Live, films, séries) lue au fil du téléchargement (`XtreamSectionReader`) et écrite par `Database.storeXtreamSection`, dans la transaction de l'app. |
| `core/src/refresh.rs` | L'actualisation Xtream (`Database.refreshXtreamCatalog`) : les trois listes lues sont comparées aux lignes en base, réduites à des empreintes, et seules les lignes nouvelles ou changées sont écrites ; celles qui ont disparu sont supprimées. Même rapport que `syncXtreamCatalog`. Les épisodes restent en TypeScript, dans la même transaction (`syncXtreamCatalogFromCore`). |
| `core/src/m3u.rs` | Une playlist M3U lue au fil du téléchargement (`M3uReader`) : encodage (BOM, `charset`, UTF-8, UTF-16, Windows-1252), lignes `#EXTINF`, adresses acceptées, doublons et empreinte, portés de `src/services/m3uParser.ts` (`parseM3u`) et `src/aggregation/encoding.ts`. Les lignes à écrire attendent dans le cœur ; le JavaScript ne reçoit que les comptes. |
| `core/src/m3u_store.rs` | L'écriture d'une playlist M3U (`Database.storeM3u`, premier import) et son remplacement (`Database.replaceM3u`, actualisation : rapport comparé aux chaînes en base, favoris et dernière lecture gardés par adresse), à l'identique de `M3uImportRepository.ts`. |
| `core/src/normalize.rs` | La normalisation et le classement des sources d'un lot (`normalizeBatchOffThread`, sur un fil à part), portés de `src/aggregation/normalize.ts` (`normalizeBatch`) et `classify.ts` (`classifyBatch`) : même JSON, octet pour octet, que `processBatchJson`. Appelé par `src/aggregation/worker.native.ts` ; sans le cœur, le worklet TypeScript reste. |
| `core/src/presentation.rs`, `presentation_tables.rs` | Noms affichés, catégories, pays, langue et clés de tri, portés de `src/services/channelPresentation.ts`. Les tables sont générées : `node scripts/generate-core-tables.cjs`. |
| `core/src/aggregate.rs` | La passe de classement après un import (`rebuildBatches` de `src/repositories/AggregationRepository.ts`, avec `AggregationBatch`) : lecture des pages, comparaison aux sources déjà classées, normalisation, annuaire des chaînes, identification, doublons et écritures des identités, sources, catégories et entrées M3U matérialisées. `prepareAggregation` lit et normalise une page hors transaction (une page inchangée n'attend donc pas la file d'écriture) ; `aggregateBatch` l'écrit dans la transaction ouverte par l'app, qui garde la vérification de la révision du catalogue, l'index des mots, les horloges et le curseur. Sans le cœur, la boucle TypeScript reste. |
| `core/src/js.rs` | Les règles de JavaScript que les lignes doivent suivre à l'identique : `stableId`, `Number(…)`, `String(nombre)`, `JSON.stringify`, `toISOString`. |
| `src/services/xtreamSectionDownload.native.ts` | Android, iPhone et Apple TV : la liste téléchargée passe au cœur 64 Ko par 64 Ko ; le JavaScript n'en garde rien. Sur le web et dans les tests, `xtreamSectionDownloadJs.ts` (lecture et écriture en TypeScript). `downloadXtreamCatalog` fait de même pour les trois listes d'une actualisation. |
| `src/services/m3uRead.native.ts`, `guideReader.native.ts` | Android, iPhone et Apple TV : la playlist téléchargée (ou le fichier choisi) et le guide XMLTV passent au cœur 64 Ko par 64 Ko. Sur le web et dans les tests, `m3uReadJs.ts` (lecture en TypeScript, `parseM3uBytesOffThread`). Les deux rendent le même `ReadM3u` : comptes, puis `store` ou `replace`. |
| `src/storage/coreDatabase.ts` | L'API d'expo-sqlite utilisée par l'app (`sqliteTypes.ts`), servie par le cœur. |
| `src/storage/sqliteDriver.android.ts`, `sqliteDriver.ios.ts` | Le fichier ouvert par le cœur, là où expo-sqlite le gardait : `files/SQLite/nexusplayer.db` sur Android, `Documents/SQLite/` sur iPhone et iPad, `Library/Caches/SQLite/` sur Apple TV (tvOS n'a pas de dossier Documents durable ; le système peut vider ce cache, et les sources sont alors importées de nouveau). Le web garde expo-sqlite (`sqliteDriver.ts`). expo-sqlite est exclu des builds Android et iOS (`expo.autolinking.android.exclude`, `expo.autolinking.ios.exclude`), pour ne jamais avoir deux SQLite sur un même fichier. |
| `src/services/nativeCore.ts`, `nativeCoreModule.native.ts` | Point d'entrée de l'app. Renvoie `null` là où le cœur est absent (web, tests, bibliothèque native manquante), et l'appelant garde alors son chemin JavaScript. |
| `src/testSupport/nativeStorageSetup.ts` | jest résout les fichiers comme sur iOS (jest-expo) : les tests y sont renvoyés aux chemins JavaScript. Les fichiers du cœur se testent par leur nom (`jest.requireActual('../services/m3uRead.native')`). |

## Outils (Windows)

1. **rustup**, avec la chaîne stable `x86_64-pc-windows-gnu` et les cibles `aarch64-linux-android`, `armv7-linux-androideabi`, `i686-linux-android`, `x86_64-linux-android` et `wasm32-unknown-unknown`.
2. **cargo-ndk** (`cargo install cargo-ndk`) et le NDK 27.1.12297006 du SDK Android.
3. **Un vrai MinGW-w64** dans le `PATH` : WinLibs GCC, variante **msvcrt**, dans `D:\Donnees\winlibs\mingw64\bin`.
   - La version MinGW embarquée par Rust n'a ni assembleur, ni `dlltool` utilisable, ni compilateur C.
   - Sans ce MinGW, l'outil ubrn compile mais plante au lancement, et SQLite (R1) ne pourra pas être compilé.
4. **Variables d'environnement** :
   - `ANDROID_HOME` : le SDK Android ;
   - `ANDROID_NDK_HOME` : `%ANDROID_HOME%\ndk\27.1.12297006`.

Le premier appel à `ubrn` compile l'outil lui-même. Il installe aussi la chaîne Rust 1.97.1, imposée par le paquet. Cela prend environ 4 minutes.

## Commandes

```powershell
npm run test:core
```

```powershell
npm run core:android
```

```powershell
cargo build --manifest-path core/Cargo.toml --release --no-default-features --target wasm32-unknown-unknown
```

- `npm run test:core` lance les tests Rust. Ils font aussi partie de `npm run validate` et de la CI.
- `npm run core:android` compile le cœur pour les 4 ABI et régénère le module. Il faut le lancer avant `gradlew assembleRelease`.
  - Pour l'émulateur seul, ajouter `-- --targets i686-linux-android`.
- `npm run core:ios-files` régénère le module iOS (`NexusCore.podspec`, `ios/`) avec le reste du module. Il ne faut le relancer que si ubrn change ; il marche sous Windows.
- `npm run core:apple` (sur un Mac) compile le cœur et crée `NexusCoreFramework.xcframework` ; `EXPO_TV=1` pour l'Apple TV.
- La dernière commande vérifie que le cœur compile en WebAssembly. Sur `wasm32`, uniffi utilise la fonction `wasm-unstable-single-threaded`, et la base (fonction `database`, qui demande des fils d'exécution) est retirée jusqu'à l'étape Samsung/LG.

## iPhone et Apple TV

Le PC est sous Windows : le cœur ne se compile pour Apple que sur un Mac, donc sur les machines d'EAS.

### Ce qui se passe dans un build EAS iOS

1. `eas-build-pre-install` (`scripts/eas-build-pre-install.sh`), avant `npm install`, et seulement si `EAS_BUILD_PLATFORM` vaut `ios` :
   - installe rustup et la chaîne Rust du PC (1.100.1, réglable par `NEXUS_RUST_TOOLCHAIN`) ;
   - lance `scripts/build-core-apple.sh`, qui ajoute la cible et compile `core/` en bibliothèque statique : `aarch64-apple-ios` (profils `EXPO_TV=0`) ou `aarch64-apple-tvos` (profils `EXPO_TV=1`), avec le système minimum de React Native 0.86 (15.1) ;
   - réunit le tout dans `modules/nexus-core/NexusCoreFramework.xcframework` (`xcodebuild -create-xcframework`).
   - Le simulateur n'est pas compilé, sauf si un profil met `"NEXUS_CORE_SIMULATOR": "1"` dans `env`.
2. `npm install` : `scripts/patch-ubrn.cjs` corrige la fuite d'ubrn et ajoute tvOS aux deux podspecs.
3. `expo prebuild` puis `pod install` : l'autolinking prend `NexusCore.podspec` (module, C++ généré, xcframework) et le pod `uniffi-bindgen-react-native` (en-têtes C++ d'ubrn) ; il laisse expo-sqlite de côté.
4. Au lancement, `nativeCore()` charge le module ; `checkNativeCore()` écrit `perf:app:core <ms>ms {"entries":3}` dans la console Xcode.

Les liaisons TypeScript et C++ ne sont pas régénérées sur EAS : elles sont suivies par git, comme pour Android. Si elles ne correspondent plus au Rust (fonction exportée modifiée sans `npm run core:android`), le module refuse de s'initialiser.

`ubrn build ios` n'est pas utilisé : il ne connaît pas les cibles tvOS.

### Premier build EAS iOS : la marche à suivre

Chaque build consomme le quota EAS du compte : ne le lancer qu'avec ton accord.

1. Vérifier sur le PC : `npm run typecheck`, `npm run lint`, `npx jest`, `npm run test:core`, `node scripts/verify-release-config.cjs`.
2. Committer : EAS n'envoie que les fichiers suivis par git ou non ignorés par `.easignore` (`core/target/` en est exclu).
3. Lancer le build iPhone et l'envoyer sur TestFlight (profil `production`, App Store Connect déjà relié dans `eas.json`) :

   ```powershell
   npx eas-cli build --platform ios --profile production --auto-submit
   ```

   Le profil `preview` (installation directe) marche aussi, mais seulement sur les iPhone enregistrés dans le profil de provisionnement.

4. Dans le journal EAS, étape « Pre-install hook » : `nexus-core: building for aarch64-apple-ios`, puis le chemin de l'xcframework. Au premier build (n° 8, 9 déc. 2026, réussi en 10 min 30 au total), le hook a pris 43 s, dont 33 s de compilation Rust ; `pod install` a pris `NexusCore` sans expo-sqlite, et l'archive est passée. Reste à voir le cœur répondre sur un vrai iPhone.
5. Installer par TestFlight, regarder la console (Xcode, Console.app) au lancement : `perf:app:core`. Les sources et réglages déjà présents doivent être retrouvés (même fichier `Documents/SQLite/nexusplayer.db`).
6. Ensuite l'Apple TV : `npx eas-cli build --platform ios --profile production-tv` (identifiants locaux, voir `eas.json`).
7. Mesurer à la fin seulement, sur iPhone réel : Live regardable, recherche prête (346 s aujourd'hui), fluidité pendant l'import.

En cas d'échec :
- **Rust ou cible absente** : vérifier dans le journal que `rustup target add` a réussi ; une cible tvOS manquante demande une chaîne Rust plus récente.
- **`pod install` refuse le pod pour tvOS** : `scripts/patch-ubrn.cjs` n'a pas tourné (ubrn a changé de version ?).
- **Symbole `uniffi_nexus_core_*` introuvable à l'édition des liens** : l'xcframework manque ou ne contient pas la bonne plateforme (iOS pour iPhone, tvOS pour Apple TV).
- **En-tête `NexusCoreSpec.h` introuvable ou module `NexusCore` absent au lancement** : le Turbo Module d'ubrn ne suit plus le codegen de React Native 0.86. `codegenConfig.ios.modulesProvider` (dans `modules/nexus-core/package.json`) déclare la classe `NexusCore` ; sinon, passer au plan B.

### Plan B : liaisons Swift d'UniFFI dans un module Expo

Si ubrn bloque sur iOS (codegen, en-têtes, JSI), le cœur reste le même ; seule la couche React Native change :

1. Générer les liaisons Swift d'UniFFI depuis la bibliothèque compilée (`cargo run --bin uniffi-bindgen generate --library libnexus_core.a --language swift`, ou `ubrn build ios --native-bindings`) et les ajouter à l'xcframework (en-têtes et `module.modulemap`).
2. Écrire un module Expo en Swift (`modules/nexus-core-apple`, `expo-module.config.json` limité à `apple`) qui expose en `AsyncFunction` les appels à grosse granularité que l'app utilise déjà : ouverture d'une base, `exec`, `run`, `query`, `queryFirst`, transactions, et les lecteurs Xtream, M3U et XMLTV par morceaux de 64 Ko (`Data` côté Swift, `Uint8Array` côté JavaScript).
3. Garder la même interface TypeScript (`DatabaseLike`, `XtreamSectionReaderLike`…) : `sqliteDriver.ios.ts` et les fichiers `*.native.ts` prendraient ce module sur iOS, sans toucher aux écrans ni aux dépôts.
4. Nitro (`react-native-nitro-modules`, déjà installé) est l'autre voie, plus rapide par appel, mais demande un fichier de spécification et sa génération ; avec des appels peu nombreux qui portent chacun une page, le module Expo suffit.

### Import en arrière-plan (iOS 26) : à faire ensuite

`BGContinuedProcessingTask` (iOS et iPadOS 26, pas tvOS) permet de finir un import lancé par l'utilisateur après sa sortie de l'app, avec une progression affichée par le système. Ce n'est pas fait ici, car il faut :
- un module natif en Swift (demande `BGContinuedProcessingTaskRequest` au lancement d'un import, progression, fin, expiration) et l'identifiant dans `BGTaskSchedulerPermittedIdentifiers` (plugin de config) ;
- une progression réelle en octets ou en fiches, que le système surveille : il arrête d'abord les tâches qui avancent peu ;
- le SDK iOS 26 (Xcode 26) sur EAS, et un iPhone sous iOS 26 pour l'essayer.

Sur Apple TV, l'import ne progresse qu'app ouverte et reprend à son dernier point de contrôle.

## Règles

- Une même version d'uniffi partout : `uniffi = "=0.31"` côté Rust, `uniffi-bindgen-react-native` et `@ubjs/core` en `0.31.0-8` exacts.
- Après toute modification d'une fonction exportée, relancer `npm run core:android` et suivre dans git le code régénéré.
- Les entiers renvoyés à JavaScript sont en `u32` ou plus petit. Un `u64` deviendrait un `bigint`.
- La base suit expo-sqlite, qu'elle remplace : un nombre sans décimale est lié comme entier, un booléen comme 0 ou 1 ; les clés étrangères sont coupées à l'ouverture (le SQLite intégré les active par défaut) et l'app les active elle-même ; `run` va au bout d'une requête qui rend des lignes.
- Le cœur ne journalise ni noms, ni URL, ni identifiants, comme `perfMarkers`.
- `scripts/patch-ubrn.cjs` (lancé par `npm install`) corrige une fuite du C++ d'ubrn 0.31.0-8 : chaque chaîne envoyée à Rust n'était jamais libérée (1,4 Go pendant un import). Le script échoue si ubrn change ; il faut alors vérifier si la correction est toujours nécessaire, puis relancer `npm run core:android`.
- Toute modification de `channelPresentation.ts` (ou des lignes écrites par `XtreamImportRepository.ts` et `XtreamSyncRepository.ts`) se reporte dans `core/src/presentation.rs`, `xtream.rs` ou `refresh.rs`, puis `node scripts/generate-core-tables.cjs` et `npm run verify:core-xtream`, qui compare cellule par cellule l'import Rust et l'import TypeScript, puis une actualisation par les deux chemins et son rapport (catalogue de synthèse, ou `npm run verify:core-xtream -- .tmp-tests/real-catalog.json` pour une vraie source). La même commande importe ensuite une playlist M3U tirée de la liste Live, avec ce qu'écrivent les fournisseurs (guillemets, virgules dans les titres, adresses répétées ou invalides, lignes sans `#EXTINF`), en UTF-8, puis l'actualise en UTF-16 avec des favoris à garder, et en importe une en Windows-1252 : toute modification de `src/services/m3uParser.ts`, `src/aggregation/encoding.ts` ou `M3uImportRepository.ts` se reporte dans `core/src/m3u.rs` ou `m3u_store.rs`. Enfin, elle classe les sources importées (`AggregationRepository.ensure`) et passe chaque lot au cœur : toute modification de `src/aggregation/normalize.ts`, `classify.ts` ou des règles qu'ils lisent (`AggregationConfig`) se reporte dans `core/src/normalize.rs`. Elle classe aussi chaque passe par les deux chemins, sur deux copies de la base, et compare toutes les tables du classement ligne par ligne, ordre d'insertion compris (sauf `canonical_assignments`, sans rowid depuis V37 et rangée par sa clé) : toute modification de `rebuildBatches`, `AggregationBatch`, `materializeM3u`, `mergedValue`, `decideMatch` (`src/aggregation/matching.ts`) ou de l'annuaire (`channelDirectory.ts`) se reporte dans `core/src/aggregate.rs`, et toute modification de `contentHash` (`src/utils/ids.ts`, empreinte `raw_hash` d'une source) dans `js::content_hash` (`core/src/js.rs`, dont un test fixe les mêmes valeurs que `catalogSlim.test.ts`). La CI vérifie les deux.
- Les connexions du cœur gardent les données temporaires de SQLite en mémoire (`temp_store = MEMORY`), comme expo-sqlite (`SQLITE_TEMP_STORE=2`). En fichiers, l'écriture d'une table à huit index était plusieurs fois plus lente.

## Taille de la base (étape 2 de `docs/etudes/Architecture technique NexusPlayer 2027.md`)

Mesure faite une fois, à la fin, avec le banc d'import (`scripts/bench-import.cjs`, SQLite de Node), sur la vraie liste enregistrée (`.tmp-tests/real-catalog.json` : 44 875 chaînes, 132 636 films, 28 712 séries, 124 903 identités après classement). Seuls des comptes et des tailles ont été lus.

| | Avant | Après |
|---|---|---|
| Pages de la base classée | 972 Mo | 721 Mo, dont 28 Mo de pages libres rendues par `incremental_vacuum` : **693 Mo utilisés**, 651 Mo après `VACUUM` |
| `aggregation_payloads` (table + index) | 140 Mo | 64 Mo |
| Index des mots (`search_terms` + `search_documents`) | 156 Mo | 51 Mo |
| `canonical_contents` (table + index) | 208 Mo | 185 Mo |
| Banc de contrôle `npm run bench:gate` (synthétique, échelle 0,25) | plafond 345 Mo | 156 Mo, plafond abaissé à 180 Mo |

**Estimation sur l'appareil : environ 700 Mo** pour cette liste (la base de 1,4 Go comptait aussi les pages libres et le WAL, que les nouvelles bases rendent au système). **L'objectif de 400 Mo n'est pas atteint.** Ce qui reste (693 Mo utilisés) :

- `canonical_contents` 185 Mo : `metadata_json` (93 Mo) garde la valeur normalisée entière, lue par l'identification, les fusions et la fiche « pourquoi ce classement » (TypeScript et Rust, octet pour octet) ;
- `aggregation_sources` 153 Mo : identifiants texte longs (`id`, `canonical_id`, `origin_id`, `legacy_id` : 40 Mo) et `decision_json` (24 Mo) ;
- les index : environ 190 Mo en tout, dont ceux du tri des films et des chaînes, utiles à la navigation sur TV.

Pour descendre à 400 Mo, il faut une étape à part : numéroter les identités (entiers au lieu des identifiants texte répétés dans 5 tables et leurs index), réduire `metadata_json` aux champs relus, puis revoir les index d'après les plans de requête.

Ce que l'étape a changé :

- **Adresses Xtream** : les lignes gardent un repère (`xtream://live/1.ts`), l'adresse est reconstruite à la lecture (`xtreamMediaUrl`) ; aucun identifiant n'est écrit en base.
- **Fiches du fournisseur** (`aggregation_payloads`) : seuls les champs relus sont gardés, `PROVIDER_PAYLOAD_FIELDS` dans `src/repositories/storedRecords.ts` et `core/src/xtream.rs` (classement, `num`, jours de replay). Ni affiches, ni bandes-annonces, ni adresses directes (qui peuvent contenir le compte), ni la ligne M3U.
- **Identités** : `metadata_json` ne garde plus les détails déjà stockés sur la ligne du titre (`plot`, `cast`, `director`…, `UNSTORED_EVIDENCE`, aussi dans `core/src/aggregate.rs`).
- **Index des mots** : `search_terms(term, doc)` sans rowid et `search_documents(doc, canonical_id, …)`, un index inversé sans positions comme FTS5 `detail=none`. Ce n'est pas FTS5, car le SQLite de Node (tests, banc, scripts de parité) est compilé sans lui, et un préfixe y est une plage de la clé, de n'importe quelle longueur (FTS5 `prefix='2 3'` ajouterait un index par longueur). Reconstruit par lots (`search_terms_staged` trié). Repli arabe (tatweel, alef wasla) et turc (`ı`) dans `searchWords` et `core/src/search.rs`.
- **Guide** : seules les émissions de la fenêtre −1 jour / +7 jours sont gardées (`src/services/guideWindow.ts`).
- **Bases existantes** : la migration V38 recrée l'index des mots (reconstruit à la passe suivante) et inscrit la tâche `compact-records` (`pending_cleanups`), qui allège les fiches et les identités en arrière-plan. Pendant cette tâche, `storage_compaction.active` et `aggregation_bulk.active` empêchent un nouveau classement. Les nouvelles bases sont créées en `auto_vacuum = INCREMENTAL`, et `releaseFreePages` (`src/storage/freePages.ts`) rend les pages libres 8 Mo par transaction après une reconstruction, une suppression de source ou le compactage.
- **Premier import reprenable** : chaque section validée (Live, films, séries) écrit son point de reprise dans `import_checkpoints`, dans la même transaction. Au démarrage suivant, `resumeInterruptedXtreamImports` (`src/services/xtreamImportResume.ts`) reprend après la dernière section enregistrée, sans retélécharger le Live. Les reprises s'arrêtent après 3 essais, ou s'il n'y a pas d'identifiants ; une actualisation prend alors le relais. Un import lancé pendant le démarrage n'est jamais repris en double.
- **Préférences** : `src/__tests__/preferencesAfterReload.test.ts` recharge une liste identique, puis une liste modifiée (chaîne ajoutée en tête, chaîne retirée, noms réécrits, groupes renumérotés), et vérifie que les favoris, groupes masqués, renommés ou fusionnés, titres masqués ou renommés et l'ordre des chaînes ne bougent pas.
