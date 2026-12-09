# Cœur de données local NexusPlayer (2026-2027) : ingestion, stockage, index, recherche, EPG, multi-plateforme

Notes de recherche du 9 déc. 2026. Sources 2024-2026 privilégiées ; les sources plus anciennes sont marquées [ANCIEN]. Les faits sont sourcés ; les inférences sont séparées. Règle produit respectée : aucune base de métadonnées externe (pas de TMDB). Tout vient des listes M3U/Xtream/XMLTV de l'utilisateur.

Contexte mesuré dans l'app (donné par le demandeur, non vérifié ici) : cœur Rust sur Android via uniffi-bindgen-react-native 0.31, rusqlite, parsing Xtream en flux par blocs de 64 Ko avec LZ4, refresh par diff de hash, XMLTV 128 s → 36 s, classification ~160 s (limitée par l'écriture, ~32 Mo/s), FTS5 de 172k entrées prêt ~240 s après le 1er import (émulateur), base ~1,4 Go, ~480 Mo de RAM au repos. iOS utilise encore expo-sqlite + JS.

## Q1. Cœur Rust partagé : maturité d'uniffi / uniffi-bindgen-react-native, alternatives, qui livre un cœur Rust

### Takeaway
UniFFI est éprouvé en production pour Kotlin/Swift (Mozilla, Element X/Matrix, Bitwarden). En revanche, uniffi-bindgen-react-native se dit lui-même « en développement précoce, pas encore pour la production ». C'est le principal risque d'architecture. Sa série 0.31 ajoute toutefois des cibles WASM et Node.js, ce qui permettrait de réutiliser les mêmes bindings pour Samsung/LG.

### Cited Findings
- La documentation officielle d'uniffi-bindgen-react-native dit : « This project is still in early development, and should not yet be used in production. » Elle annonce des générateurs pour React Native (turbo-modules JSI sur Hermes), le Web (WASM via wasm-bindgen ou cdylib `wasm32-unknown-unknown`) et Node.js (N-API). Les appels sync et async marchent dans les deux sens (TS→Rust et Rust→TS). Les nouveaux projets doivent dépendre des paquets runtime `@ubjs`. — [Docs uniffi-bindgen-react-native](https://jhugman.github.io/uniffi-bindgen-react-native)
- Série 0.31.0 (2025-2026) : ajout d'un « generic JSI test player », génération de bindings exécutables directement sur Node.js (0.31.0-3), une seconde cible WASM sur la même architecture de player, et correction d'une erreur d'export de paquet Node dans le build Android généré. — [newreleases 0.31.0-6](https://newreleases.io/project/github/jhugman/uniffi-bindgen-react-native/release/0.31.0-6) ; [0.31.0-3](https://newreleases.io/project/github/jhugman/uniffi-bindgen-react-native/release/0.31.0-3)
- Annonce Mozilla (déc. 2024) : uniffi pour React Native produit des Turbo Modules alimentés par Rust pour sortir le calcul lourd du thread JS unique. Aucun chiffre de performance publié. — [Mozilla Hacks, déc. 2024](https://hacks.mozilla.org/2024/12/introducing-uniffi-for-react-native-rust-powered-turbo-modules/)
- Les notes de version d'uniffi-rs 0.32 (citées dans une PR Renovate) mentionnent une limite sur les fonctions async pour certains langages (#2878). L'effet sur la cible React Native n'est pas confirmé. — [CHANGELOG uniffi-rs](https://raw.githubusercontent.com/mozilla/uniffi-rs/main/CHANGELOG.md) ; [PR Renovate](https://github.com/SnapXL/SnapXRust/pull/13)
- BoltFFI, projet concurrent, affirme être « jusqu'à 1000x plus rapide qu'UniFFI ». C'est une affirmation du projet lui-même, sans vérification indépendante. — [README boltffi](https://docs.rs/crate/boltffi/latest)
- Nitro Modules (Margelo), selon son propre benchmark (100 000 appels `addNumbers`) : ExpoModules 434,85 ms, TurboModules 115,86 ms, Nitro 7,27 ms. Avec des arguments chaîne : Nitro ~29,94 ms, Turbo ~179,02 ms. Turbo Modules repose sur `jsi::HostObject` et Nitro sur `jsi::NativeState` avec interop Swift-C++. Chiffres de l'éditeur. — [Nitro docs, comparison](https://nitro.margelo.com/docs/comparison) ; [What is Nitro](https://nitro.margelo.com/docs/what-is-nitro)
- Mozilla application-services : composants Rust multiplateformes (dont Suggest) avec bindings générés par UniFFI pour Desktop, Android et iOS. Suggest stocke ses données en SQLite (`suggest.sqlite`). — [README Suggest (searchfox)](https://searchfox.org/firefox-main/source/third_party/rust/suggest/README.md) ; [SuggestBackendRust.sys.mjs](https://searchfox.org/mozilla-central/source/browser/components/urlbar/private/SuggestBackendRust.sys.mjs) ; [Application Services book](https://mozilla.github.io/application-services/book/toc.html)
- Element X (Matrix) est une réécriture complète sur matrix-rust-sdk. Element a contribué à UniFFI des bindings async annulables. Le crate `matrix-sdk-ffi` génère les bindings Swift/Kotlin. Le SDK a une feature `matrix-sdk-sqlite`. — [Matrix 2.0 blog, 2023, ANCIEN](https://matrix.org/blog/2023/09/matrix-2-0/) ; [matrix-sdk 0.12 Cargo.toml](https://docs.rs/crate/matrix-sdk/0.12.0/source/Cargo.toml) ; [Element X](https://element.io/labs/element-x)
- Bitwarden : SDK Rust avec bindings mobiles Kotlin/Swift via UniFFI et web via wasm-bindgen. L'« internal SDK » sert aux apps mobiles natives. — [Bitwarden SDK Architecture](https://contributing.bitwarden.com/architecture/sdk) ; [Internal SDK](https://contributing.bitwarden.com/architecture/sdk/internal)
- 1Password publie Typeshare, un outil de génération de types entre Rust et d'autres langages, pas une couche de binding. Je n'ai trouvé aucune source primaire 1Password sur le mécanisme de binding mobile. — [1Password blog Typeshare, 2022, ANCIEN](https://1password.com/blog/typeshare-for-rust)
- Prime Video : UI des appareils salon (consoles, clés, box) réécrite en Rust compilé en WebAssembly, avec un SDK UI de type ECS. Présentation QCon SF 2024. Selon une presse secondaire, la latence UI a baissé de 7,6x. — [QCon SF 2024](https://qconsf.com/presentation/nov2024/rebuilding-prime-video-ui-rust-and-webassembly) ; [InfoQ](https://www.infoq.com/presentations/prime-video-rust) ; [Analytics India Mag (secondaire)](https://analyticsindiamag.com/global-tech/how-prime-video-cut-ui-latency-7-6x-by-switching-to-rust/)

### Inferences
- Le cœur Rust + UniFFI est le bon choix stratégique : Mozilla, Matrix et Bitwarden livrent ce modèle sur iOS et Android, et Prime Video livre Rust→WASM sur des appareils salon. Le maillon fragile est la couche RN (uniffi-bindgen-react-native), pas UniFFI.
- Atténuation proposée : une API FFI « grosse granularité ». Peu d'appels, chacun renvoyant une page entière (par exemple 50 lignes déjà formatées en buffer binaire ou en struct plate), plutôt que des milliers d'appels fins. Le coût de traversée JS↔Rust devient alors négligeable, quelle que soit la techno (UniFFI, Nitro ou JSI direct). Le benchmark Nitro mesure surtout le coût par appel, qui ne compte que pour des appels très fréquents.
- iOS : porter le cœur Rust via la même génération uniffi-bindgen-react-native que sur Android. Garder expo-sqlite + JS sur iOS signifie deux moteurs de données à maintenir. Si la couche RN pose problème, le plan B est un module natif Swift/Kotlin appelant les bindings UniFFI Swift/Kotlin (voie la plus mature), exposé à RN via Expo Modules ou Nitro.
- Kotlin Multiplatform n'apporte rien ici : il ne cible ni WASM sur Tizen/webOS de façon comparable, ni le code Rust existant (inférence, non sourcée).
- La cible WASM de la série 0.31 pourrait donner une seule surface d'API TS pour mobile et TV. À valider par un prototype.

### Gaps
- Aucun benchmark indépendant du coût d'appel JS↔Rust pour uniffi-bindgen-react-native (latence par appel, transfert d'ArrayBuffer).
- Aucune liste publique d'apps en production utilisant uniffi-bindgen-react-native.
- Le statut des futures async/annulation dans la cible RN n'est pas documenté sur la page d'accueil.
- Signal (libsignal en Rust) n'a pas été vérifié dans cette passe.

## Q2. Moteur de stockage : SQLite et alternatives, réglages pour 100k-500k lignes, taille de base, mémoire sur appareils à 1 Go

### Takeaway
SQLite reste le choix par défaut : supporté partout (natif et WASM/OPFS), utilisé par Mozilla Suggest et Matrix. Realm est en fin de vie. Les gains viennent des réglages (WAL + synchronous=NORMAL, cache_size borné, mmap, page_size choisi avant la création) et surtout du schéma : moins de colonnes texte dupliquées, FTS en mode contentless avec detail=none.

### Cited Findings
- page_size : 4096 par défaut depuis 3.12.0. Puissance de deux entre 512 et 65536. Un changement ne s'applique qu'à la création de la base ou au prochain VACUUM « while not in WAL mode ». — [SQLite PRAGMA](https://www.sqlite.org/pragma.html)
- cache_size : défaut -2000 (~2 Mo). Une valeur négative s'exprime en KiB (ex. -64000 ≈ 64 Mo). Le réglage vaut pour la session. — [SQLite PRAGMA](https://www.sqlite.org/pragma.html)
- mmap_size : 0 désactive le mmap. Plafonné par `SQLITE_MAX_MMAP_SIZE`. Peut être sans effet si des requêtes tournent en même temps. — [SQLite PRAGMA](https://www.sqlite.org/pragma.html)
- WAL est persistant. « The synchronous=NORMAL setting provides the best balance between performance and safety for most applications running in WAL mode. » Une transaction peut être perdue en cas de coupure de courant, mais elle survit à un crash de l'application. — [SQLite PRAGMA](https://www.sqlite.org/pragma.html)
- wal_autocheckpoint : 1000 pages par défaut, en checkpoint PASSIVE. journal_size_limit : -1 par défaut (illimité) ; 0 tronque toujours le WAL. — [SQLite PRAGMA](https://www.sqlite.org/pragma.html)
- auto_vacuum=INCREMENTAL doit être réglé avant toute création de table. `incremental_vacuum(N)` libère N pages de la freelist. — [SQLite PRAGMA](https://www.sqlite.org/pragma.html)
- `PRAGMA optimize` : pour les connexions longues, lancer `optimize=0x10002` à l'ouverture puis `optimize` périodiquement, et toujours après un CREATE INDEX. — [SQLite PRAGMA](https://www.sqlite.org/pragma.html)
- soft_heap_limit / hard_heap_limit permettent de plafonner le tas SQLite ; le pragma hard ne peut que baisser la limite. — [SQLite PRAGMA](https://www.sqlite.org/pragma.html)
- Realm / Atlas Device SDKs : dépréciés en sept. 2024, fin de vie le 30 sept. 2025. La base locale continue en open source communautaire, sans Device Sync. — [MongoDB deprecation](https://mongodb.com/docs/atlas/device-sdks/deprecation) ; [Forum MongoDB](https://mongodb.com/community/forums/t/device-sync-and-edge-server-are-deprecated/296035)
- Mozilla Suggest (composant Rust livré sur Desktop/Android/iOS) utilise SQLite. — [SuggestBackendRust.sys.mjs](https://searchfox.org/mozilla-central/source/browser/components/urlbar/private/SuggestBackendRust.sys.mjs)

### Inferences
- Pour 172k entrées, 1,4 Go est anormal. Un catalogue de ~500k lignes de quelques centaines d'octets tient en quelques centaines de Mo au maximum, index compris. Le volume vient probablement de l'EPG complet, de JSON bruts conservés, de chaînes dupliquées (URL complètes, catégories répétées) ou d'index FTS en detail=full. Pistes classées :
  1. Ne pas stocker les URL complètes : stocker `base_url_id` + `stream_id` + extension et reconstruire l'URL à la volée. Les URL Xtream suivent le motif `{host}/{type}/{user}/{pass}/{id}.{ext}`. Cela réduit fortement la taille et évite aussi de dupliquer les identifiants dans chaque ligne.
  2. Dictionnaire de chaînes : tables `category(id, name)` et `group(id, name)` avec des clés entières, et `WITHOUT ROWID` pour les petites tables de dictionnaire.
  3. FTS5 en contentless ou external-content avec detail=none (voir Q3), pour ne pas dupliquer le texte.
  4. EPG en fenêtre glissante (voir Q4) au lieu de tout le XMLTV.
  5. Blobs bruts (JSON d'origine pour le diff) remplacés par un hash 64 bits par item. Conserver le brut seulement en LZ4/zstd si un besoin est démontré.
- Mémoire sur 1 Go : cache_size explicite (ex. -16000 à -32000, soit 16-32 Mo) sur la connexion de lecture, une connexion d'écriture séparée fermée après l'import, `soft_heap_limit`, et `PRAGMA shrink_memory` après l'import. Les pages mmap sont adossées au fichier et récupérables par l'OS, mais comptent dans le RSS affiché. Mesurer avec PSS/Dirty plutôt que le RSS.
- Import : tout l'import dans de grosses transactions (lots de 5-20k lignes), index secondaires et FTS créés après le chargement en masse plutôt que maintenus ligne par ligne, puis `optimize`. L'écriture à 32 Mo/s indique qu'on écrit beaucoup trop d'octets : réduire les octets écrits rapporte plus qu'accélérer l'écriture.
- Alternatives : LMDB/redb/heed sont rapides en KV mais n'ont ni requêtes ad hoc, ni FTS, ni portage WASM/OPFS équivalent. DuckDB est orienté analytique (colonnes) et peu adapté à l'OLTP paginé à faible latence sur mobile. Recommandation : rester sur SQLite (rusqlite avec `bundled` pour une version récente et identique partout).

### Gaps
- Non recherché dans cette passe : libSQL/Turso embarqué (dont la réécriture Rust), ObjectBox, la maturité de redb/heed sur mobile, la compression transparente de pages SQLite (ZIPVFS est commercial ; sqlite-zstd est une extension tierce).
- Pas de benchmark sourcé page_size 4096 vs 8192/16384 sur mobile pour ce profil.

## Q3. Recherche : FTS5 vs Tantivy vs index compact (FST, trigrammes), multilingue et insensible aux accents

### Takeaway
Pour 100k-500k titres courts, SQLite FTS5 (unicode61 remove_diacritics=2, detail=none, prefix='2 3', table contentless) suffit pour une recherche à la frappe en moins de 50 ms. Une FST en mémoire mappée (crate fst) est l'option la plus compacte pour le préfixe et le flou (Levenshtein). Tantivy est surdimensionné et n'a pas de portage OPFS évident. Arabe et turc demandent une normalisation propre en Rust avant indexation.

### Cited Findings
- FTS5 detail : sur un corpus de 1636 Mio, l'index fait 743 Mio en `full`, 340 Mio en `column` et 134 Mio en `none`. `column` supprime NEAR et les requêtes de phrase ; `none` supprime aussi les filtres de colonne. — [SQLite FTS5](https://sqlite.org/fts5.html)
- unicode61 remove_diacritics : 0, 1 ou 2, défaut 1. La valeur 1 a un bug connu sur les codepoints à diacritiques multiples. La valeur 2 « removes diacritics correctly from all Latin characters ». — [SQLite FTS5](https://sqlite.org/fts5.html)
- Tokenizer trigram : `case_sensitive` (défaut 0) et `remove_diacritics` (0/1, seulement si case_sensitive=0). Il accélère LIKE/GLOB, sauf quand remove_diacritics est actif. Une sous-chaîne de moins de 3 caractères ne matche rien ; un motif LIKE sans 3 caractères consécutifs déclenche un scan complet. Avec detail=none ou column, les tokens de requête de plus de 3 caractères sont interdits. — [SQLite FTS5](https://sqlite.org/fts5.html) ; [check-in remove_diacritics trigram](https://sqlite.org/cgi/src/info/0d50172477064dce)
- Tables contentless (`content=''`) : ne stockent pas le texte. Les tables contentless-delete (`contentless_delete=1`, depuis 3.43.0) supportent DELETE et INSERT OR REPLACE. `contentless_unindexed=1` stocke les colonnes UNINDEXED. Tables external content (`content=<table>`) : la cohérence est à la charge de l'app (triggers ou commande `'rebuild'`). — [SQLite FTS5](https://sqlite.org/fts5.html)
- Option `prefix='2 3'` : index de préfixe pour accélérer les requêtes `abc*`. Commandes `optimize`, `automerge` (défaut 4), `crisismerge` (défaut 16), `pgsz` (défaut 4050). — [SQLite FTS5](https://sqlite.org/fts5.html)
- Crate fst [ANCIEN, 2015, toujours la référence] : ensembles et maps immuables de clés octets vers u64, construits en ordre lexicographique, interrogeables en mmap sans tout charger. Recherche floue via automates de Levenshtein, regex, opérations ensemblistes en flux. Exemples de taille : dictionnaire de 119 095 clés, 1,1 Mo → 324 Ko ; 15,8 M titres Wikipédia, 384 Mo → 157 Mo. — [BurntSushi, « Index 1,600,000,000 Keys with Automata and Rust », 2015](https://burntsushi.net/transducers/)
- Tantivy : utilise la crate fst pour son dictionnaire de termes. Avec MmapDirectory, l'empreinte résidente est « extrêmement faible ». Pas de chiffres mobiles publiés. — [fulmicoton, « Of tantivy », ANCIEN](https://fulmicoton.com/posts/behold-tantivy/) ; [ParadeDB intro Tantivy](https://www.paradedb.com/learn/tantivy/introduction)

### Inferences
- Architecture de recherche recommandée, en deux niveaux :
  1. Normalisation Rust unique, partagée entre indexation et requête : NFKD, suppression des marques combinantes, minuscules. Pour le turc, plier `İ/ı/I/i` vers `i`, car la casse Unicode par défaut gère mal le pointé et le non-pointé. Pour l'arabe, retirer le tashkeel (U+064B–U+065F, U+0670) et le tatweel (U+0640), et unifier أ/إ/آ→ا, ى→ي, ة→ه. Ce sont des pratiques courantes en recherche arabe ; elles sont à valider avec des listes réelles. Retirer aussi le bruit IPTV fréquent (préfixes pays `FR|`, `AR:`, `[4K]`, `HD`, `VIP`) dans un champ de recherche séparé, en gardant le titre d'affichage intact. unicode61 ne promet un pliage correct que pour le latin : il ne faut pas compter dessus pour l'arabe.
  2. Index FTS5 contentless-delete sur le champ normalisé (rowid = id de l'item), `tokenize='unicode61 remove_diacritics 2'`, `detail=none`, `prefix='2 3'`. Recherche à la frappe = requête préfixe sur le dernier token. Taille attendue : quelques Mo pour 172k titres.
  3. Option « tolérance aux fautes » : une FST (crate fst) sur le vocabulaire normalisé (tokens → id de posting) pour la correction Levenshtein distance 1-2 quand FTS ne renvoie rien. Une FST de quelques centaines de milliers de tokens pèse de l'ordre du Mo, mmap possible, et elle compile en WASM (inférence).
  4. Trigram seulement si la recherche en milieu de mot est demandée. Son index est beaucoup plus gros, et sur detail=none il n'accepte que des tokens de 3 caractères.
- Cible de latence : moins de 16 ms par frappe côté cœur, pour garder 60 fps, avec debounce de 0 à 50 ms et annulation de la requête précédente. Résultats limités à 50, classés par score simple (match exact > préfixe > flou, puis popularité locale ou historique de lecture).
- Construire l'index FTS en un seul lot après l'import puis lancer `optimize` est plus rapide que de le maintenir ligne par ligne. Les 240 s mesurées viennent probablement de l'indexation incrémentale ou de detail=full.

### Gaps
- Pas de benchmark sourcé FTS5 vs Tantivy vs fst sur mobile ou WASM.
- La version SQLite qui a ajouté `remove_diacritics` au trigram n'est pas confirmée (check-in trouvé, sans date de release).
- Je n'ai pas trouvé de source faisant autorité sur la normalisation arabe et turque pour SQLite FTS5 ; la liste ci-dessus est une inférence.

## Q4. EPG XMLTV : parsing en flux, mise en page pour une grille rapide, fenêtre de jours

### Takeaway
quick-xml en mode streaming (Reader avec buffer réutilisé), branché sur un décodeur gzip en flux, est le standard Rust. La grille doit lire une table de programmes indexée par (chaîne, début) et restreinte à une fenêtre (par exemple -1 j / +3 à 7 j), avec purge quotidienne.

### Cited Findings
- quick-xml : lecteur conçu en zéro copie, économe en mémoire grâce à la réutilisation de buffer. L'API streaming est recommandée pour les gros documents. L'auteur mesure ~50x plus vite que xml-rs sur son fichier, en précisant que les benchmarks dépendent de l'entrée. — [README quick-xml 0.39](https://docs.rs/crate/quick-xml/0.39.1/source/README.md)

### Inferences
- Pipeline : HTTP en flux → `flate2::read::GzDecoder` (ou décodeur async) → `quick_xml::Reader` avec `read_event_into(&mut buf)` et `buf.clear()` à chaque événement. Pas de DOM.
- Filtrer tôt :
  - ignorer les `<programme>` dont le canal n'est mappé à aucune chaîne de la liste ;
  - ignorer ceux hors fenêtre (stop < maintenant - 24 h, ou start > maintenant + N jours) ;
  - ne garder qu'une langue de titre/description, avec préférence pour la langue de l'interface.
- Schéma proposé :
  - `epg_channel(id INTEGER PK, xmltv_id TEXT UNIQUE)` ;
  - `epg_programme(channel_id, start INTEGER, stop INTEGER, title_id, desc_id NULL, PRIMARY KEY(channel_id, start)) WITHOUT ROWID`, avec start en minutes epoch (entier compact) ;
  - titres dédupliqués dans `epg_text(id, text)`, car les séries répètent les titres ;
  - descriptions éventuellement compressées (zstd avec dictionnaire) ou chargées à la demande.
  
  La grille d'une plage de 3 h pour 20 chaînes visibles revient à 20 range scans sur la clé primaire, en moins d'une ms chacun.
- Variante « buckets » : partition logique par jour (`day INTEGER` en tête de clé). La purge devient `DELETE WHERE day < today-1`, peu coûteuse, et le préchargement par jour devient simple. Sur WASM/TV, on peut aller plus loin : un blob binaire par (chaîne, jour) décodé côté Rust.
- Le passage 128 s → 36 s montre que le parse n'est plus le goulot. Le reste est surtout de l'écriture : la fenêtre de jours et la déduplication des textes réduisent directement ce temps et la taille de la base.

### Gaps
- Je n'ai trouvé aucun benchmark publié de quick-xml sur des fichiers XMLTV de plus de 100 Mo.
- Pas de source sur les fenêtres EPG utilisées par les lecteurs concurrents (IBO Pro, TiviMate).

## Q5. Ingestion en flux : JSON Xtream et M3U géants, parallélisme, back-pressure, refresh incrémental, exécution en arrière-plan selon l'OS

### Takeaway
Le design actuel (flux par blocs, diff par hash) est le bon. Les contraintes OS imposent un import « reprenable » et découpé en étapes idempotentes. Sur Android 15+, les services de premier plan dataSync sont limités à 6 h par 24 h et WorkManager est recommandé. Sur iOS 26, BGContinuedProcessingTask permet de finir un import lancé par l'utilisateur. Sur tvOS, aucune garantie équivalente n'est documentée.

### Cited Findings
- Android 15 (apps ciblant API 35+) : les services de premier plan `dataSync` et `mediaProcessing` sont limités à 6 h cumulées par 24 h. Au-delà, `Service.onTimeout()` est appelé et le service doit appeler `stopSelf()` en quelques secondes, sinon l'app crashe (RemoteServiceException). Redémarrer un dataSync lève `ForegroundServiceStartNotAllowedException` tant que l'utilisateur n'a pas ramené l'app au premier plan. Google recommande WorkManager à la place. — [Android FGS timeouts](https://developer.android.com/develop/background-work/services/fgs/timeout)
- iOS/iPadOS 26 : `BGContinuedProcessingTask`, une tâche qui démarre au premier plan et peut continuer en arrière-plan. Le système affiche la progression dans une Live Activity, et l'utilisateur peut annuler. Le système peut terminer la tâche en cas de contrainte de ressources et « prioritizes the termination of tasks that reflect minimal or no progress ». La progression doit être rapportée via `ProgressReporting`. — [Apple BGContinuedProcessingTask](https://developer.apple.com/tutorials/data/documentation/backgroundtasks/bgcontinuedprocessingtask.md) ; [WWDC25 session 227](https://developer.apple.com/videos/play/wwdc2025/227/)
- Retours développeurs : un cas de launch handler jamais appelé sur iOS 26 final, et un cas de pause quand l'appareil est verrouillé. — [Forum 801126](https://developer.apple.com/forums/thread/801126) ; [Forum 796138](https://developer.apple.com/forums/thread/796138)
- Le framework BackgroundTasks est disponible depuis tvOS 13. `BGProcessingTask` ne s'exécute que lorsque l'appareil est inactif et requiert le mode `processing` dans Info.plist. La disponibilité de BGContinuedProcessingTask n'est listée que pour iOS et iPadOS 26. — [Apple BackgroundTasks](https://developer.apple.com/documentation/backgroundtasks.md) ; [BGProcessingTask](https://developer.apple.com/documentation/backgroundtasks/bgprocessingtask.md)

### Inferences
- Pipeline Rust recommandé :
  - tâche réseau → canal borné (`tokio::sync::mpsc` ou `crossbeam` de capacité 4 à 8 blocs) → parseur → canal borné → un seul écrivain SQLite. Le canal borné fournit la back-pressure. Un seul écrivain évite la contention, puisque SQLite sérialise de toute façon les écritures.
  - Le parallélisme utile se limite à parser et normaliser sur 2 threads au plus sur bas de gamme. On ne parallélise pas l'écriture.
  - JSON Xtream : un tableau géant d'objets. Utiliser un désérialiseur incrémental qui itère les éléments du tableau un par un (par exemple un visiteur serde `SeqAccess` sur `serde_json::Deserializer::from_reader`, ou un lecteur en flux comme struson). simd-json exige le document entier en mémoire et ne convient donc pas au flux sur un appareil à 1 Go.
- Idempotence et reprise : écrire dans des tables `staging_*` avec un `import_generation`, puis basculer atomiquement (`UPDATE meta SET active_gen=…`) et nettoyer l'ancienne génération en tâche basse priorité. Un checkpoint par catégorie Xtream (`get_live_streams&category_id=X`) permet la reprise après un kill par l'OS.
- Refresh : hash 64 bits (xxh3) des champs significatifs par item. Ne réécrire que les lignes changées, et propager les suppressions par génération. Le refresh devient proportionnel aux changements, pas au catalogue.
- Par OS :
  - Android : import initial au premier plan avec un FGS dataSync (bien sous 6 h), refresh périodique via WorkManager (contraintes réseau et batterie).
  - iOS : import lancé par l'utilisateur via BGContinuedProcessingTask avec progression réelle (octets ou items), refresh via BGAppRefresh/BGProcessingTask.
  - tvOS : supposer que l'import doit finir app ouverte, d'où l'intérêt d'un écran d'import progressif où le live est utilisable avant les VOD.
  - Tizen/webOS : supposer aucun travail en fond ; voir Q6.
- Ordre d'import « utile d'abord » : live (petit, utilisé tout de suite), puis EPG du jour, puis VOD/séries, puis classification et FTS. L'app est utilisable en quelques secondes ; le reste s'enrichit progressivement.

### Gaps
- Limites de travail en arrière-plan sur Samsung Tizen et LG webOS non vérifiées (comportement multitâche et suspension des web apps).
- Comportement réel de BGContinuedProcessingTask sur iPhone pour des tâches réseau et CPU de plusieurs minutes : seulement des retours de forum.
- Pas de benchmark sourcé simd-json vs serde_json en flux sur ARM bas de gamme.

## Q6. WebAssembly sur Smart TV : SQLite WASM + OPFS, versions Chromium par année, threads/SIMD, quotas

### Takeaway
Les moteurs TV récents sont du Chromium moderne : Samsung 2025 = M120, 2026 = M130 ; LG webOS 25 = Chromium 120, webOS 26 = Chromium 132. Cela suffit pour WASM et pour le VFS SQLite `opfs-sahpool`, qui n'exige ni COOP/COEP ni SharedArrayBuffer. Le parc 2020-2023 (M69-M94) rend un repli nécessaire (IndexedDB, ou données en mémoire réduites).

### Cited Findings
- Samsung, moteur web par année TV : 2017 M47, 2018 M56, 2019 M63, 2020 M69, 2021 M76, 2022 M85, 2023 M94, 2024 M108, 2025 (Tizen 9.0) M120, 2026 (Tizen 10.0) M130. — [Samsung Web Engine Specifications](https://developer.samsung.com/smarttv/develop/specifications/web-engine-specifications.html)
- Samsung : « Samsung smart devices support WebAssembly from Tizen 5.5 (2020 models) onwards. » La page ne dit rien sur les threads, le SIMD ou les limites mémoire. Samsung fournit un « Samsung Emscripten SDK » et un Tizen WASM Player. — [Samsung WebAssembly](https://developer.samsung.com/smarttv/develop/extension-libraries/webassembly/webassembly.html) ; [Tizen WASM Player](https://developer.samsung.com/onlinedocs/tv/tizen_wasm_player/index.html)
- LG webOS, moteur par version de plateforme : 2014 WebKit 537.41, 2015 WebKit 538.2, 3.x (2016-17) Chromium 38, 4.x (2018-19) 53, 5.x (2020) 68, 6.x (2021) 79, webOS 22 87, 23 94, 24 108, 25 Chromium 120, 26 Chromium 132. Le cache du moteur n'est pas réutilisé après fermeture de l'app. Les cookies ne marchent que pour les apps hébergées, pas pour les apps packagées en `file://`. — [LG webOS Web API and Web Engine](https://webostv.developer.lge.com/develop/specifications/web-api-and-web-engine)
- Attention : l'année LG désigne la version de plateforme, pas l'année du modèle de TV. Un modèle 2021 peut tourner sous webOS 4. — [Forum webOS](https://forum.webostv.developer.lge.com/t/are-the-documented-model-year-web-os-version-couplings-reliable/8552)
- SQLite WASM officiel, VFS de persistance :
  - `opfs` : Worker + SharedArrayBuffer, donc COOP/COEP obligatoires ; gère la concurrence multi-onglets.
  - `opfs-sahpool` : sans COOP/COEP, « easily the highest OPFS performance », mais une seule connexion.
  - `opfs-wl` (3.53.0) : Web Locks, nécessite `Atomics.waitAsync()`.
  - OPFS n'est pas disponible sur le thread principal.
  - Navigateurs : Chromium depuis ~mi-2022 (les API sync access handle ont changé en v108, nov. 2022), Firefox 111+, Safari 16.4+ ; sahpool sur les navigateurs sortis depuis mars 2023.
  - `kvvfs` (localStorage) est limité à ~5 Mo.
  
  — [sqlite.org/wasm persistence](https://sqlite.org/wasm/doc/trunk/persistence.md)
- PowerSync (janv. 2025) : OPFS surpasse IndexedDB, surtout au-delà de 100k lignes. wa-sqlite IDBBatchAtomicVFS restait le défaut ; OPFSCoopSyncVFS est recommandé pour le multi-onglets. — [PowerSync, SQLite persistence on the web](https://powersync.com/blog/sqlite-persistence-on-the-web) ; [PR powersync-js #418](https://github.com/powersync-ja/powersync-js/pull/418)
- Une version ancienne (2023) rapporte des pertes de 2 à 5x pour les VFS asynchrones [ANCIEN]. Un témoignage anecdotique non vérifié signale plus de corruptions avec OPFS qu'en natif. — [PowerSync 2023](https://powersync.com/blog/exploring-sqlite-implementations-for-web.md) ; [RxDB comparatif](https://rxdb.info/articles/localstorage-indexeddb-cookies-opfs-sqlite-wasm.md)
- Prime Video fait tourner son UI Rust/WASM sur des appareils salon. Une couverture secondaire cite ~7,5 Mo de mémoire pour la VM WASM et un module d'environ 150 Ko. — [QCon SF 2024](https://qconsf.com/presentation/nov2024/rebuilding-prime-video-ui-rust-and-webassembly) ; [iThome (secondaire)](https://www.ithome.com.tw/news/149144)

### Inferences
- Les TV 2024+ (M108+) supportent probablement `FileSystemSyncAccessHandle` en Worker. Les TV 2025+ (M120+) sont donc la cible principale pour rusqlite→WASM + VFS OPFS. Comme c'est une app à une seule « fenêtre », `opfs-sahpool`, mono-connexion et sans COOP/COEP, convient parfaitement.
- Point à vérifier en priorité : la disponibilité d'OPFS pour les apps packagées (`file://` ou origine `app://` sur webOS/Tizen). OPFS est lié à l'origine, et la note LG sur les cookies en file scheme suggère des différences de comportement.
- Compiler rusqlite en `wasm32-unknown-unknown` avec un VFS OPFS n'est pas trivial : sqlite-wasm officiel et wa-sqlite sont des builds Emscripten. Deux options :
  - (a) cœur Rust en WASM pour le parsing, la normalisation et la FST, avec le stockage délégué via FFI JS à sqlite-wasm (sahpool) ;
  - (b) un crate Rust intégrant SQLite compilé pour WASM avec VFS OPFS. À évaluer.
  
  La cible WASM de la série 0.31 d'uniffi-bindgen-react-native pourrait unifier l'API TS.
- Sur les TV 2020-2023 (M69-M94), où OPFS sync est absent ou incertain : repli sur IndexedDB (VFS batch-atomic) ou index en mémoire compact (FST + tableaux plats) reconstruits depuis un cache. La rapidité du refresh par diff devient alors critique.
- Threads et SIMD WASM : inutile de compter sur les threads, puisqu'ils exigent SharedArrayBuffer et COOP/COEP. Concevoir l'import mono-thread dans un Worker, avec découpage en tranches courtes pour ne pas bloquer.

### Gaps
- Pas de source officielle sur le support de WASM SIMD, des threads WASM, de SharedArrayBuffer ou d'OPFS sur Tizen et webOS par année. Les docs Samsung et LG ne les mentionnent pas ; il faut tester sur la TV Samsung disponible.
- Quotas de stockage (StorageManager.estimate) sur TV non documentés. La ligne « Quota Management API » existe chez Samsung, mais sans valeurs.
- Comportement d'OPFS pour les apps packagées Tizen/webOS non documenté.

## Q7. Données façonnées pour l'UI : vues précalculées, pagination, couche réactive

### Takeaway
Pour un démarrage et une navigation instantanés, le cœur doit servir des lignes prêtes à afficher, déjà triées et dédupliquées. Il faut une pagination par clé (keyset) plutôt qu'OFFSET, et des notifications de changement grossières (par « table ou rail modifié ») poussées de Rust vers JS.

### Cited Findings
- `PRAGMA optimize` doit être exécuté après création d'index et périodiquement sur les connexions longues, pour garder de bons plans de requête. — [SQLite PRAGMA](https://www.sqlite.org/pragma.html)
- Element X n'implémente volontairement que Sliding Sync, c'est-à-dire des listes fenêtrées calculées et poussées par le SDK Rust vers l'UI. — [Matrix 2.0, 2023, ANCIEN](https://matrix.org/blog/2023/09/matrix-2-0/)
- Prime Video a unifié logique et UI dans Rust/WASM avec un ECS qui sépare données UI et comportement. — [QCon SF 2024](https://qconsf.com/presentation/nov2024/rebuilding-prime-video-ui-rust-and-webassembly)

### Inferences
- Tables matérialisées recalculées en fin d'import ou de refresh, dans la même transaction de bascule de génération :
  - `rail_home(rail_id, pos, item_id, title, poster_url, badge)` : « Récents », « Continuer », top par catégorie, 20 à 40 items par rail ;
  - `category_counts` ;
  - `channel_now_next(channel_id, now_title, now_end, next_title)`, rafraîchie chaque minute à partir de l'EPG ;
  - un « snapshot de démarrage » : un blob binaire (bincode ou postcard, compressé LZ4) contenant tout le nécessaire pour peindre l'écran d'accueil, lu en un seul appel FFI au lancement, avant même d'ouvrir les requêtes lourdes. Cela répond directement à la lenteur au démarrage.
- Pagination keyset : `WHERE (sort_key, id) > (?, ?) ORDER BY sort_key, id LIMIT 50` avec un index couvrant `(category_id, sort_key, id)`. Le temps est constant quelle que soit la profondeur, contrairement à OFFSET. Côté RN : listes virtualisées (FlashList/Legend List), lignes compactes, pages de 50 et préchargement de la page suivante.
- Couche réactive : le cœur Rust tient un compteur de version par « domaine » (live, vod, series, epg, favoris) et émet un événement via callback UniFFI Rust→TS (supporté selon la doc). L'UI ré-interroge seulement la page visible. Éviter `sqlite3_update_hook` ligne à ligne pendant l'import (trop d'événements) : n'émettre qu'à la bascule de génération ou par lots.
- RAM : 480 Mo au repos suggère que des données sont gardées en mémoire côté JS (listes complètes) ou que le cache SQLite n'est pas plafonné. Viser moins de 150 Mo en ne transférant jamais plus d'une page de données vers JS.

### Gaps
- Pas de source sur les budgets de latence précis des concurrents IPTV.
- Pas de benchmark publié sur le coût d'un callback UniFFI Rust→JS à haute fréquence.
