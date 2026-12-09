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
| `core/src/database.rs` | SQLite du cœur (rusqlite, SQLite intégré) : une connexion = un fil d'exécution ; lignes rendues en un texte JSON par appel. |
| `core/src/xtream.rs` | Une section Xtream (Live, films, séries) lue au fil du téléchargement (`XtreamSectionReader`) et écrite par `Database.storeXtreamSection`, dans la transaction de l'app. |
| `core/src/refresh.rs` | L'actualisation Xtream (`Database.refreshXtreamCatalog`) : les trois listes lues sont comparées aux lignes en base, réduites à des empreintes, et seules les lignes nouvelles ou changées sont écrites ; celles qui ont disparu sont supprimées. Même rapport que `syncXtreamCatalog`. Les épisodes restent en TypeScript, dans la même transaction (`syncXtreamCatalogFromCore`). |
| `core/src/m3u.rs` | Une playlist M3U lue au fil du téléchargement (`M3uReader`) : encodage (BOM, `charset`, UTF-8, UTF-16, Windows-1252), lignes `#EXTINF`, adresses acceptées, doublons et empreinte, portés de `src/services/m3uParser.ts` (`parseM3u`) et `src/aggregation/encoding.ts`. Les lignes à écrire attendent dans le cœur ; le JavaScript ne reçoit que les comptes. |
| `core/src/m3u_store.rs` | L'écriture d'une playlist M3U (`Database.storeM3u`, premier import) et son remplacement (`Database.replaceM3u`, actualisation : rapport comparé aux chaînes en base, favoris et dernière lecture gardés par adresse), à l'identique de `M3uImportRepository.ts`. |
| `core/src/normalize.rs` | La normalisation et le classement des sources d'un lot (`normalizeBatchOffThread`, sur un fil à part), portés de `src/aggregation/normalize.ts` (`normalizeBatch`) et `classify.ts` (`classifyBatch`) : même JSON, octet pour octet, que `processBatchJson`. Appelé par `src/aggregation/worker.native.ts` ; sans le cœur, le worklet TypeScript reste. |
| `core/src/presentation.rs`, `presentation_tables.rs` | Noms affichés, catégories, pays, langue et clés de tri, portés de `src/services/channelPresentation.ts`. Les tables sont générées : `node scripts/generate-core-tables.cjs`. |
| `core/src/aggregate.rs` | La passe de classement après un import (`rebuildBatches` de `src/repositories/AggregationRepository.ts`, avec `AggregationBatch`) : lecture des pages, comparaison aux sources déjà classées, normalisation, annuaire des chaînes, identification, doublons et écritures des identités, sources, catégories et entrées M3U matérialisées. `prepareAggregation` lit et normalise une page hors transaction (une page inchangée n'attend donc pas la file d'écriture) ; `aggregateBatch` l'écrit dans la transaction ouverte par l'app, qui garde la vérification de la révision du catalogue, l'index des mots, les horloges et le curseur. Sans le cœur, la boucle TypeScript reste. |
| `core/src/js.rs` | Les règles de JavaScript que les lignes doivent suivre à l'identique : `stableId`, `Number(…)`, `String(nombre)`, `JSON.stringify`, `toISOString`. |
| `src/services/xtreamSectionDownload.android.ts` | Android : la liste téléchargée passe au cœur 64 Ko par 64 Ko ; le JavaScript n'en garde rien. Ailleurs, `xtreamSectionDownloadJs.ts` (lecture et écriture en TypeScript). `downloadXtreamCatalog` fait de même pour les trois listes d'une actualisation. |
| `src/services/m3uRead.android.ts` | Android : la playlist téléchargée (ou le fichier choisi) passe au cœur 64 Ko par 64 Ko. Ailleurs, `m3uReadJs.ts` (lecture en TypeScript, `parseM3uBytesOffThread`). Les deux rendent le même `ReadM3u` : comptes, puis `store` ou `replace`. |
| `src/storage/sqliteDriver.android.ts` | Android : l'API d'expo-sqlite utilisée par l'app (`sqliteTypes.ts`), servie par le cœur sur le même fichier (`files/SQLite/nexusplayer.db`). iOS et le web gardent expo-sqlite (`sqliteDriver.ts`) ; expo-sqlite est exclu du build Android (`expo.autolinking.android.exclude`), pour ne jamais avoir deux SQLite sur un même fichier. |
| `src/services/nativeCore.ts` | Point d'entrée de l'app. Renvoie `null` là où le cœur est absent (iOS, web pour l'instant), et l'appelant garde alors son chemin JavaScript. |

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
- La dernière commande vérifie que le cœur compile en WebAssembly. Sur `wasm32`, uniffi utilise la fonction `wasm-unstable-single-threaded`, et la base (fonction `database`, qui demande des fils d'exécution) est retirée jusqu'à l'étape Samsung/LG.

## Règles

- Une même version d'uniffi partout : `uniffi = "=0.31"` côté Rust, `uniffi-bindgen-react-native` et `@ubjs/core` en `0.31.0-8` exacts.
- Après toute modification d'une fonction exportée, relancer `npm run core:android` et suivre dans git le code régénéré.
- Les entiers renvoyés à JavaScript sont en `u32` ou plus petit. Un `u64` deviendrait un `bigint`.
- La base suit expo-sqlite, qu'elle remplace : un nombre sans décimale est lié comme entier, un booléen comme 0 ou 1 ; les clés étrangères sont coupées à l'ouverture (le SQLite intégré les active par défaut) et l'app les active elle-même ; `run` va au bout d'une requête qui rend des lignes.
- Le cœur ne journalise ni noms, ni URL, ni identifiants, comme `perfMarkers`.
- `scripts/patch-ubrn.cjs` (lancé par `npm install`) corrige une fuite du C++ d'ubrn 0.31.0-8 : chaque chaîne envoyée à Rust n'était jamais libérée (1,4 Go pendant un import). Le script échoue si ubrn change ; il faut alors vérifier si la correction est toujours nécessaire, puis relancer `npm run core:android`.
- Toute modification de `channelPresentation.ts` (ou des lignes écrites par `XtreamImportRepository.ts` et `XtreamSyncRepository.ts`) se reporte dans `core/src/presentation.rs`, `xtream.rs` ou `refresh.rs`, puis `node scripts/generate-core-tables.cjs` et `npm run verify:core-xtream`, qui compare cellule par cellule l'import Rust et l'import TypeScript, puis une actualisation par les deux chemins et son rapport (catalogue de synthèse, ou `npm run verify:core-xtream -- .tmp-tests/real-catalog.json` pour une vraie source). La même commande importe ensuite une playlist M3U tirée de la liste Live, avec ce qu'écrivent les fournisseurs (guillemets, virgules dans les titres, adresses répétées ou invalides, lignes sans `#EXTINF`), en UTF-8, puis l'actualise en UTF-16 avec des favoris à garder, et en importe une en Windows-1252 : toute modification de `src/services/m3uParser.ts`, `src/aggregation/encoding.ts` ou `M3uImportRepository.ts` se reporte dans `core/src/m3u.rs` ou `m3u_store.rs`. Enfin, elle classe les sources importées (`AggregationRepository.ensure`) et passe chaque lot au cœur : toute modification de `src/aggregation/normalize.ts`, `classify.ts` ou des règles qu'ils lisent (`AggregationConfig`) se reporte dans `core/src/normalize.rs`. Elle classe aussi chaque passe par les deux chemins, sur deux copies de la base, et compare toutes les tables du classement ligne par ligne, ordre d'insertion compris (sauf `canonical_assignments`, sans rowid depuis V37 et rangée par sa clé) : toute modification de `rebuildBatches`, `AggregationBatch`, `materializeM3u`, `mergedValue`, `decideMatch` (`src/aggregation/matching.ts`) ou de l'annuaire (`channelDirectory.ts`) se reporte dans `core/src/aggregate.rs`, et toute modification de `contentHash` (`src/utils/ids.ts`, empreinte `raw_hash` d'une source) dans `js::content_hash` (`core/src/js.rs`, dont un test fixe les mêmes valeurs que `catalogSlim.test.ts`). La CI vérifie les deux.
- Les connexions du cœur gardent les données temporaires de SQLite en mémoire (`temp_store = MEMORY`), comme expo-sqlite (`SQLITE_TEMP_STORE=2`). En fichiers, l'écriture d'une table à huit index était plusieurs fois plus lente.
