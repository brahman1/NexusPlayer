# Frameworks UI pour une app TV + mobile fluide (2026-2027)

Périmètre : choisir la couche UI de NexusPlayer (lecteur IPTV, listes Xtream/M3U fournies par l'utilisateur) pour une app fluide sur TV (télécommande / D-pad) et téléphones d'ici 2027. Recherche faite le 9 déc. 2026. Toutes les sources datent de 2025-2026, sauf mention contraire. Les affirmations des éditeurs sont signalées comme telles.

## 1. État de React Native en 2026 (New Architecture, Hermes V1, TV, Vega)

### Takeaway
En 2026, RN fonctionne uniquement en New Architecture. Hermes V1 est le moteur par défaut depuis RN 0.84 (février 2026). Amazon a fait de RN le runtime officiel de Vega OS, désormais en RN 0.83 avec Hermes V1 et React 19. Le compilateur AOT « Static Hermes » n'est toujours pas livré dans RN. Le rendu côté RN est donc solide. La fluidité sur TV d'entrée de gamme dépend surtout de la discipline de l'app : re-renders, listes, mémoire.

### Cited Findings
- RN 0.82 (8 oct. 2025, « A New Era ») : Hermes V1 n'inclut pas encore la compilation JS→natif (ex-« Static Hermes ») ni le JIT, toujours en test chez Meta. — [reactnative.dev 0.82](https://reactnative.dev/blog/2025/10/08/react-native-0.82)
- RN 0.84 (11 fév. 2026) : Hermes V1 devient le moteur par défaut sur iOS et Android, sans migration pour les apps déjà sous Hermes. Binaires iOS précompilés par défaut, suppression supplémentaire de code Legacy Architecture, Node ≥ 22.11. — [reactnative.dev 0.84](https://reactnative.dev/blog/2026/02/11/react-native-0.84) ; [annonce @reactnative](https://x.com/reactnative/status/2021647869384773677) ; [reactnative.com](https://www.reactnative.com/react-native-v0-84-released)
- Chiffres Hermes V1 annoncés avant la sortie par Callstack (pas un benchmark indépendant) : démarrage 2-8 % plus rapide, runtime « 40%+ » plus rapide. — [M. Pierzchała sur X](https://x.com/thymikee/status/2011522112700432495)
- Mesure Expensify citée par Amazon, prise sur un Android d'entrée de gamme (notes RN 0.82) : chargement du bundle 3,2 % plus rapide, TTI 7,6 % plus rapide avec Hermes V1. — [Amazon, RN 0.83 for Vega OS (27 oct. 2026)](https://developer.amazon.com/apps-and-games/blogs/2026/10/react-native-for-vega-os)
- Static Hermes : l'outil `shermes` existe dans le dépôt Hermes, mais rien d'officiel n'indique en 2026 un chemin de build RN supporté. Les talks Meta de 2026 portent sur la compilation d'un outil CLI. Des blogs tiers affirment le contraire sans preuve. — [README Hermes static_h](https://raw.githubusercontent.com/meta/hermes/static_h/README.md) ; [talk T. Mikov](https://speakerdeck.com/tmikov2023/compiling-a-real-world-cli-tool-to-native-with-static-hermes)
- Expo SDK 55 (RN 0.83) : New Architecture uniquement, l'option `newArchEnabled` est supprimée. Hermes V1 y était en opt-in, avec des « régressions connues de mémoire et de démarrage en dev ». Expo prévoyait de l'activer par défaut en SDK 56. — [Expo SDK 55 changelog](https://expo.dev/changelog/sdk-55)
- Calendrier Expo : SDK 56 le 21 mai 2026, SDK 57 le 30 juin 2026. — [expo.dev/sdk](https://expo.dev/sdk) ; [SDK 56 changelog](https://expo.dev/changelog/sdk-56)
- TV avec Expo : le plugin `@react-native-tvos/config-tv` (variable `EXPO_TV=1`) bascule le projet en mode TV. La version de react-native-tvos suit le SDK Expo. Depuis SDK 56, mettre à jour le SDK met aussi à jour la dépendance TV. FlashList figure dans les modules supportés sur TV. — [Expo, Building for TV](https://docs.expo.dev/guides/building-for-tv) ; [blog Expo TV](https://expo.dev/blog/how-to-build-tv-apps)
- Le fork react-native-tvos (Apple TV + Android TV) est maintenu au rythme des versions RN. La branche 0.86 est publiée (0.86.0-2). — [README react-native-tvos 0.86](https://unpkg.com/react-native-tvos@0.86.0-2/README.md) ; [GitHub](https://github.com/react-native-tvos/react-native-tvos/)
- FlashList v2 fonctionne uniquement en New Architecture. Shopify annonce « jusqu'à 50 % » de zone blanche en moins au scroll par rapport à la v1 (benchmark de l'éditeur). — [Shopify Engineering, FlashList v2](https://shopify.engineering/flashlist-v2) ; [GitHub flash-list](https://github.com/shopify/flash-list)
- Legend List : un guide tiers affirme qu'elle consomme moins de CPU et de mémoire que FlashList, sans préciser l'appareil ni le protocole. Non vérifié. — [reactnativerelay (secondaire)](https://reactnativerelay.com/article/ultimate-guide-react-native-performance-optimization-2026)
- Sur TV, FlatList peut bloquer le thread JS avec de gros pics CPU. FlashList les réduit nettement (retour Theodo / RNTV). — [Theodo rntv-blog](https://github.com/Theodo-UK/rntv-blog/blob/main/data/blog/improve-tv-performance-with-virtualized-lists.mdx)
- **Vega OS (Fire TV)** : RN et les bibliothèques web sont livrés dans l'OS, pas dans chaque app. Le code natif de RN et de nombreuses dépendances courantes est précompilé dans le système, ce qui donne des apps plus petites. Software Mansion est partenaire d'Amazon. — [Amazon, annonce Vega](https://developer.amazon.com/apps-and-games/blogs/2025/09/announcing-vega-os) ; [Software Mansion x Amazon](https://swmansion.com/blog/amazon-x-software-mansion-powering-vega-os-with-react-native-75c4cf522fd7/)
- Vega SDK 0.24 / « Vega 2.0 » : passage de RN 0.72 à 0.83, React 19, React Compiler (plugin Babel à activer, pas actif par défaut), Hermes V1 (AOT + spécialisation de types), Yoga 3 (boxShadow, outline, filter, utiles pour l'état focus). Disponibles en versions compatibles : Reanimated 4, Gesture Handler, Screens, SVG, Lottie, Fast Image, expo-image, expo-file-system. Les apps en 0.72 continuent de fonctionner jusqu'en 2027. Vega était déjà en New Architecture. — [Amazon, RN 0.83 for Vega OS](https://developer.amazon.com/apps-and-games/blogs/2026/10/react-native-for-vega-os) ; [annonce Vega 2.0](https://community.amazondeveloper.com/t/vega-2-0-launching/29849)
- KPI Vega vérifiés par l'outillage Amazon : temps jusqu'à la première image (TTFF), temps jusqu'à l'affichage complet (TTFD), fluidité UI, latence des touches. Amazon recommande de mesurer en build release sur une vraie Fire TV Stick, pas sur le Vega Virtual Device. — [Amazon, RN 0.83 for Vega OS](https://developer.amazon.com/apps-and-games/blogs/2026/10/react-native-for-vega-os)
- FAQ Vega : une forte consommation mémoire ralentit l'app, car le thread JS passe plus de temps en GC. Les bonnes pratiques recommandent `memo`, un `useCallback` mesuré et le profiler React DevTools. — [Vega FAQ 0.24](https://developer.amazon.com/docs/vega/0.24/faq) ; [Vega best practices](https://developer.amazon.com/docs/vega/latest/best_practices.html)
- Sur une Fire TV Stick HD, un test de développeur Amazon mesure environ 1 000 ms de gain moyen avec la New Architecture, et environ 500 ms sur un émulateur TV 1080p. Test isolé, pas une migration en production. — [dev.to amazonappdev](https://dev.to/amazonappdev/how-does-react-natives-new-architecture-affect-performance-1dkf)
- Des critiques visent les performances des appareils Vega côté utilisateurs (source d'agrégation, prudence). — [BigGo News](https://biggo.com/news/202510040732_Amazon_Vega_OS_Developer_Skepticism) ; [iReplay, ressources limitées de la Fire TV Select](https://ireplay.tv/blog/amazon-vega-os-vegaos-fire-tv-select-4k-limited-resources-constrained-android-linux-challenges-and-performance/)
- **Limite clé sur boîtier 1 Go** : Google fixe un plafond de 280 Mo de mémoire totale (Anon+Swap + Graphics + File) sur les appareils TV low-RAM de 1 Go. Dans ce total : moins de 160 Mo en Anon+Swap et 30-40 Mo en Graphics. Le guide recommande aussi d'éviter les rendus intermédiaires et de ne pas composer les images sur l'appareil. — [Android TV, Optimize memory](https://developer.android.com/training/tv/playback/memory)

### Inferences
- NexusPlayer mesure environ 480 Mo au repos sur l'émulateur Android TV, soit 1,7 fois le plafond Google de 280 Mo pour 1 Go. Ce chiffre de l'émulateur reste à confirmer en build release sur appareil réel. À ce niveau, le principal risque de fluidité sur boîtier d'entrée de gamme est la mémoire (GC, processus tués), pas le framework.
- Vega impose RN (ou le web) : quitter RN, c'est perdre la voie native vers les nouvelles Fire TV. C'est l'argument le plus fort pour rester sur RN.
- Les gains Hermes V1 mesurés de façon indépendante sont modestes (quelques %). Le React Compiler et des listes virtualisées bien réglées pèsent davantage sur les écrans de grilles TV (Amazon le montre sur ses exemples de tuiles).

### Gaps
- Je n'ai trouvé aucune note officielle propre à react-native-tvos 0.83-0.86 sur la performance TV.
- Je n'ai trouvé aucun benchmark indépendant FlashList v2 contre Legend List sur Android TV d'entrée de gamme.
- Je n'ai pas trouvé de source primaire 2026 sur Reanimated 4 et les worklets sur TV, ni sur l'impact mesuré des Nitro Modules (non recherchés en détail faute de budget).
- Je n'ai pas pu vérifier si le React Compiler est activé par défaut dans Expo SDK 56/57.

## 2. Flutter en 2026 (Impeller, TV, mémoire)

### Takeaway
Flutter rend par son propre moteur (Impeller, Vulkan avec repli OpenGL). Il est officiellement soutenu sur TV par Samsung (Tizen) et LG (webOS). Il tourne sur Android TV comme une app Android, sans composants TV officiels. Il ne supporte pas tvOS. Les preuves de performance sur TV viennent surtout des fabricants.

### Cited Findings
- Impeller est activé par défaut sur Android API 29+. Sans Vulkan ou sous Android plus ancien, le repli se fait vers l'ancien renderer OpenGL. — [docs.flutter.dev Impeller](https://docs.flutter.dev/perf/impeller)
- Impeller exige Vulkan ≥ 1.1. Android 9 et antérieur utilisent toujours OpenGL. Les appareils neufs sans Vulkan sont les configurations à noyau 64 bits et espace utilisateur 32 bits (armv7l) et les appareils contraints en RAM, typiques des boîtiers TV d'entrée de gamme. — [Impeller docs android.md](https://flutter.googlesource.com/mirrors/engine/+/refs/heads/main/impeller/docs/android.md)
- Un article tiers affirme que Skia aurait disparu sur Android 10+ avec Flutter 3.44, ce qui contredit la doc officielle. Non confirmé. — [levelup.gitconnected (secondaire)](https://levelup.gitconnected.com/flutter-just-removed-skia-from-every-modern-android-device-impeller-vulkan-is-now-mandatory-b52de5038587)
- Samsung : Flutter est supporté sur les TV Tizen depuis Tizen 6.0. La toolchain TV 2026 passe à GCC 14.2.0, et les apps doivent être compilées avec le SDK 2026. — [Samsung Developer, Flutter](https://developer.samsung.com/smarttv/develop/native/flutter.html)
- LG a adopté Flutter pour webOS. Son app EPG réécrite en Flutter démarrerait près de deux fois plus vite avec moins de mémoire. Ce chiffre vient d'un blog LG rapporté par Medium, non vérifié à la source. Des critiques signalent des problèmes sur le matériel peu puissant. — [Medium, LG webOS](https://medium.com/easy-flutter/flutter-on-the-big-screen-how-lg-is-bringing-flutter-to-webos-tvs-360664b369c3) ; [analyse critique](https://ambeego.substack.com/p/lg-chooses-flutter-for-webos-smart)
- tvOS : pas de support officiel, seulement des moteurs personnalisés de la communauté (article ancien, maintenance incertaine). — [Flutter for Apple TV (communauté)](https://medium.com/flutter-community/flutter-for-apple-tv-756fcd5e8113)
- Plaidoyer pro-Flutter pour la TV (opinion d'un développeur) — [dinkomarinac.dev](https://dinkomarinac.dev/blog/flutter-vs-native-why-flutter-wins-for-tv-app-development/) ; [Rebel App Studio](https://rebelappstudio.com/from-phones-to-tvs-flutters-next-big-screen-moment)

### Inferences
- Flutter est le seul framework mobile multiplateforme soutenu officiellement par Samsung et par LG sur leurs TV. C'est un atout réel pour Tizen et webOS.
- En revanche, il ne couvre ni Apple TV ni Vega OS (Vega accepte RN ou web). Passer à Flutter obligerait à garder une seconde pile pour Fire TV Vega et tvOS, et à réécrire toute l'UI TypeScript.
- Sur les boîtiers Android TV d'entrée de gamme (armv7l, peu de RAM), Flutter retombe sur OpenGL, donc hors du chemin Impeller/Vulkan optimisé.

### Gaps
- Je n'ai trouvé aucun chiffre fiable sur la mémoire Flutter pour un appareil de 1 Go, ni sur la taille binaire 2026 (non trouvé dans le budget de recherche).
- Je n'ai trouvé aucun benchmark indépendant Flutter contre RN sur boîtier TV.

## 3. Kotlin Multiplatform / Compose Multiplatform, Compose for TV, SwiftUI

### Takeaway
Compose Multiplatform est stable sur iOS depuis mai 2025. Compose for TV (`tv-material`) est stable, et ses listes TV spécifiques ont été abandonnées au profit des LazyRow/LazyColumn standard, qui gèrent le focus depuis Foundation 1.7. Aucune de ces options ne couvre Tizen, webOS ou Vega.

### Cited Findings
- Compose Multiplatform 1.8.0 (mai 2025) déclare iOS stable et prêt pour la production. Selon un sondage JetBrains (donnée éditeur), plus de 96 % des équipes ne signalent pas de problème de performance majeur. — [JetBrains blog 1.8.0](https://blog.jetbrains.com/kotlin/2025/05/compose-multiplatform-1-8-0-released-compose-multiplatform-for-ios-is-stable-and-production-ready/)
- Compose Multiplatform 1.11.0 (mai 2026) améliore iOS et le web, avec une saisie de texte native iOS en opt-in. — [JetBrains blog 1.11.0](https://blog.jetbrains.com/kotlin/2026/05/compose-multiplatform-1-11-0)
- `androidx.tv:tv-material` est stable (1.0.0, puis 1.1.0). Les lazy layouts de `tv-foundation` sont dépréciés puis retirés au profit de LazyRow et LazyColumn (Compose Foundation ≥ 1.7), qui intègrent le positionnement du focus. — [Compose for TV releases](https://developer.android.com/jetpack/androidx/releases/tv) ; [Listes TV](https://developer.android.com/training/tv/playback/compose/lists) ; [Medium Android Developers (2024)](https://medium.com/androiddevelopers/migrating-compose-for-tv-from-alpha-to-stable-b0074d6fd350)

### Inferences
- Pour Android TV et Google TV, Compose natif est le choix « première classe » de Google. C'est une option crédible pour des écrans natifs isolés (lecteur, guide EPG) dans une approche hybride.
- KMP et Compose Multiplatform couvriraient Android et iOS, mais ni Tizen, ni webOS, ni Vega. Pour la cible de NexusPlayer, ce n'est pas une alternative complète à RN.

### Gaps
- Je n'ai pas trouvé si Compose Multiplatform supporte tvOS en 2026.
- Je n'ai pas trouvé de benchmark 2025-2026 sur les performances de SwiftUI sous tvOS (non couvert dans le budget).

## 4. Lynx, Lightning 3 / Blits, web (Tizen, webOS)

### Takeaway
Lynx ne vise pas encore la TV. Lightning 3 et Blits (rendu WebGL) sont conçus pour les boîtiers web contraints, mais les preuves indépendantes sur Lightning 3 sont minces, voire négatives. Sur Tizen, une étude de cas montre qu'une app RN (pas React Native Web) a fait mieux qu'une tentative en React Native Web.

### Cited Findings
- Lynx 3.7 (16 avr. 2026) ajoute le support desktop macOS et Windows. HarmonyOS est officiel. Lynx 4.0 est sorti le 8 juin 2026. Aucune sortie TV officielle : en 2025, l'intention d'aller vers la TV était seulement « déclarée ». — [Lynx 3.7](https://lynxjs.org/blog/lynx-3-7) ; [Roadmap 2026](https://lynxjs.org/blog/lynx-open-source-roadmap-2026) ; [InfoQ 2025](https://www.infoq.com/news/2025/03/tiktok-lynx-cross-platform-apps)
- Lightning se dit conçu pour les set-top boxes à mémoire contrainte (documentation de l'ère Lightning 2). — [Comcast, Lightning for Xfinity](https://docs.developer.comcast.com/docs/lightning-for-xfinity)
- Test indépendant de Lightning 3 beta v20 sur Raspberry Pi 3, matériel proche d'une TV d'entrée de gamme : environ 30 FPS en moyenne sur une UI TV représentative. L'auteur promeut une intégration SolidJS concurrente de Blits. — [Lightning 3: Solid & Blits in the real world](https://javascript.plainenglish.io/lightning-3-solid-blits-performance-in-the-real-world-c4dd6cb146ba) ; [renderer](https://github.com/lightning-js/renderer)
- Étude de cas Callstack (2025) : l'app Samsung Tizen d'une plateforme de streaming mondiale a été reconstruite en RN, au sein d'une base RN partagée couvrant tvOS, Fire TV, Tizen, LG et Vizio. Résultat : TTI de 15,27 s à 10,9 s (−28,6 %) par rapport à l'app RN héritée, avec un FocusManager maison. La tentative précédente en React Native Web dépassait 20 s de chargement. — [Callstack case study Samsung TV](https://www.callstack.com/case-studies/launching-samsung-tv-app-for-global-streaming-platform)

### Inferences
- Pour Tizen et webOS, il existe au moins une preuve de production : une base RN TV partagée peut atteindre ces plateformes. Un TTI de 10,9 s reste toutefois lent, ce qui confirme que Tizen exige un travail dédié de démarrage.
- Lightning ou Blits n'aurait de sens que comme UI web séparée pour Tizen et webOS. Les données 2025 ne prouvent pas qu'ils font mieux.

### Gaps
- L'étude Callstack ne précise pas la technique exacte utilisée sur Tizen et webOS (renderer, fork). Je n'ai trouvé aucune mesure de mémoire ou de FPS.
- Tauri et le web générique sur TV n'ont pas été couverts (budget).

## 5. Benchmarks et retours de migration (2023-2026)

### Takeaway
Je n'ai trouvé aucun benchmark indépendant comparant RN, Flutter, Compose et Lightning sur le même boîtier TV d'entrée de gamme. Les retours de migration récents de l'industrie du streaming vont vers RN (Zattoo, client Callstack), pas dans le sens inverse.

### Cited Findings
- Zattoo (juin 2026) est passé d'apps natives séparées (Android, Apple, smart TV web, STB, web) à une base RN partagée. Déclencheur : Vega OS, où Amazon présente RN comme voie principale. La télémétrie montre plus de 800 types d'appareils Android TV, une fragmentation bien plus forte que sur tvOS ou Fire OS. Zattoo a optimisé le guide TV à partir des données de production. Il a gardé une expertise native pour la lecture, le SSO, l'intégration OS et la télécommande/focus. — [Callstack, Lessons from Zattoo](https://www.callstack.com/blog/ai-assisted-react-native-migration-for-tv-lessons-from-zattoo)
- Le client Callstack de l'étude Samsung couvre plus de 10 plateformes avec une base RN commune (voir section 4). — [Callstack case study](https://www.callstack.com/case-studies/launching-samsung-tv-app-for-global-streaming-platform)
- Sur TV, les problèmes de performance viennent souvent d'une combinaison de facteurs plutôt que du seul choix de framework. Il faut profiler sur les appareils réels. — [To The New, LightningJS vs React](https://www.tothenew.com/blog/lightningjs-vs-react-building-faster-smoother-smart-tv-apps/)

### Inferences
- Les preuves disponibles mesurent des gains RN contre RN (New Architecture, Hermes, listes), pas RN contre d'autres frameworks. Aucune donnée solide ne montre qu'une réécriture vers Flutter ou un autre framework rendrait une app TV plus fluide sur boîtier d'entrée de gamme.

### Gaps
- Je n'ai trouvé aucune migration documentée 2023-2026 de RN vers Flutter, ou de Flutter vers RN, chez un acteur TV ou streaming.
- Je n'ai trouvé aucun benchmark indépendant de démarrage, de temps de frame ou de mémoire entre frameworks sur Fire TV ou Android TV d'entrée de gamme.

## 6. Pour NexusPlayer : rester sur RN, hybride ou réécriture ?

### Takeaway
Les preuves soutiennent le maintien de RN (Expo + react-native-tvos) comme couche UI principale. Elles soutiennent aussi du natif ciblé là où l'industrie le garde déjà : lecture, intégrations OS, focus. Une réécriture ne repose sur aucune preuve mesurée et ferait perdre Vega OS.

### Cited Findings
- Vega OS (nouvelles Fire TV) accepte uniquement RN ou le web, avec RN intégré à l'OS. — [Amazon Vega](https://developer.amazon.com/apps-and-games/blogs/2025/09/announcing-vega-os) ; [Software Mansion](https://swmansion.com/blog/amazon-x-software-mansion-powering-vega-os-with-react-native-75c4cf522fd7/)
- Zattoo, en RN, garde du natif pour la lecture, le SSO, l'intégration OS et la télécommande/focus. — [Callstack Zattoo](https://www.callstack.com/blog/ai-assisted-react-native-migration-for-tv-lessons-from-zattoo)
- Le React Compiler limite les re-renders aux tuiles qui changent de focus sur les grilles TV. — [Amazon RN 0.83 for Vega](https://developer.amazon.com/apps-and-games/blogs/2026/10/react-native-for-vega-os)
- Budget mémoire de 280 Mo sur TV 1 Go — [Android TV memory](https://developer.android.com/training/tv/playback/memory)

### Inferences
- Leviers RN appuyés par les sources : activer le React Compiler ; FlashList v2 (ou Legend List après mesure) pour toutes les grilles et l'EPG ; mesurer en release sur une vraie Fire TV Stick avec les KPI Amazon (TTFF, TTFD, fluidité, latence des touches) ; ramener la mémoire vers le budget de 280 Mo (images pré-composées côté serveur ou Rust, placeholders couleur, pas de rendu intermédiaire) ; garder les données lourdes (parsing, FTS, EPG) dans le cœur Rust, hors du tas JS, pour réduire le GC.
- La lenteur iOS observée (346 s avant que la recherche soit prête au premier import, UI lente pendant l'import) vient du traitement des données en JS, pas du framework UI. Porter le cœur Rust sur iOS traite la cause directement. Changer d'UI ne la traiterait pas.
- Hybride raisonnable : lecteur natif (déjà le cas avec expo-video et VLC) et, si la mesure le justifie, une grille EPG native (Compose sur Android TV, UIKit/SwiftUI sur tvOS) exposée via Nitro ou des modules Expo. C'est le modèle Zattoo.
- Tizen et webOS restent le point faible quel que soit le choix : RN a une preuve de production (Callstack), Flutter a le soutien officiel des fabricants. À trancher par un PoC mesuré sur une vraie TV Samsung, seul appareil TV disponible.

### Gaps
- Aucune source ne donne une méthode reconnue pour amener une app RN TV sous 280 Mo. À établir par profilage.
- Je n'ai trouvé aucune comparaison publiée du coût et des gains d'une architecture hybride avec écrans natifs face au tout-RN sur TV.
