# Architecture technique des grandes apps TV/streaming : fluidité, budgets de performance, techniques (2023-2027)

Notes de recherche réunies le 9 déc. 2026. Les sources antérieures à 2022 sont marquées **[ANCIEN]**. Les inférences sont séparées des faits sourcés.

---

## 1. Comment les grandes apps sont construites (pile de rendu et raisons)

### Takeaway
Les leaders du salon (Netflix, Prime Video, Disney+) utilisent tous le même schéma : un hôte natif mince en C/C++ sur l'appareil, plus une couche applicative téléchargeable. Prime Video et Disney+ ont sorti le travail lourd (layout, focus, rendu, logique) de JavaScript vers Rust compilé en WebAssembly, parce que JS sur les appareils faibles ruinait la latence d'entrée. Dans le monde « React », Plex (2025) et Amazon (Vega OS) ont choisi React Native pour la TV et le mobile, et Lightning (WebGL, sans DOM) sert pour les décodeurs des opérateurs (Comcast, Sky).

### Cited Findings
**Prime Video (Rust + WebAssembly)**
- Prime Video tourne sur plus de 8 000 types d'appareils : consoles, TV, décodeurs, clés HDMI. Un moteur C++ est installé sur l'appareil, et un composant téléchargé à chaque lancement porte l'essentiel du code. Une mise en production est possible toutes les quelques heures. — [Amazon Science, A. Ene, 27 janv. 2022](https://www.amazon.science/blog/how-prime-video-updates-its-app-for-more-than-8-000-device-types)
- Architecture d'origine : la couche C++ contenait une VM JavaScript, l'entrée, le pipeline média, le réseau, le décodage d'images et les événements de fenêtre. Scène, animation, rendu, layout et gestion des ressources tournaient en JS. Seuls ces systèmes bas niveau sont passés en Wasm d'abord, les équipes applicatives restant en JS. Les VM JS et Wasm tournent sur des threads séparés et communiquent par messages. — [Amazon Science 2022](https://www.amazon.science/blog/how-prime-video-updates-its-app-for-more-than-8-000-device-types)
- Les prototypes d'août 2020 montraient Rust→Wasm 10 à 25 fois plus rapide que JS sur des charges simulées. Après un an, 37 000 lignes de Rust. — [Amazon Science 2022](https://www.amazon.science/blog/how-prime-video-updates-its-app-for-more-than-8-000-device-types)
- Étape 2 (QCon SF nov. 2024, enregistrement publié en mars 2025). Avant : logique métier en TypeScript sur « React-Livingroom » (un React modifié), qui envoyait des commandes par bus de messages au moteur Rust/Wasm. Après : un UI SDK entièrement en Rust (un seul langage, plus de bus), sur un moteur ECS (Entity Component System). Les composants portent position, layout, RenderInfo, texte, cache de texte, focus et image. Les systèmes sont layout, rendu et ressources. Le modèle réactif reprend les signals/effects/memos de SolidJS, avec une macro `compose`. Les widgets sont row, column, label, image, stack, rich text, row list, column list, grid et button. — [InfoQ, A. Ene](https://www.infoq.com/presentations/prime-video-rust)
- Le bus de messages était « presque instantané » : le vrai goulot était l'exécution JavaScript. Bascule page par page : profils, collections et détails livrés fin août 2024 ; recherche et réglages encore en JS. 20 personnes pour l'UI SDK et l'application réunis. — [InfoQ](https://www.infoq.com/presentations/prime-video-rust)
- Le focus est un composant du moteur (les callbacks applicatifs sont rares). Le layout tourne dans le moteur au rythme des frames, ce qui rend possibles les animations de layout, infaisables sous React. Le composant image suit l'URL et un état : téléchargée, décodée, envoyée au GPU. Contrainte : le code UI ne peut pas lire les propriétés post-layout. — [InfoQ](https://www.infoq.com/presentations/prime-video-rust)
- Limites rencontrées :
  - un panic Rust fait avorter l'app, car Wasm n'a pas de stack unwinding. Clippy interdit donc `unwrap`/`expect`, et `unsafe` n'est permis que dans un crate ;
  - Rust 1.82 a activé par défaut une fonctionnalité WASI qui a cassé d'anciennes VM Wasm en production ;
  - certains décodeurs n'ont qu'un WebKit sans Wasm. Une cible WebGL a été testée mais « ne vaut pas l'effort » pour l'instant (peu de clients concernés).
  — [InfoQ](https://www.infoq.com/presentations/prime-video-rust)

**Disney+ (ADK, Rust → Wasm) [ANCIEN, 2021]**
- Le client Disney+ du salon est écrit en Rust, compilé en WebAssembly et hébergé sur le web (AWS). Le runtime natif NCPv2 charge et exécute le code, fait tourner la boucle de messages et gère réseau, persistance et rendu. Le moteur vidéo DSS-NVE est en C++98, la couche d'abstraction matérielle s'appelle « Steamboat » et le lanceur C99 « Merlin ». Cibles : Windows, Linux, Raspberry Pi 1-4, PS4 et des appareils partenaires. Le kit vise aussi Hulu et ESPN+. — [Disney Streaming, « Introducing the Disney+ ADK » (Medium, 2021)](https://medium.com/disney-streaming/introducing-the-disney-application-development-kit-adk-ad85ca139073) (page en 403 au fetch : faits pris dans les extraits de recherche)
- Des offres d'emploi Disney récentes demandent Rust/C++ pour les expériences client. — [Disney Careers](https://jobs.disneycareers.com/job/burbank/software-engineer-ii-c-rust/391/79879363328)

**Netflix (Gibbon + React) [ANCIEN, 2017]**
- L'app TV Netflix a trois couches : un SDK C++ natif sur l'appareil, une UI JavaScript mise à jour à tout moment, et un moteur de rendu maison, **Gibbon** (pas de DOM ni de navigateur). La réécriture a commencé en 2015 avec React (flux de données unidirectionnel, déclaratif) via un fork maison, « React-Gibbon ». — [Netflix TechBlog, « Crafting a high-performance TV UI using React » (2017)](https://netflixtechblog.com/crafting-a-high-performance-tv-user-interface-using-react-3350e5a6ad3b)
- Le JS tourne sur un JavaScriptCore ancien **sans JIT**, ce qui rend le 60 fps « particulièrement délicat ». La mémoire graphique se compte en Mo (contre des Go sur navigateur et mobile), d'où un « surface cache » dans Gibbon. — [Netflix TechBlog 2017](https://netflixtechblog.com/crafting-a-high-performance-tv-user-interface-using-react-3350e5a6ad3b)
- Un ancien employé cite la performance sur « des TV mono-cœur sous-dimensionnées, JSCore sans JIT » comme problème central de l'équipe TV UI. — [Blind (anecdotique)](https://www.teamblind.com/post/what-is-it-like-on-the-netflix-tv-ui-team-0nswcmbd)

**YouTube (Cobalt / Starboard)**
- Cobalt est une plateforme compacte, à faible empreinte, qui implémente un sous-ensemble de HTML5/CSS/JS pour exécuter l'app YouTube TV. Son binaire est optimisé en mémoire pour réduire les crashs OOM. Starboard est la couche de portage. — [Google Developers, Cobalt](https://developers.google.com/youtube/cobalt)
- Cobalt 27 LTS ajoute un plafond configurable de mémoire de démultiplexage pour la vidéo ≤ 720p (appareils à faible mémoire) et des API de suivi de la mémoire système et applicative. — [Cobalt 27.LTS release notes](https://developers.google.com/youtube/cobalt/docs/releases/27.LTS.3)

**Lightning (WebGL, sans DOM)**
- Lightning est un framework JS fondé sur WebGL/Canvas2D, sans éléments DOM, ce qui le rend plus performant que les apps HTML5 selon Comcast, y compris sur les décodeurs bas de gamme. C'est de la communication de l'éditeur, pas une preuve indépendante. — [Comcast, Lightning for Xfinity](https://docs.developer.comcast.com/docs/lightning-for-xfinity)
- Le Lightning 3 Renderer se dit utilisé sur plus de 10 millions d'appareils embarqués (décodeurs, TV). Utilisateurs nommés : Sky Sports+ (Sky), Xfinity Stream et X1 Sports (Comcast). La gouvernance est chez RDK Management. Usage recommandé avec le framework Blits. Le renderer WebGL gère les polices SDF et web, le renderer Canvas seulement les polices web. — [lightning-js/renderer (GitHub)](https://github.com/lightning-js/renderer)
- Critique technique : sur Raspberry Pi 3, Lightning 3 bêta v20 tournait vers 30 fps sur une UI TV représentative, et les auteurs originaux de Lightning 2/3 ne seraient plus impliqués. — [« Boosting Lightning FPS by 50% »](https://javascript.plainenglish.io/boosting-lightning-fps-by-50-e0ff8617ee48)
- Aucune source fiable trouvée liant Lightning à Disney+ ou Netflix.

**React Native au salon (Amazon Vega, Plex)**
- Vega OS (Fire TV) utilise React Native for Vega. Les bonnes pratiques Amazon demandent `memo`, `useRef` plutôt que `useState` pour les valeurs qui ne touchent pas le rendu, FlatList plutôt que ScrollView, **FlashList** (entièrement supportée, avec `estimatedItemSize`), `React.lazy` / découpage du code, et un splash natif. — [Vega best practices](https://developer.amazon.com/docs/vega/latest/best_practices.html)
- Plex a tout réécrit en React Native, mobile d'abord (annonce de nov. 2024), avec une base de code unifiée. Pour la relance Apple TV (2025) : « It is a whole new code base from the ground up… This is all React Native-based. » — [Plex blog](https://plex.tv/blog/the-new-plex-experience) ; [Lowpass](https://www.lowpass.cc/p/plex-apple-tv-app-relaunch-tvos-react-native)
- Sur les forums Plex, RN « ne peut pas aller partout » (Roku), et Electron manque de fonctions de lecture, d'où l'idée d'un lecteur type MPV sur desktop. — [Plex forums (anecdotique)](https://forums.plex.tv/t/are-the-desktop-apps-dead/935518/25)
- Plexamp avait déjà été réécrit en React Native/Expo **[ANCIEN, 2020]**. — [Expo blog](https://blog.expo.io/plexamp-v3-81be156b749e)

**Disney+ Hotstar (web, Tizen/webOS)**
- L'app TV web de Hotstar tourne sur Tizen et webOS, parfois sur de très vieux navigateurs (une TV LG de 2020 sous Chrome 68). Elle utilise une bibliothèque de navigation spatiale et un carrousel Swiper (React). — [web.dev case study (non daté, vers 2024)](https://web.dev/case-studies/hotstar-inp)

### Inferences
- Le choix de NexusPlayer (cœur Rust partagé, UI RN, Wasm sur Samsung/LG) va dans le même sens que Prime Video et Disney : la logique lourde hors de JS, un même cœur sur toutes les cibles. Prime Video a fini par mettre aussi le **layout et le focus** côté Rust. Garder toute la logique des catalogues de 45k chaînes en JS sur iOS est l'inverse de cette leçon : l'iOS devrait passer sur le cœur Rust.
- Plex (bibliothèques apportées par l'utilisateur, comme une app IPTV) a fait le même pari RN TV+mobile en 2025. C'est un comparable direct, mais aucune donnée de performance publiée n'a été trouvée.
- Pour Samsung/LG, trois options documentées : DOM avec fenêtrage strict (Hotstar), WebGL/Lightning (Sky, Comcast), ou rendu Rust/Wasm complet (Prime Video, mais seulement là où Wasm existe). Le titre « 7,6× » d'Analytics India Mag correspond à 250 ms → 33 ms (≈ 7,5×), cité ci-dessous.

### Gaps
- Aucune source technique primaire 2022-2026 trouvée pour l'app Apple TV, Max, Molotov, Pluto TV ou Samsung TV Plus. Leur pile de rendu reste inconnue (non recherchée faute de budget, ou introuvable).
- Netflix : pas de billet 2023-2026 sur la pile TV (Gibbon actuel, Hawkins côté performance). Le billet « Bringing Rich Experiences to Memory-Constrained TV Devices » existe ([lien](https://netflixtechblog.com/bringing-rich-experiences-to-memory-constrained-tv-devices-6de771eabb16)) mais a renvoyé 403, donc ses chiffres n'ont pas été vérifiés.
- Statut actuel (2026) du Disney ADK inconnu.
- Jellyfin et Infuse non couverts.

---

## 2. Budgets de performance publiés (lancement, fps, latence d'entrée, zapping, mémoire)

### Takeaway
Les seuls chiffres officiels complets viennent d'Amazon Vega (Fire TV) et de Google (Android TV en faible mémoire). Les cibles : TTFF à froid < 1,5 s, TTFD à froid < 8 s, latence touche < 100 ms, réponse au focus < 200 ms, fluidité UI > 99 %, premier frame vidéo < 2,5 s, mémoire au premier plan < 400 MiB (Vega). Sur les appareils Android TV de 1 Go, l'app ne doit pas dépasser environ 200 Mo (anon+graphique).

### Cited Findings
**Seuils KPI Vega (Fire TV), mesurés en P90 ; le mode certification fait 30 itérations en P90** — [Vega, Measure app KPIs (v2.0)](https://developer.amazon.com/docs/vega/2.0/measure-app-kpis.html)

| KPI | Seuil |
|---|---|
| Cold start TTFF | < 1,5 s |
| Warm start TTFF | < 0,5 s |
| Cold start TTFD (prêt pour l'entrée, marqueur posé par l'app) | < 8,0 s |
| Warm start TTFD | < 1,5 s |
| Mémoire au premier plan (PSS) | < 400 MiB |
| Mémoire en arrière-plan (PSS) | < 150 MiB |
| Latence touche pressée / relâchée (événement → callback JS) | < 100 ms |
| Réponse au focus (au-delà, le thread JS est saturé) | < 200 ms |
| Fluidité UI (frames rendues au défilement et à la navigation) | > 99 % |
| Fluidité vidéo | > 99 % |
| Time-to-first video frame | < 2 500 ms |

  Code couleur : vert si le seuil est tenu, jaune à moins de 10 % du seuil, rouge au-delà de 10 %.
- Blueprint Amazon (25 juil. 2026) :
  - une UI à 60 fps laisse 16,67 ms par frame ;
  - une Fire TV Stick bas de gamme a environ 1 Go de RAM et un CPU vers 1,7 GHz, contre 8-12 Go et plus de 3 GHz pour un téléphone bas de gamme ;
  - soak test d'une heure sur l'appareil cible ;
  - viser **sous** les seuils de certification pour garder de la marge ;
  - mesurer la mémoire en lecture 1080p et 4K et après le soak. Sur Fire TV Stick Lite, l'empreinte doit rester « bien en dessous » du plafond.
  — [Amazon Developer blog, Blueprint pt3](https://developer.amazon.com/apps-and-games/blogs/2026/07/blueprint-series-pt3-performance)

**Android TV, appareils à faible RAM (1 Go)**
- La mémoire totale (Anon+Swap + Graphique + Fichier) ne doit pas dépasser **280 Mo**. L'app ne doit pas dépasser **200 Mo** en Anon+Swap + Graphique. Le tampon média prévu est de 40-60 Mo pour 1 Go / 1080p. Il ne faut pas charger d'images d'une résolution supérieure à celle de l'UI. — [Android Developers, TV memory](https://developer.android.com/training/tv/playback/memory)

**Mesures publiées par les apps**
- Prime Video, latence d'entrée sur appareil bas de gamme (layout compris) :
  - page collection : 247-250 ms en JS contre 33 ms en Rust ;
  - page détails : jusqu'à 440 ms en JS, environ 30 ms en Rust (attribution ambiguë dans la transcription) ;
  - appareils moyens : environ 70 ms avant, 16 ou 33 ms après.
  Les cibles de 16 et 33 ms correspondent à 60 et 30 fps. Bas de gamme désigne ici des appareils double cœur sous 1 GHz avec peu de mémoire. — [InfoQ](https://www.infoq.com/presentations/prime-video-rust)
- Prime Video, frames sur une TV milieu de gamme (Wasm partiel, 2022) : moyenne 28 → 18 ms, pire cas 40 → 25 ms. La VM Wasm consomme au plus 7,5 Mo, et environ 30 Mo de tas JS ont été économisés. Le module Wasm pèse environ 150 Ko compressé (750 Ko décompressé), sans effet mesurable au démarrage. — [Amazon Science 2022](https://www.amazon.science/blog/how-prime-video-updates-its-app-for-more-than-8-000-device-types)
- Disney+ Hotstar (TV web) :
  - INP p75 : 675 ms → 272 ms (−61 %) ;
  - interaction sur une rangée (« tray ») : environ 400 → 100 ms ;
  - PAGE_RENDER_TIME : environ 1,39 s sur un portable avec CPU ralenti 6× contre **6,47 s sur une vraie TV** ;
  - rendu de la home : −31 % sur Tizen, −25,2 % sur webOS ;
  - cartes vues par utilisateur et par semaine : 111 → 226.
  — [web.dev](https://web.dev/case-studies/hotstar-inp)
- Cobalt (YouTube) sur décodeurs RDK : environ 220 Mo de mémoire système pour le runtime et l'app HTML5 en 64 bits, hors tampons vidéo et graphiques. — [RDK wiki, Hardware Requirement](https://wiki.rdkcentral.com/x/tQRBDQ) (extrait de recherche, non ouvert)

### Inferences
- Budgets proposés pour NexusPlayer, à aligner sur Vega puisque Fire TV est la cible la plus contraignante et publie ses seuils :
  - TTFF à froid < 1,5 s ; TTFD (home utilisable) < 3 s visé, < 8 s maximum ;
  - touche → callback < 100 ms ; focus visible < 200 ms, viser une frame ;
  - fluidité > 99 % ;
  - premier frame vidéo < 2,5 s ;
  - RSS au premier plan < 400 MiB sur Fire TV et < 200 Mo sur les box Android TV de 1 Go.
- La base SQLite de 1,4 Go peut rester sur disque, mais le cache de pages et le mmap de rusqlite doivent être plafonnés. Le budget de 200 Mo inclut la mémoire graphique (textures d'affiches) et le tas JS.
- L'écart lab/TV de Hotstar (1,4 s contre 6,5 s) impose de mesurer sur le vrai matériel (Samsung disponible) plutôt que sur un navigateur bridé.

### Gaps
- **Zapping (changement de chaîne)** : aucune cible publiée trouvée chez Netflix, YouTube, Pluto, Samsung TV Plus ou Molotov. La seule borne officielle est le TTFVF < 2,5 s de Vega.
- Pas de seuils équivalents publiés par Samsung (Tizen), LG (webOS) ou Apple (tvOS) dans cette recherche.
- Netflix et YouTube ne publient pas leurs budgets internes de démarrage ou de latence (rien trouvé de 2022-2026).

---

## 3. Techniques d'ingénierie pour la fluidité

### Takeaway
Les techniques récurrentes et documentées : ne rendre que les rangées visibles ±1 ; garder un arbre de focus petit (pas un nœud par carte) ; découper les tâches longues et annuler celles devenues obsolètes au déplacement du focus ; précharger la page suivante probable ; décoder les images à la taille de l'UI et libérer celles qui sont loin ; démarrage en deux temps (essentiel puis différé, peu d'appels réseau) ; logique et layout hors du thread UI/JS.

### Cited Findings
- **Fenêtrage des rangées** : Hotstar ne rend que les 2 rangées visibles plus une au-dessus et une en dessous (au lieu de 10). — [web.dev Hotstar](https://web.dev/case-studies/hotstar-inp)
- **Arbre de focus** : la bibliothèque de navigation spatiale reconstruisait son arbre à chaque déplacement (layout thrashing). Il a été réduit en supprimant les nœuds focusables par carte. — [web.dev Hotstar](https://web.dev/case-studies/hotstar-inp)
- **Carrousel maison** : animations composées, dimensions lues une fois par rangée, environ 35 Ko compressés économisés en remplaçant Swiper. — [web.dev Hotstar](https://web.dev/case-studies/hotstar-inp)
- **Céder la main et annuler** : tâches longues découpées avec `setTimeout`. Un « task generator » annule la tâche en cours quand une plus récente arrive, par exemple les fetchs de bande-annonce quand le focus bouge. — [web.dev Hotstar](https://web.dev/case-studies/hotstar-inp)
- **Préchargement prédictif** : préchargement des assets de la page suivante probable (login → profil → home → détails → lecture), soit −32 % d'INP avec les changements du chargement initial. — [web.dev Hotstar](https://web.dev/case-studies/hotstar-inp)
- **Pipeline d'images** :
  - Prime Video gère les images dans le moteur, avec un état téléchargée / décodée / envoyée au GPU piloté par un resource manager — [InfoQ](https://www.infoq.com/presentations/prime-video-rust) ;
  - Android TV interdit les images plus grandes que la résolution de l'UI — [Android TV memory](https://developer.android.com/training/tv/playback/memory) ;
  - Samsung note que les images sont le premier consommateur de mémoire d'une app TV web et recommande de récupérer la mémoire de décodage des images éloignées du viewport dans les longues grilles — [Samsung Web App Memory Optimization Guide](https://developer.samsung.com/smarttv/develop/guides/web-app-memory-optimization-guide.html) ;
  - le surface cache de Netflix limite la mémoire graphique à quelques Mo **[ANCIEN]** — [Netflix TechBlog 2017](https://netflixtechblog.com/crafting-a-high-performance-tv-user-interface-using-react-3350e5a6ad3b).
- **Démarrage** : séparer les services essentiels des différables ; limiter les appels réseau au lancement, mettre en cache ou paralléliser le reste ; restaurer l'état au retour plutôt que tout réinitialiser ; suivre l'impact de chaque service et SDK tiers (analytics, pubs, crash). — [Amazon Blueprint pt3, 2026](https://developer.amazon.com/apps-and-games/blogs/2026/07/blueprint-series-pt3-performance)
- **React Native (Vega)** : `memo`, `useRef` pour les valeurs mutables hors rendu, FlashList avec `estimatedItemSize`, `React.lazy`, splash natif, profiler React DevTools et why-did-you-render. — [Vega best practices](https://developer.amazon.com/docs/vega/latest/best_practices.html)
- **Hors du thread principal** : chez Prime Video, VM JS et VM Wasm sur threads séparés (2022), puis tout en Rust pour supprimer le coût JS (2024). Les animations de layout sont devenues possibles parce que le layout tourne dans le moteur. — [Amazon Science](https://www.amazon.science/blog/how-prime-video-updates-its-app-for-more-than-8-000-device-types) ; [InfoQ](https://www.infoq.com/presentations/prime-video-rust)
- **Mise à jour sans store** : chez Prime Video, Disney ADK et Netflix, le code UI est téléchargé ou mis à jour indépendamment de l'hôte natif. Prime Video déploie par sous-ensembles de clients et teste sur des appareils Linux virtuels et une ferme d'appareils physiques. — [Amazon Science](https://www.amazon.science/blog/how-prime-video-updates-its-app-for-more-than-8-000-device-types) ; [InfoQ](https://www.infoq.com/presentations/prime-video-rust)
- **Thermique et dérive** : soak tests pour repérer les chutes de frames progressives et la dérive audio/vidéo. Préférer le décodage matériel. — [Amazon Blueprint pt3](https://developer.amazon.com/apps-and-games/blogs/2026/07/blueprint-series-pt3-performance)

### Inferences
- Application à NexusPlayer :
  1. Rust renvoie à l'UI des **pages de résultats** (fenêtres de 50-200 éléments), jamais 45k objets dans le tas JS.
  2. FlashList / LegendList avec recyclage, et focus géré par rangée, pas par carte.
  3. Annulation systématique des requêtes (EPG, logos, préchargement) au déplacement du focus.
  4. Logos et affiches redimensionnés à la taille d'affichage, avec cache disque et purge hors écran.
  5. Démarrage : afficher la dernière home depuis MMKV/SQLite (offline-first) puis synchroniser en arrière-plan. Aucun appel Xtream bloquant avant le premier rendu.
- Pour la version web Tizen/webOS, le fenêtrage visible ±1 et la réduction de l'arbre de navigation spatiale (cas Hotstar) sont les gains les plus sûrs, avec les données servies par le module Wasm.

### Gaps
- Pas de chiffres publiés sur les skeletons ou le snapshotting (type V8 snapshot / Hermes bytecode) chez ces acteurs pour la TV. La conférence React Summit sur les composants React bas de gamme cite « VSnapshot » : lancement plus de 30 % plus rapide ([GitNation](https://gitnation.com/contents/overcoming-performance-limitations-in-react-components-for-embedded-devices)), mais le contexte n'a pas été vérifié.
- Synchronisation en arrière-plan et offline-first : pas de source primaire spécifique aux apps TV trouvée.

---

## 4. Résultats publiés : Prime Video Rust/Wasm, Netflix/Disney/Lightning

### Takeaway
Prime Video est le seul acteur à publier des résultats chiffrés solides : frames 28 → 18 ms (moyenne) et 40 → 25 ms (pire cas) avec un Wasm partiel en 2022, puis une latence d'entrée de 250-440 ms ramenée à environ 33 ms sur bas de gamme en Rust intégral (2024-2025). Rien de comparable n'est publié par Netflix ou Disney après 2021. Pour Lightning, on n'a que des affirmations de l'éditeur et une critique indépendante.

### Cited Findings
- Prime Video 2022 :
  - frames moyennes 28 → 18 ms, pire cas 40 → 25 ms sur une TV milieu de gamme ;
  - VM Wasm ≤ 7,5 Mo, environ 30 Mo de tas JS économisés ;
  - Wasm 150 Ko compressé, sans impact mesurable au démarrage ;
  - Rust→Wasm 10 à 25 fois plus rapide que JS en simulation (prototype 2020) ;
  - ensuite : focus et layout en Wasm pour viser un 60 fps fiable.
  — [Amazon Science, 27 janv. 2022](https://www.amazon.science/blog/how-prime-video-updates-its-app-for-more-than-8-000-device-types)
- Prime Video 2024-2025 : latence d'entrée sur bas de gamme de 247-250 ms (collection) et jusqu'à 440 ms (détails) en JS, contre environ 33 ms en Rust ; sur milieu de gamme, environ 70 → 16-33 ms. Transitions de page « quasi instantanées », animations de layout possibles. Productivité des développeurs venus de JS/TS jugée « sans perte ». — [InfoQ, QCon SF](https://www.infoq.com/presentations/prime-video-rust) ; résumé presse : [Analytics India Mag, « 7.6x »](https://analyticsindiamag.com/global-tech/how-prime-video-cut-ui-latency-7-6x-by-switching-to-rust/)
- Podcast complémentaire (Rust in Production, A. Ene), non écouté : [corrode.dev](https://corrode.dev/podcast/s05e01-prime-video/)
- Disney+ Hotstar (pas Lightning) : INP −61 % et cartes vues ×2 sur TV web. — [web.dev](https://web.dev/case-studies/hotstar-inp)
- Lightning :
  - Comcast affirme que Lightning/WebGL surpasse HTML5, y compris sur les décodeurs bas de gamme — [Comcast](https://docs.developer.comcast.com/docs/lightning-for-xfinity) ;
  - le renderer se dit déployé sur plus de 10 millions d'appareils — [GitHub](https://github.com/lightning-js/renderer) ;
  - une critique indépendante mesure environ 30 fps sur RPi3 avec Lightning 3 bêta — [plainenglish](https://javascript.plainenglish.io/boosting-lightning-fps-by-50-e0ff8617ee48).
- Netflix : la seule source primaire trouvée est le billet de 2017 sur React-Gibbon (JSCore sans JIT, surface cache), sans chiffres extraits. — [Netflix TechBlog 2017](https://netflixtechblog.com/crafting-a-high-performance-tv-user-interface-using-react-3350e5a6ad3b)

### Inferences
- Prime Video montre qu'un JS bien conçu (React modifié, plus moteur Rust pour le rendu) reste à environ 250 ms par touche sur du matériel double cœur sous 1 GHz. NexusPlayer est en RN plus Hermes, et non en Rust intégral. Sur les Fire TV Stick bas de gamme (environ 1,7 GHz selon Amazon, plus puissantes que les appareils Prime Video les plus faibles), le seuil Vega de 100 ms par touche demande un thread JS presque vide pendant la navigation : animations du focus sur le thread UI (Reanimated), données déjà paginées par Rust.
- La trajectoire en deux étapes de Prime Video (bas niveau d'abord, puis UI) fait un bon modèle pour NexusPlayer : le cœur Rust existe déjà, et on pourra plus tard passer le layout des grilles EPG lourdes en natif ou en Rust si les mesures l'exigent.

### Gaps
- Pas de chiffres mémoire par appareil pour l'architecture Rust intégrale de Prime Video. L'InfoQ ne donne ni RAM, ni taille d'app, ni temps de démarrage.
- Aucun résultat chiffré Netflix ou Disney publié après 2021.

---

## 5. TiviMate et autres lecteurs IPTV : technique et vitesse d'import/EPG

### Takeaway
Aucune source primaire ne documente les entrailles de TiviMate (langage, lecteur, vitesse d'import ou d'EPG). Les comparables open source montrent le motif dominant sur Android TV : Kotlin natif, ExoPlayer/Media3 pour le live (démarrage rapide), libmpv/FFmpeg pour la VOD, import en flux vers la base, EPG inséré par lots avec filtrage par fenêtre de temps.

### Cited Findings
- OwnTV, lecteur IPTV Kotlin pour Android TV :
  - double moteur, libmpv (FFmpeg) pour films et séries, ExoPlayer (Media3) pour un live « quasi instantané » ;
  - testé avec environ 50k chaînes et environ 168k films, en import en flux plus Paging 3.
  — [OwnTV (GitHub)](https://github.com/oerd/OwnTV) ; [wiki](https://github.com/ahXN00/OwnTV/wiki)
- Un autre lecteur (IPFlixPro) décrit dans ses notes de version des imports M3U et Xtream « streamés vers la DB via Flow », avec des insertions EPG par lots et un filtrage par fenêtre de temps. — [IPFlixPro changelog](https://ipflixpro.pages.dev/changelog)
- Les guides tiers sur TiviMate parlent de réglages utilisateur, pas d'architecture : correspondance tvg-id ↔ `<channel id>` XMLTV, mises à jour playlist et EPG toutes les 24 h. — [DEV Community](https://dev.to/yazdhiuza/parsing-m3u-playlists-and-customizing-epg-feeds-for-tivimate-player-5dd7)
- Les pages promotionnelles qui vantent la vitesse de l'EPG de TiviMate (par exemple Indie Hackers) sont non vérifiables et donc écartées.

### Inferences
- Le cœur Rust de NexusPlayer (parsing en flux, rusqlite, FTS5, XMLTV) reprend ce que font les meilleurs lecteurs Android natifs : import en flux, insertions par lots, EPG filtré dans le temps. L'échelle testée par OwnTV (environ 50k / 168k) est la même que celle de NexusPlayer (45k chaînes, 170k entrées). C'est un point de comparaison utile pour un benchmark interne.
- Les lecteurs de référence séparent le live (ExoPlayer, démarrage rapide) de la VOD (FFmpeg/mpv, compatibilité). C'est le même découpage que expo-video avec repli VLC chez NexusPlayer.

### Gaps
- La technique de TiviMate (Kotlin ? ExoPlayer ? base de données ?) et ses temps d'import et d'EPG ne sont publiés nulle part. Il faudrait les mesurer nous-mêmes (chronométrage sur la même liste Xtream) ou analyser l'APK (hors périmètre).
- Aucune donnée fiable trouvée sur les temps de zapping de TiviMate, IPTV Smarters ou IBO Pro.
