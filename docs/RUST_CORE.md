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
cargo build --manifest-path core/Cargo.toml --release --target wasm32-unknown-unknown
```

- `npm run test:core` lance les tests Rust. Ils font aussi partie de `npm run validate` et de la CI.
- `npm run core:android` compile le cœur pour les 4 ABI et régénère le module. Il faut le lancer avant `gradlew assembleRelease`.
  - Pour l'émulateur seul, ajouter `-- --targets i686-linux-android`.
- La dernière commande vérifie que le cœur compile en WebAssembly. Sur `wasm32`, uniffi utilise la fonction `wasm-unstable-single-threaded`.

## Règles

- Une même version d'uniffi partout : `uniffi = "=0.31"` côté Rust, `uniffi-bindgen-react-native` et `@ubjs/core` en `0.31.0-8` exacts.
- Après toute modification d'une fonction exportée, relancer `npm run core:android` et suivre dans git le code régénéré.
- Les entiers renvoyés à JavaScript sont en `u32` ou plus petit. Un `u64` deviendrait un `bigint`.
- Le cœur ne journalise ni noms, ni URL, ni identifiants, comme `perfMarkers`.
