# Architecture de lecture vidéo pour NexusPlayer (2026-2027) : Android/Fire TV, iOS/tvOS, Tizen, webOS

Notes de recherche, 9 décembre 2026. Contexte : flux utilisateur Xtream Codes/M3U (MPEG-TS en direct sur HTTP, HLS, VOD MP4/MKV, URL de rattrapage). App React Native (react-native-tvos 0.86, New Architecture), expo-video en lecteur principal + VLC en secours, react-native-google-cast, PiP.
Convention : les faits ont une URL. Ce qui vient de connaissances générales non revérifiées dans cette session est placé dans « Inferences » ou « Gaps » avec la mention « non vérifié ».

## 1. Android / Fire TV : Media3/ExoPlayer, MPEG-TS, tunneling, préchargement, passthrough, sous-titres, besoin de libVLC/libmpv

### Takeaway
Media3 reste la base adaptée sur Android/Fire TV : versions fréquentes (1.11 en août 2025, 1.12 en RC en novembre), correctifs actifs sur TS, HLS live, codecs et passthrough Dolby/DTS, et Amazon recommande Media3 à partir de Fire OS 14. DefaultPreloadManager est conçu pour les flux verticaux de VOD. Rien ne documente son usage pour le zapping en direct : pour la TV en direct, il faut une stratégie maison. libVLC reste un secours utile pour les flux atypiques et les codecs que le matériel ne décode pas.

### Cited Findings
- Versions Media3 visibles sur GitHub : 1.12.0-rc01 (25 nov., marquée Latest), 1.12.0-beta01 (11 nov.), 1.12.0-alpha01/02 (oct.), 1.11.1 (11 sept.), 1.11.0 (7 août), 1.8.1 (20 mai) — [androidx/media releases](https://github.com/androidx/media/releases)
  - Remarque : la page n'affiche pas l'année. D'après le blog Google (1.8 en août 2025, 1.9 en décembre 2025), 1.11 et 1.12 dateraient de 2026, ce qui reste à confirmer.
- MPEG-TS : 1.11.0 améliore l'extraction DTS-HD/DTS Express et garantit le rendu de la dernière image quand le dernier paquet PES a une longueur connue. 1.12.0-alpha01 lit les SEI de frame packing H.264/H.265 — [androidx/media releases](https://github.com/androidx/media/releases)
- HLS live : correctifs en 1.11.0-beta01 (arrêt des rafraîchissements de playlist non primaire), 1.11.0-rc01 (discontinuité de timestamp audio à la reprise en low-latency live), 1.11.1 (retry des chunks), 1.12.0-beta01 et rc01 (échantillons partiels au rechargement de chunk, FRAME-RATE non positif) — [androidx/media releases](https://github.com/androidx/media/releases)
- Réutilisation de décodeur : 1.11.0 évite des resets de codec inutiles (estimateur de frame rate, format de sortie du codec) et corrige un codec qui avale des échantillons après un flush sur certains appareils. 1.12.0-alpha01 contourne un gel du décodeur H.264 lors des changements de résolution sans coupure. 1.12.0-beta01 améliore la sélection de décodeur dans MediaCodecUtil (repli HEVC pour certains Dolby Vision). 1.12.0-rc01 réagit tout de suite aux erreurs MediaCodec asynchrones — [androidx/media releases](https://github.com/androidx/media/releases)
- Passthrough audio : 1.11.0-beta01 retire le repli EAC3-JOC→EAC3 sur Pixel. 1.12.0-alpha01 corrige l'AC-3/DTS/LPCM corrompu en MPEG-PS. 1.12.0-beta01 corrige les reprises d'initialisation AudioTrack qui faisaient échouer le passthrough DTS-HD sur certains appareils — [androidx/media releases](https://github.com/androidx/media/releases)
- Sous-titres : 1.12.0-beta01 ajoute un emplacement `subtitles` à ContentFrame/Player et réduit la mémoire de SubtitleView. 1.12.0-rc01 applique le style système des sous-titres — [androidx/media releases](https://github.com/androidx/media/releases)
- Surface : 1.12.0-rc01 corrige PlayerSurface/ContentFrame en SURFACE_TYPE_SURFACE_VIEW (fond Compose noir sur Android ≤ 11) — [androidx/media releases](https://github.com/androidx/media/releases)
- Extension FFmpeg : aucune modification notable visible dans les notes 1.11/1.12 — [androidx/media releases](https://github.com/androidx/media/releases)
- PreloadManager : le DefaultPreloadManager se construit avec le lecteur via `DefaultPreloadManager.Builder` pour partager BandwidthMeter, LoadControl, RenderersFactory et un Looper commun (`setPreloadLooper()`). La priorité suit la position (`setCurrentPlayingIndex()`, `invalidate()`). `TargetPreloadStatusControl` fixe la profondeur de préchargement selon la distance (±1 vs ±4). La fenêtre se gère avec `add()`/`remove()`. Le cas d'usage décrit est celui des flux défilants. L'article ne parle ni du réchauffage des décodeurs, ni du direct, ni de chiffres de gain — [Android Developers Blog, sept. 2025](https://android-developers.googleblog.com/2025/09/a-deep-dive-into-media3-preloadmanager.html)
- Media3 1.9.0 (déc. 2025) : LoadControl peut plafonner la mémoire des éléments préchargés (144 Mo par défaut, réglable dans DefaultLoadControl.Builder). Le préchargement s'arrête à ce plafond et libère les éléments les moins prioritaires. Il peut aussi viser le cache disque au lieu de la mémoire — [Android Developers Blog, Media3 1.9.0](https://android-developers.googleblog.com/2025/12/media3-190-whats-new.html)
- 1.11.0 ajoute `DefaultPreloadManager.SimpleRankingDataComparator`. 1.12.0-alpha01 corrige une fuite mémoire quand `preload()` est appelé plusieurs fois — [androidx/media releases](https://github.com/androidx/media/releases)
- Fire TV : à partir de Fire OS 14, Amazon demande de passer d'ExoPlayer à Media3. Le tunnel mode a des limites selon l'appareil (Fire TV Cube 2e gén. 2019 : tunneling seulement avec les décodeurs sécurisés) — [Amazon, Tunnel Mode Playback](https://developer.amazon.com/docs/fire-tv/4k-tunnel-mode-playback.html)
- Fire TV Dolby : Amazon maintient des correctifs ExoPlayer dans `exoplayer-amazon-port` (une branche par version). Le guide cite ENCODING_AC3, ENCODING_E_AC3 et ENCODING_E_AC3_JOC. Android MediaPlayer ne sort que du PCM stéréo, sans passthrough. L'utilisateur règle la sortie dans Paramètres > Affichage et sons > Audio — [Amazon, Dolby Integration Guidelines](https://developer.amazon.com/docs/fire-tv/dolby-integration-guidelines.html)
- Signalements terrain : plantages et échecs EAC3 7.1 sur Fire TV, coupures AC3 en début de flux live sur Android TV (Plex, forum utilisateur, preuve faible) — [Plex forum EAC3 7.1](https://forums.plex.tv/t/fire-tv-crashes-when-playing-eac3-7-1-completely-borks-the-player/829982), [Plex forum AC3 dropouts](https://forums.plex.tv/t/bug-live-tv-ac3-dropouts-on-android-tv-especially-near-beginning-of-streams/764866)
- Tunneling, contexte AOSP : dans la plupart des cas, l'activer ne demande que de reconfigurer la bibliothèque de lecture — [AOSP Multimedia tunneling](https://source.android.com/docs/devices/tv/multimedia-tunneling). Article de référence ExoPlayer (2019, ancien) — [Medium, Tunneled video playback in ExoPlayer](https://medium.com/google-exoplayer/tunneled-video-playback-in-exoplayer-84f084a8094d)

### Inferences
- (Non vérifié dans cette session, connaissance générale de Media3.) Un flux TS live sur HTTP passe par `ProgressiveMediaSource` + `TsExtractor`. Il n'a ni durée ni index, donc pas de seek, et il faut traiter les fins de flux comme des erreurs à reprendre. Le watchdog JS actuel devrait passer en natif (écoute de `onPlayerError` / `STATE_BUFFERING` et reconnexion côté natif) pour ne pas dépendre du thread JS.
- Pour réutiliser le décodeur, la règle pratique est de garder une seule instance de lecteur et de changer de source (`setMediaItem` + `prepare`, ou `replaceAsync` dans expo-video) au lieu de recréer le lecteur à chaque zap. Les correctifs 1.11 sur les « resets inutiles » suggèrent que Media3 garde le codec quand le format reste compatible : même codec, même résolution.
- DefaultPreloadManager ne colle pas tel quel au zapping en direct. Il est pensé pour une liste VOD ordonnée, et un TS live préchargé ouvrirait une connexion HTTP continue. Sur un compte Xtream limité à une connexion, le préchargement d'une chaîne voisine couperait la chaîne en cours ou serait refusé (voir section 4).
- Tunneling : à activer en option et par appareil, pas par défaut. Il réduit la charge CPU et améliore la synchro A/V sur les boîtiers, mais il est connu pour poser des problèmes de sous-titres, de PiP et de TextureView, et les limites varient selon l'appareil (cas du Fire TV Cube 2e gén.).
- libVLC (Android) reste justifié pour : codecs audio non pris en charge sans extension (DTS sans passthrough, MP2 ancien), flux TS mal formés, MKV exotiques, RTSP/RTMP, sous-titres ASS complexes. L'extension FFmpeg de Media3 couvre une partie de l'audio sans quitter ExoPlayer. C'est l'option à privilégier avant de basculer sur VLC.

### Gaps
- Dates exactes (année) des versions 1.10/1.11/1.12 : la page de releases ne les affichait pas. La 1.10 n'est pas apparue dans la fenêtre consultée.
- Aucune mesure publiée du gain de PreloadManager sur le temps jusqu'à la première image (TTFF), et aucun retour officiel sur son usage avec du direct.
- API exactes Fire OS pour le passthrough AC3 et le tunneling dans Media3 : non récupérées.
- libmpv sur Android : pas de source consultée.

## 2. Apple (iOS/iPadOS/tvOS) : limites d'AVPlayer avec MPEG-TS brut et MKV, alternatives (VLCKit 4, MPVKit, KSPlayer)

### Takeaway
AVPlayer lit le HLS, segments TS compris, mais ne lit pas de façon fiable un TS brut sur HTTP (hors playlist), ni le MKV. Pour les M3U/Xtream en `.ts`, il faut soit demander l'URL HLS (`.m3u8`) au serveur Xtream, soit passer par un moteur FFmpeg/VLC (VLCKit, KSPlayer, MPVKit). VLCKit 4 n'a pas de version stable annoncée clairement. MPVKit vient de forks communautaires.

### Cited Findings
- Les guides d'Apple autorisent les segments MPEG-TS dans le HLS : le conteneur H.264 doit être du fMP4 ou du MPEG-TS — [Apple HLS Authoring Specification](https://developer.apple.com/library/ios/technotes/tn2224/)
- Aucune doc Apple ne dit qu'AVPlayer lit un TS brut sur HTTP. Un développeur rapporte l'erreur -12939 sur un flux TS via udpxy, que VLC lit sans souci. Des réponses de forum disent qu'Apple ne prend pas en charge les fichiers TS hors HLS (source de seconde main) — [Apple Developer Forums 710481](https://developer.apple.com/forums/thread/710481), [Apple Developer Forums 113063](https://developer.apple.com/forums/thread/113063)
- Contournements cités : remettre le flux en HLS côté serveur, ou passer à MobileVLCKit — [Apple Developer Forums 113063](https://developer.apple.com/forums/thread/113063)
- expo-video s'appuie sur AVPlayer/AVKit sous iOS. Pour lister les pistes HLS sous iOS, il faut une URI `.m3u8` ou `contentType: 'hls'`. Le cache ne marche pas avec le HLS sous iOS — [Expo docs, expo-video (SDK 58)](https://docs.expo.dev/versions/latest/sdk/video/)
- expo-video : PiP (Android/iOS, PiP automatique sur iOS et Android 12+), Now Playing (`showNowPlayingNotification`), AirPlay iOS (`VideoAirPlayButton`, `allowsExternalPlayback`), tvOS pris en charge pour une partie des props et méthodes — [Expo docs, expo-video](https://docs.expo.dev/versions/latest/sdk/video/)
- KSPlayer combine AVPlayer et FFmpeg (Metal, AVAudioEngine). Cibles : iOS, tvOS, macOS, visionOS, Catalyst. HDR, 4K, multipiste audio, sous-titres. Licences : build GPL (FFmpeg 6.1.0) et build LGPL (FFmpeg 7.0.2), avec des fonctions différentes — [GitHub kingslay/KSPlayer](https://github.com/kingslay/KSPlayer)
- Des apps bâties sur KSPlayer annoncent MKV, ISO, BDMV et IPTV/m3u (texte marketing) — [App Store, KSPlayer-Tracy](https://apps.apple.com/app/tracyplayer/id6450770064)
- VLCKit 4.0 : le fichier NEWS contient une section 4.0.0 (correctifs iOS/tvOS : UPnP, SMB, libsmb2 SMBv3). Les alphas 4.0 ont retiré l'API dépréciée de la v3, le build en framework statique, et réécrit la gestion des événements. Pas de date de sortie stable trouvée — [VLCKit NEWS](https://code.videolan.org/videolan/VLCKit/-/raw/master/NEWS), [VLCKit tags](https://code.videolan.org/videolan/VLCKit/-/tags)
- CocoaPods MobileVLCKit liste 4.0.0a2 (mars 2023) comme dernière version, page peut-être obsolète — [CocoaPods MobileVLCKit](https://cocoapods.org/pods/MobileVLCKit)
- MPVKit (libmpv pour iOS/tvOS/macOS) : le fork karelrooted demande iOS 17 / tvOS 17 / macOS 14. Un fork lié se dit « WIP », vo=gpu-next pas prêt pour la production — [GitHub karelrooted/MPVKit](https://github.com/karelrooted/MPVKit), [GitHub qoli/MPVKit](https://github.com/qoli/MPVKit)

### Inferences
- Stratégie Apple recommandée : (1) pour le direct Xtream, demander d'abord l'URL HLS (`/live/u/p/id.m3u8`) au lieu de `.ts`, quand le serveur l'expose, et la lire avec AVPlayer. On garde ainsi PiP, AirPlay, Now Playing et le décodage matériel. (2) Repli automatique sur un moteur FFmpeg (VLCKit 3.x stable, ou KSPlayer) pour le TS brut, le MKV, les codecs non pris en charge (AC3 dans MKV, DTS) et les flux qui échouent. Cette logique double moteur correspond déjà à l'architecture actuelle (expo-video + VLC).
- PiP, AirPlay vidéo et Now Playing sont natifs avec AVPlayer et demandent un travail manuel avec VLCKit/libmpv. KSPlayer annonce un mode AVPlayer + FFmpeg qui pourrait limiter ce coût. À vérifier dans le code.
- Licence : VLCKit est en LGPL. KSPlayer GPL contre LGPL, et MPV, demandent un audit avant publication sur l'App Store.

### Gaps
- Aucune doc Apple primaire n'a été trouvée sur l'absence de TS brut, ni de session WWDC 2024-2026 sur le sujet (pas de recherche WWDC faite, budget d'appels atteint).
- Statut réel de VLCKit 4.0 stable fin 2026 : non confirmé.
- Comportement de KSPlayer avec le MPEG-TS en direct (bascule AVPlayer/FFmpeg) : non documenté dans le README.

## 3. Samsung Tizen (AVPlay) et LG webOS : conteneurs, codecs, limites, moteur web (hls.js/shaka/mpegts.js) contre lecteur natif

### Takeaway
Les deux plateformes décodent nativement TS, MP4 et MKV avec H.264 et HEVC. Sur Tizen, AVPlay est l'API native pour le HLS/DASH/HTTP et la 4K. La voie MSE (hls.js, shaka, mpegts.js) est plafonnée au Full HD sur les TV Samsung 2025. Sur webOS 25, le pipeline natif accepte TS/MP4/MKV avec H.264/HEVC/AV1 et Dolby Digital/Plus. Recommandation : lecteur natif d'abord (AVPlay, `<video>` natif webOS), lecteur MSE en secours.

### Cited Findings
- AVPlay lit des médias que `<video>` HTML5 ne gère pas : streaming adaptatif, formats de sous-titres supplémentaires, 4K UHD. Mise en place : `webapis.js`, `<object type="application/avplayer">`, puis `open()` — [Samsung, Using AVPlay](https://developer.samsung.com/smarttv/develop/guides/multimedia/media-playback/using-avplay.html)
- États AVPlay : NONE → IDLE (`open()`, seul état où `setStreamingProperty()`/`setBufferingParam()` sont valides) → READY (`prepare()`/`prepareAsync()`) → PLAYING/PAUSED. `stop()` ramène à IDLE, `close()` à NONE. `prepare()` synchrone bloque, `prepareAsync()` est recommandé. `setDisplayRect` utilise une base 1920x1080. Appeler `stop()` en fin de lecture évite qu'une dernière image reste à l'écran — [Samsung, Using AVPlay](https://developer.samsung.com/smarttv/develop/guides/multimedia/media-playback/using-avplay.html)
- Protocoles AVPlay : Smooth Streaming, HTTP(S), MPEG-DASH, HLS — [Samsung, Using AVPlay](https://developer.samsung.com/smarttv/develop/guides/multimedia/media-playback/using-avplay.html)
- TV Samsung 2025 : conteneurs TS, MKV, MP4 (et AVI, MOV, FLV, VOB, PS, WebM…). HEVC seulement en MKV/MP4/TS. H.264 jusqu'au niveau 5.1 en UHD. HEVC Main/Main10 selon le modèle. AV1/VP9 sur UHD/8K. Audio AC3, DD+ (5.1), AAC, HE-AAC, AC-4, Opus. Pas de DTS sur les TV 2025. Commutation adaptative sans coupure garantie seulement pour les changements de résolution ou de débit, pas de frame rate. MSE limité au FHD, sans UHD — [Samsung, 2025 TV Video Specifications](https://developer.samsung.com/smarttv/develop/specifications/media-specifications/2025-tv-video-specifications.html)
- Spécifications médias Samsung : MSE WebM VP9 jusqu'à 4K/60 sur Tizen 10.0 (2026). H.264 en MSE/EME jusqu'au FHD. DRM Widevine v17.1/v18.1/v18.5 pour Tizen 8/9/10 (2024/2025/2026) — [Samsung, Media Specifications](https://developer.samsung.com/smarttv/develop/specifications/media-specifications.html)
- webOS TV 25 : conteneurs MPEG-TS (.ts/.trp/.tp/.mts), MP4/MOV, MKV. H.264 et HEVC en MP4/MKV/TS, AV1 en MP4/MKV. Dolby Digital et Dolby Digital Plus en MP4/MKV/TS. FHD 60p H.264/HEVC jusqu'à 40 Mb/s sur tous les modèles. 4K HEVC 60p à 60 Mb/s. GMC/Qpel non pris en charge. AAC Main non pris en charge — [LG webOS TV, Video/Audio formats webOS 25](https://webostv.developer.lge.com/develop/specifications/video-audio-250)

### Inferences
- (Non vérifié.) mpegts.js transmuxe le TS en fMP4 via MSE et convient surtout au H.264/AAC. Sur Tizen, il serait plafonné au FHD par la limite MSE et ajouterait une charge CPU JS sur des puces de TV modestes. Il vaut mieux le garder en secours pour les flux TS brut que le pipeline natif refuse. Pour le TS HTTP en direct, AVPlay est la voie principale sur Samsung.
- Sur webOS, la balise `<video>` native s'appuie sur le pipeline matériel (TS/HLS natifs). hls.js/shaka (MSE) restent utiles pour un contrôle fin : ABR, pistes, erreurs.
- Sur les TV, le plan vidéo AVPlay est sous le HTML : l'UI doit être transparente au-dessus de la vidéo. Pour un aperçu de la dernière image au zapping, il faut une vignette HTML (`<img>`), car on ne peut pas capturer le plan vidéo.
- Le cœur Rust/WASM prévu pour Samsung/LG (cf. plan technique) se limite logiquement au parsing des listes et EPG et à la logique. La lecture reste déléguée à AVPlay ou au pipeline webOS.

### Gaps
- Pages Samsung sur les propriétés `setStreamingProperty` (ADAPTIVE_INFO, PREBUFFER_MODE), le multi-instance et le multiview AVPlay : non obtenues (la page guide ne les détaille pas).
- Protocoles, MSE et limites multi-vidéo de webOS : la page consultée ne couvre que les codecs et conteneurs de webOS 25. Pas de données webOS 24/26.
- Compatibilité HEVC de mpegts.js et performances sur TV : non vérifiées.

## 4. Changement de chaîne rapide : décodeur chaud, préchargement des chaînes voisines, limite d'une connexion, dernière image, mesure du TTFF, chiffres publiés

### Takeaway
Le seuil de référence pour l'IPTV est un zapping sous 2 s. En OTT segmenté, on dépasse souvent 2 s, et jusqu'à 5-10 s avec de longs segments. Les protocoles spécialisés (HESP) annoncent moins de 100 ms (chiffre éditeur). Pour NexusPlayer, les leviers réalistes sont : lecteur unique gardé chaud, démarrage sur la première image clé avec un tampon minimal, vignette ou dernière image immédiate, et préchargement des chaînes voisines seulement si le compte autorise plusieurs connexions.

### Cited Findings
- Un chapitre de livre sur l'IPTV fixe la latence de zapping à moins de 2 s pour garder une QoE acceptable — [O'Reilly, IPTV Delivery Networks, ch. 6 « Channel-Zapping Time in IPTV »](https://www.oreilly.com/library/view/iptv-delivery-networks/9781119397915/c06.xhtml) (date de l'ouvrage : 2018, ancien)
- En OTT, les chaînes en direct ne sont pas envoyées en continu au client, mais à la demande. D'après les expériences du déposant, le délai de changement de chaîne peut dépasser 2 s. Avec des segments de 10 s, l'écart moyen peut atteindre 5 s — [Brevet USPTO 10958972](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/10958972)
- THEO annonce un zapping moyen sous 100 ms avec HESP (mesure de l'éditeur, non indépendante). Le même article rappelle que le zapping analogique prenait quelques ms et que le numérique a ajouté jusqu'à quelques secondes — [THEOplayer, HESP: Comparing Zapping Times](https://theoplayer.com/blog/hesp-comparing-zapping-times)
- Media3 1.9 : préchargement plafonné en mémoire (144 Mo par défaut) et possibilité de précharger sur disque — [Android Developers Blog, Media3 1.9.0](https://android-developers.googleblog.com/2025/12/media3-190-whats-new.html)
- expo-video : le préchargement se fait en créant un second lecteur (source nulle) puis en appelant `replace` pendant que l'autre joue. Le doc montre l'alternance entre deux lecteurs — [Expo docs, expo-video](https://docs.expo.dev/versions/latest/sdk/video/)
- AVPlay : `prepareAsync()` évite de bloquer l'UI, et `stop()` évite une dernière image figée — [Samsung, Using AVPlay](https://developer.samsung.com/smarttv/develop/guides/multimedia/media-playback/using-avplay.html)

### Inferences
- (Non vérifié dans cette session.) L'API Xtream renvoie `max_connections` et `active_cons` dans `user_info` (player_api.php). Avec `max_connections = 1`, cas courant des abonnements revendus, précharger une chaîne voisine en TS live occupe une seconde connexion : le serveur refuse ou coupe le flux en cours. Le préchargement doit donc être conditionnel (≥ 2 connexions libres) et limité à 1 voisin (la chaîne suivante dans le sens du dernier zap).
- Leviers sans connexion supplémentaire :
  1. Un seul lecteur natif réutilisé : changement de source sans détruire la surface ni le codec, pour réutiliser le décodeur si le format est compatible.
  2. Un tampon de démarrage minimal pour le direct (Android : DefaultLoadControl avec `bufferForPlaybackMs` bas, autour de 500-1000 ms, à mesurer ; iOS : `automaticallyWaitsToMinimizeStalling=false` + `preferredForwardBufferDuration` court).
  3. Fermer tout de suite la connexion de la chaîne précédente, avant d'ouvrir la suivante, sur les comptes à une connexion.
  4. Afficher tout de suite le logo, ou une vignette mise en cache de la dernière image vue de cette chaîne (capture native quand on quitte la chaîne), avec le bandeau EPG pendant que le décodeur démarre.
  5. Pré-résoudre DNS/TLS et suivre les redirections HTTP 302 typiques des serveurs Xtream à l'avance (préconnexion), sans tirer le flux.
- Le TTFF doit se mesurer en natif : de l'appui sur la touche (horodatage natif) à la première image rendue (`onRenderedFirstFrame` sur Media3, `isReadyForDisplay`/`AVPlayerItem` sur iOS, `onbufferingcomplete` sur AVPlay). Il faut le découper en DNS/connexion, premier octet, première image clé et première image rendue. La durée du GOP de la source (souvent 1-2 s chez les fournisseurs IPTV) est la limite basse incompressible, sauf à démarrer sur une image non clé.
- Objectif raisonnable, à valider par mesure : TS live sur HTTP en 1-2 s sur boîtier Android correct, 2-3 s en HLS.

### Gaps
- Pas de chiffres indépendants récents (2024-2026) sur le zapping des apps OTT/IPTV (Mux et Bitmovin non consultés, budget d'appels atteint).
- `max_connections` Xtream : pas de doc officielle consultée (l'API Xtream n'a pas de doc publique officielle).

## 5. Intégration React Native : expo-video, react-native-video v7 (Nitro), wrappers Nitro/JSI, SurfaceView contre TextureView sur TV, sortir le JS de la boucle de lecture

### Takeaway
expo-video (SDK 58) couvre PiP, Now Playing, AirPlay, bufferOptions, pistes, `replaceAsync` et le choix de surface Android, ce qui suffit comme lecteur principal. react-native-video v7 (Nitro, `useVideoPlayer`/`VideoView`) était encore en bêta selon les sources trouvées. Pour le zapping et le watchdog, la meilleure voie est un module natif (Nitro ou Expo Module) qui possède le lecteur, la reconnexion et les métriques, le JS n'envoyant que des intentions.

### Cited Findings
- expo-video SDK 58 (paquet ~58.0.14) : ExoPlayer sous Android, AVPlayer/AVKit sous iOS. `surfaceType` vaut `surfaceView` (par défaut, plus performant) ou `textureView` (recommandé pour les vues vidéo superposées). Il ne doit pas changer à l'exécution. Problème connu avec des vues `cover` superposées — [Expo docs, expo-video](https://docs.expo.dev/versions/latest/sdk/video/)
- expo-video : `replaceAsync` charge la source hors du thread UI sous iOS, `replace` synchrone va être déprécié. `bufferOptions` sous Android et iOS. Types de contenu `auto/progressive/hls/dash/smoothStreaming` (DASH/Smooth uniquement sous Android) — [Expo docs, expo-video](https://docs.expo.dev/versions/latest/sdk/video/)
- react-native-video v7 : construit sur Nitro Modules, API `useVideoPlayer` + `VideoView` (API refaite de zéro). Demande RN ≥ 0.75 et react-native-nitro-modules ≥ 0.31.10. Sous RN < 0.80, la gestion d'erreurs Android demande un patch Nitro. Installation via `@beta`, encore en développement actif selon le README — [README react-native-video (jsDelivr)](https://cdn.jsdelivr.net/gh/thewidlarzgroup/react-native-video@master/README.md), [Guide de migration v7 (Mintlify)](https://www.mintlify.com/TheWidlarzGroup/react-native-video/migration/v7-migration), [socket.dev 7.0.0-beta.6](https://socket.dev/npm/package/react-native-video/overview/7.0.0-beta.6)
- Media3 1.12.0-rc01 corrige PlayerSurface en mode SurfaceView sur Android ≤ 11 (fond noir) — [androidx/media releases](https://github.com/androidx/media/releases)

### Inferences
- SurfaceView par défaut sur TV et Fire TV : composition matérielle, moins de copies GPU, compatible avec le tunneling et le HDR. TextureView seulement pour des besoins précis (animations ou transformations de la vidéo, multi-vue superposée). Sur Fire TV avec 1-2 Go de RAM, TextureView coûte en mémoire GPU et en batterie.
- Sortir le JS de la boucle : déplacer le watchdog de blocage live dans le natif (timer natif sur l'état buffering/position, reconnexion avec backoff, rotation d'URL TS → m3u8). Le JS ne reçoit que des événements agrégés : état, erreur classée, TTFF. Un module Nitro ou Expo Module dédié « LivePlayerController » qui garde un lecteur unique réutilisé convient mieux qu'un composant vidéo générique.
- Le statut de react-native-video v7 fin 2026 n'est pas confirmé (les sources trouvées parlent de bêta). Pas de migration sans bénéfice net : expo-video couvre déjà PiP, Now Playing et AirPlay.
- react-native-tvos 0.86 avec New Architecture est compatible Nitro et Expo Modules. Le focus TV n'a pas d'effet sur la surface vidéo native.

### Gaps
- Statut stable de react-native-video v7 fin 2026 et prise en charge de tvOS : non confirmés.
- Prise en charge de tvOS par expo-video : « nombreuses props », mais liste exacte (PiP tvOS ? AirPlay ?) non détaillée.
- Pas de source consultée sur un wrapper Nitro de libVLC/KSPlayer.

## 6. Chromecast (CAF, receiver personnalisé pour MPEG-TS ?), AirPlay avec TS HTTP, multi-vue (2-4 flux), enregistrement/timeshift sur l'appareil

### Takeaway
Le Cast Web Receiver accepte HLS, DASH, Smooth et le téléchargement progressif, avec MP2T dans la liste des conteneurs. Le MKV n'y figure pas, et le HEVC en TS n'est pas pris en charge sur Chromecast with Google TV. Le TS brut progressif n'est pas confirmé. Envoyer l'URL HLS est donc la voie sûre, et un receiver personnalisé (CAF + mpegts.js, par exemple) est l'option pour le TS brut. AirPlay vidéo dépend d'AVPlayer : le TS brut n'y passe pas sans repackaging.

### Cited Findings
- Cast : conteneurs MP2T, MP3, MP4, OGG, WAV, WebM (pas de MKV). Protocoles du Web Receiver SDK : MPEG-DASH, SmoothStreaming, HLS, téléchargement progressif sans adaptation. Les protocoles adaptatifs demandent le CORS — [Google Cast, Supported Media](https://developers.google.com/cast/docs/media)
- Chromecast with Google TV : HEVC Main/Main10 jusqu'au niveau 5.1, mais « HEVC is not supported on Transport Stream containers ». AC-3 passthrough pris en charge par le Web Receiver SDK. Google TV Streamer : Dolby Atmos sans passthrough — [Google Cast, Supported Media](https://developers.google.com/cast/docs/media)
- expo-video sous iOS expose AirPlay (`VideoAirPlayButton`, `allowsExternalPlayback`, événement de statut) — [Expo docs, expo-video](https://docs.expo.dev/versions/latest/sdk/video/)
- AVPlayer ne lit pas le TS brut sur HTTP hors HLS (voir section 2) — [Apple Developer Forums 113063](https://developer.apple.com/forums/thread/113063)

### Inferences
- Cast : envoyer en priorité l'URL `.m3u8` Xtream avec `contentType` HLS et `hlsSegmentFormat` TS au Default Media Receiver. Les serveurs Xtream envoient rarement les en-têtes CORS, or le HLS adaptatif sur Cast en a besoin : un receiver personnalisé ne règle pas ce point (il faudrait un proxy). C'est une cause probable d'échecs à prévoir et à documenter pour l'utilisateur.
- AirPlay : avec le moteur VLC, pas d'AirPlay vidéo natif (seule la recopie d'écran marche). Quand l'URL HLS existe, passer la session AirPlay par AVPlayer.
- Multi-vue 2-4 flux : faisable seulement sur des boîtiers Android TV puissants (plusieurs instances MediaCodec, en général 2 décodeurs matériels 1080p ou plus selon le SoC). Sur Fire TV avec 1-2 Go, en rester à 2 flux SD/HD au maximum, souvent avec TextureView ou SurfaceView multiples. Chaque flux consomme une connexion Xtream : c'est la limite la plus dure. À vérifier par appareil avec `MediaCodecInfo.CodecCapabilities.getMaxSupportedInstances()` (non vérifié dans cette session).
- Enregistrement/timeshift sur l'appareil : en TS live, l'enregistrement revient à écrire le flux HTTP sur disque. Le timeshift local demande un tampon circulaire et une lecture depuis le fichier, ce qui monopolise la connexion. Le rattrapage serveur (URL `timeshift` Xtream) est plus simple et ne prend pas de stockage, à privilégier. Le Media3 1.9 « preload vers cache disque » ne s'applique pas au live.

### Gaps
- Le Cast avec TS brut progressif (`video/mp2t` sans playlist) n'est pas confirmé par la doc. Il faut le tester sur un appareil réel (aucun Chromecast dans la liste d'appareils de test connue).
- Multi-vue sur Tizen/webOS (plusieurs instances AVPlay, multiview Samsung) : pas de source obtenue.
- Pas de source consultée sur l'enregistrement local dans les apps IPTV concurrentes.
