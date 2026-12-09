# Contraintes techniques et règles de distribution par plateforme TV et mobile (NexusPlayer, 2026-2027)

Périmètre : lecteur IPTV sans contenu fourni (l'utilisateur apporte ses listes Xtream/M3U). Recherche menée le 9 déc. 2026, avec 15 requêtes web au total. Les faits sont sourcés. Les inférences et les connaissances antérieures non revérifiées sont séparées et signalées. Aucun fournisseur de contenu pirate n'est nommé. Seuls des noms d'applications « lecteur » génériques sont cités quand une source les mentionne.

## 1. Runtime, langages, moteur web, matériel, WebAssembly, stockage

### Takeaway
Les TV Samsung et LG embarquent un Chromium figé par millésime. On passe de M85/M87 (2022) à M130/M132 (2026), donc une app web qui vise 2022+ doit cibler environ Chromium 85. Fire TV se divise désormais en Fire OS (Android, APK) et Vega OS (Linux, React Native 0.83 fourni par l'OS, aucun APK). Aucune source officielle consultée ne documente WebAssembly SIMD/threads, les quotas ou la mémoire par app sur Tizen et webOS : c'est le principal trou à combler par des tests sur appareil.

### Cited Findings
**Samsung Tizen (moteur web par millésime)**
- 2026 = Tizen 10.0 / Chromium M130 ; 2025 = Tizen 9.0 / M120 ; 2024 = Tizen 8.0 / M108 ; 2023 = Tizen 7.0 / M94 ; 2022 = Tizen 6.5 / M85 ; 2021 = Tizen 6.0 / M76 ; 2020 = Tizen 5.5 / M69 — [Samsung Web Engine Specifications](https://developer.samsung.com/smarttv/develop/specifications/web-engine-specifications.html)
- Stockage hors ligne d'après la même page : IndexedDB « Yes » sur 2024, 2025 et 2026, Web SQL « Yes » sur 2024 à 2026. Quota Management API et Service Worker API sont « Yes » uniquement en 2026 (« No » en 2024 et 2025) — [Samsung Web Engine Specifications](https://developer.samsung.com/smarttv/develop/specifications/web-engine-specifications.html)
- Les parties lues de la page ne mentionnent ni WebAssembly SIMD/threads, ni limite mémoire, ni valeur de quota. La page fait environ 168 000 caractères. Une portion (de 100 000 à 168 000) a été lue et ne contient que des tableaux CSS — [Samsung Web Engine Specifications](https://developer.samsung.com/smarttv/develop/specifications/web-engine-specifications.html)

**LG webOS (moteur web par version)**
- webOS 5.x (2020) = Chromium 68 ; 6.x (2021) = 79 ; webOS 22 = 87 ; 23 = 94 ; 24 = 108 ; 25 = 120 ; 26 = 132 — [LG webOS TV Web API and Web Engine](https://webostv.developer.lge.com/develop/specifications/web-api-and-web-engine)
- La page ne mentionne ni WebAssembly ni limite mémoire ou stockage. Elle précise que les apps packagées (schéma file://) ne gèrent pas les cookies, contrairement aux apps hébergées (HTTP/HTTPS), et que le cache du moteur ne vit que pendant l'exécution — [LG webOS TV Web API and Web Engine](https://webostv.developer.lge.com/develop/specifications/web-api-and-web-engine)

**Amazon Fire TV : Fire OS contre Vega OS**
- Vega OS est un système Linux, pas Android. Les APK Fire OS n'y tournent pas, et React Native est le framework principal. Le runtime React Native est fourni par l'OS et partagé : on ne l'embarque pas dans l'app. Le code natif passe par des Turbo Modules C++. Les bibliothèques à code natif Android exigent un portage `@amazon-devices/*` ou un remplaçant. Le code ExoPlayer ne se porte pas — [Amazon Vega RN overview](https://developer.amazon.com/docs/vega/0.24/vega-rn-overview) ; [Guide to building for Fire TV on Vega OS (juil. 2026)](https://developer.amazon.com/apps-and-games/blogs/2026/07/guide-to-building-for-fire-tv-on-vega-os)
- Vega SDK 2.0 et Vega OS 2.0 sont en disponibilité générale depuis le 29 oct. 2026. Le SDK embarque **React Native 0.83** (React 19, React Compiler, React Native DevTools), et les apps en 0.72 sont invitées à migrer. Vega OS 2.0 est « déployé sur tous les Fire TV sous Vega ». Les changements cassants sont réservés à une version majeure annuelle. De nouvelles API natives permettent la planification de tâches (« task scheduling ») et des composants UI personnalisés — [Vega 2.0 SDK launch](https://developer.amazon.com/apps-and-games/blogs/2026/10/vega-2-0-sdk-launch)
- Amazon publie un outil (« ADBT ») pour porter une app TV vers React Native/Vega — [Port your TV app to React Native with ADBT (oct. 2026)](https://developer.amazon.com/apps-and-games/blogs/2026/10/port-your-tv-app-to-react-native-with-adbt)
- Les apps Vega peuvent aussi utiliser une WebView (le blog cite « beyond React Native or WebView ») — [Vega 2.0 SDK launch](https://developer.amazon.com/apps-and-games/blogs/2026/10/vega-2-0-sdk-launch)

### Inferences
- **Socle web commun Samsung + LG pour 2022+** : viser Chromium 85 (Tizen 6.5) suffit à couvrir LG webOS 22 (Chromium 87). Pour 2021, il faut descendre à Chromium 76 (Samsung) ou 79 (LG). Pour 2020, à Chromium 68/69. Les fonctions WebAssembly de base existent dans Chromium depuis la version 57. Le SIMD Wasm n'est activé par défaut qu'à partir de Chromium 91 environ et les threads Wasm demandent SharedArrayBuffer (connaissance antérieure, non revérifiée ici). Conséquence probable : un build Wasm **sans SIMD ni threads** pour Tizen 6.5/webOS 22, et un build SIMD optionnel pour 2023+ (M94+), à valider sur appareil.
- Les Service Workers n'étant annoncés qu'à partir de Tizen 2026, l'architecture TV ne doit pas en dépendre. IndexedDB, disponible partout sur la plage 2024-2026, est le stockage local à retenir pour l'index des listes (à confirmer pour 2022 et 2023).
- React Native 0.83 sur Vega est plus ancien que react-native-tvos 0.86 utilisé par NexusPlayer. Le code partagé devra rester compatible 0.83 ou passer par une couche d'abstraction. Le cœur Rust (uniffi) ne peut pas être réutilisé tel quel sur Vega : il faudrait un Turbo Module C++ appelant une bibliothèque Rust compilée pour la cible Linux/ARM de Vega (faisabilité non confirmée par une source).
- Mémoire et CPU typiques des TV 2022-2026 : aucune source officielle trouvée. D'après des connaissances antérieures non revérifiées, les TV d'entrée de gamme ont environ 1,5 à 2 Go de RAM totale et le budget réellement disponible pour une app web est bien plus faible. Il faut donc indexer de grosses listes (plus de 100 000 entrées) en flux, sans tout garder en mémoire JS.

### Gaps
- Mémoire maximale par app (Tizen, webOS, Vega, tvOS), quotas IndexedDB effectifs, support Wasm SIMD/threads/SharedArrayBuffer (COOP/COEP sur apps packagées) : non documentés dans les pages consultées. **À mesurer sur la TV Samsung de test**.
- Hisense VIDAA (V Home OS) : version du moteur web et SDK non recherchées faute de budget.
- Roku : non couvert (BrightScript/SceneGraph, connaissance antérieure seulement).
- tvOS, iOS et Android : limites mémoire et matériel non revérifiés dans cette session.

## 2. Exécution en arrière-plan, démarrage, télécommande et focus, voix

### Takeaway
Seul Vega annonce, dans les sources consultées, une API de planification de tâches. Aucune source consultée ne garantit qu'une app TV web (Tizen ou webOS) puisse continuer un import en arrière-plan. L'architecture doit supposer que l'import ne progresse qu'au premier plan sur TV et qu'il reprend là où il s'était arrêté.

### Cited Findings
- Vega 2.0 expose des API natives de « task scheduling » utilisables depuis une app React Native — [Vega 2.0 SDK launch](https://developer.amazon.com/apps-and-games/blogs/2026/10/vega-2-0-sdk-launch)
- Apple TV : une app doit être utilisable avec la seule Siri Remote (ou une manette tierce), sans autre périphérique obligatoire (guideline 2.4.3) — [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/)
- LG : le cache du moteur web n'est conservé que pendant l'exécution du moteur — [LG Web Engine](https://webostv.developer.lge.com/develop/specifications/web-api-and-web-engine)

### Inferences
- Les éléments suivants viennent de connaissances antérieures non revérifiées ici :
  - iOS limite fortement l'arrière-plan (BGTaskScheduler, à discrétion du système). tvOS est encore plus restrictif.
  - Android autorise WorkManager et les services au premier plan, avec des restrictions sur les types de service depuis Android 14.
  - Les TV Tizen et webOS suspendent ou tuent généralement les apps web passées en arrière-plan (multitâche limité).
- Conception recommandée :
  - un import incrémental et repris par points de contrôle (pas de reprise à zéro) ;
  - un affichage partiel dès les premières catégories ;
  - sur Android et Fire OS, WorkManager ou un service au premier plan ;
  - sur Vega, l'API de planification ;
  - sur iOS, BGProcessingTask en simple bonus.
- Exigences de temps de démarrage, API focus/télécommande (Tizen `tizen.tvinputdevice`, touches webOS, Magic Remote pointeur) et recherche vocale : non revérifiées dans cette session.

### Gaps
- Durée maximale de démarrage exigée en certification Samsung, LG ou Amazon : non trouvée (la checklist UX Samsung existe mais son contenu n'a pas été lu).
- Intégration de la recherche vocale (Bixby, LG ThinQ, Alexa sur Vega, Siri sur tvOS) : non recherchée.

## 3. Revue des stores et politiques IPTV

### Takeaway
La pression des ayants droit sur les lecteurs IPTV « génériques » s'est fortement accrue en 2026. Apple et Google ont retiré 36 applis IPTV, dont des lecteurs connus sans contenu propre. Apple s'appuie sur les guidelines 5.2.2 et 5.2.3, qui exigent une autorisation « sur demande ». Amazon a supprimé le sideload sur les nouveaux Fire TV Vega. Samsung et LG n'ont pas de règle IPTV publique trouvée, mais leur revue est opaque : les refus ne sont expliqués qu'en Q&A privée.

### Cited Findings
**Apple (iOS, iPadOS, tvOS)**
- Guideline 5.2.3 : « Apps should not facilitate illegal file sharing or include the ability to save, convert, or download media from third-party sources … Streaming of audio/video content may also violate Terms of Use, so be sure to check before your app accesses those services. Authorization must be provided upon request. » — [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/)
- Guideline 5.2.2 : une app qui accède à du contenu d'un service tiers ou l'affiche doit y être autorisée, et « Authorization must be provided upon request » — [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/)
- Des développeurs signalent en 2025-2026 des rejets 5.2.3 pour de simples lecteurs radio de flux publics, avec une application incohérente (app approuvée sur iOS, rejetée sur macOS) — [Apple Dev Forums 845230](https://developer.apple.com/forums/thread/845230) ; [Apple Dev Forums 807128](https://developer.apple.com/forums/thread/807128) ; [Apple Dev Forums 837349](https://developer.apple.com/forums/thread/837349)
- Un compte a été signalé pour résiliation en invoquant notamment 5.2.3 (sans lien IPTV avéré) — [Apple Dev Forums 767063](https://developer.apple.com/forums/thread/767063)

**Apple et Google : retrait de lecteurs IPTV (mars 2026)**
- Le 5 mars 2026, 36 applis liées à l'IPTV ont été retirées de Google Play et de l'App Store, avec plus de 26 millions de téléchargements cumulés. Le retrait suit une offensive anti-piratage des ayants droit sportifs pendant la Coupe du monde T20 de cricket 2026. Parmi elles figurent des apps qui se présentent comme simples « lecteurs IPTV », par exemple Televizo, IPTV Smarters Pro, XCIPTV, VU IPTV Player et XTV Ultra IPTV Media Player. Les ayants droit affirment qu'elles servent souvent à charger des listes illégales — [4gnews.pt (5 mars 2026)](https://4gnews.pt/iptv-pirata-36-apps-muito-populares-desapareceram-do-android-e-ios/)

**Google Play et Google TV**
- Aucune politique Play spécifique à l'IPTV n'a été trouvée. Les retraits relèvent de l'application des règles de propriété intellectuelle et de contenu restreint. Pages de référence : [Restricted Content](https://support.google.com/googleplay/android-developer/answer/15759508) ; [Updated policies](https://support.google.com/googleplay/android-developer/answer/17134731?hl=en)
- Sur Google TV, Play Protect désinstalle automatiquement des APK IPTV sideloadés en affichant un avertissement de sécurité. Source secondaire, peu fiable (site orienté sideload) — [troypoint.com](https://troypoint.com/google-tv-uninstalling-harmful-apps-heres-how-to-fix/)
- Google a mené une purge massive d'applis à faible contenu (environ 1,6 million), sans lien direct avec l'IPTV — [IBTimes UK](https://www.ibtimes.co.uk/google-play-slashes-16-million-apps-brutal-crackdown-low-quality-content-1733262)

**Amazon Fire TV**
- Le Fire TV Stick 4K Select (2025) tourne sous Vega OS et **ne permet ni le sideload ni l'app Downloader**. Amazon a confirmé que tous les futurs Fire TV Stick seront sous Vega OS. Repères donnés : un nom en « Select » signifie Vega, et une version d'OS commençant par 1 ou 2 aussi — [AFTVnews : Fire TV sans sideload](https://www.aftvnews.com/these-are-the-fire-tvs-that-dont-support-sideloading-or-downloader-due-to-vega-os-replacing-fire-os/) ; [AFTVnews tag sideload](https://www.aftvnews.com/tag/sideload/)
- Un sideload en mode développeur via une CLI de type ADB resterait possible sur Vega. Les sources divergent : AFTVnews et Digital Trends parlent de blocage, Tom's Guide et Android Authority de limitation — [Tom's Guide](https://www.tomsguide.com/entertainment/streaming-devices/amazon-kills-fire-stick-sideloading-apparently-malware-and-piracy-are-to-blame) ; [Digital Trends](https://www.digitaltrends.com/home/amazons-new-fire-sticks-are-turning-sideloading-into-a-thing-of-the-past/) ; [Android Authority](https://www.androidauthority.com/amazon-fire-tv-vega-os-3615435/)
- Clubic présente Vega OS comme un « sérieux frein à l'IPTV pirate » — [Clubic](https://clubic.com//actualite-583654-vega-os-un-tournant-pour-le-fire-tv-et-un-serieux-frein-a-l-iptv-pirate.html)

**Samsung (Seller Office)**
- En cas de problème à la revue de base, le statut du groupe de modèles passe à « Rejected » — [Samsung Seller Office : changing application status](https://developer.samsung.com/tv-seller-office/guides/applications/changing-application-status.html)
- Samsung ne communique pas le motif exact sur le forum public : il renvoie au support technique et à la Q&A 1:1 du Seller Office — [Tizen forum](https://developer.tizen.org/node/26938) ; [Samsung forum](https://forum.developer.samsung.com/t/samsung-app-is-not-approved/31431)
- Une app qui ne respecte pas la checklist UX peut être rejetée — [Samsung UX Checklist](https://developer.samsung.com/SmartTV/design/ux-checklist.html) ; [Launch checklist](https://developer.samsung.com/smarttv/develop/distribute/launch-checklist.html)
- Antécédent ancien (2017, non vérifié) : une app IPTV a été retirée du store Samsung sans préavis, selon des utilisateurs qui évoquent une plainte de diffuseur — [Samsung EU Community](https://eu.community.samsung.com:443/t5/tv/hey-where-is-ss-iptv-app-gone/td-p/224500) (ancien)

**LG (Seller Lounge)**
- Une self-checklist est obligatoire. Sans elle, ou si elle est insuffisante, l'app peut être rejetée sans passer en QA. Une app qui échoue aux tests est renvoyée avec la liste des problèmes — [LG App Self Checklist](https://webostv.developer.lge.com/distribute/app-self-checklist) ; [LG App Approval Process](https://webostv.developer.lge.com/distribute/app-approval-process)

### Inferences
- Formulation et comportement qui ont le plus de chances d'être acceptés (inférence fondée sur 5.2.2/5.2.3 et sur la vague de retraits) :
  - aucune liste, chaîne ou URL préchargée ;
  - aucun lien vers des vendeurs de listes ;
  - aucun visuel de chaînes premium ou de sport dans les captures du store ;
  - une description du type « lecteur multimédia pour vos propres listes M3U/Xtream ; aucun contenu fourni » ;
  - un compte de démonstration pour la revue qui pointe vers des flux libres de droits ou légaux (par ex. flux de test publics) ;
  - un mécanisme de signalement ou de retrait.
- **Risque majeur pour 2027** : être présent sur Google Play et l'App Store ne protège pas d'un retrait sur plainte d'un ayant droit, même pour un lecteur sans contenu. Il faut prévoir une distribution de secours (APK direct pour Android et Fire OS, site web pour l'activation) et ne pas lier la licence à un seul store.
- Sur Vega, l'absence de sideload pour le grand public rend l'Amazon Appstore incontournable pour les futurs Fire TV Stick.

### Gaps
- Règles écrites d'Amazon Appstore sur les lecteurs IPTV : non trouvées dans le budget.
- Règles de contenu Samsung et LG visant explicitement l'IPTV : aucune trouvée publiquement.
- Retraits spécifiques à l'IPTV sur le store Samsung ou LG en 2025-2026 : pas de source trouvée.
- TorrentFreak n'a pas été consulté directement.

## 4. Monétisation, activation et transfert de licence

### Takeaway
Le paiement intégré varie fortement selon la plateforme. LG ne fournit plus de facturation in-app et recommande Paymentwall. Apple impose l'achat in-app pour débloquer des fonctions et interdit les clés de licence. Un modèle « activation par code/QR sur site web » reste courant sur TV, mais il est incompatible avec Apple, sauf dans les limites du régime « reader app ».

### Cited Findings
- **LG** : « The LG Billing Service for In-App Purchase is no longer provided ». LG recommande la solution de Paymentwall pour le contenu payant — [LG webOS TV In-App Purchase](https://webostv.developer.lge.com/develop/guides/in-app-purchase)
- **Apple 3.1.1** : déverrouiller des fonctions (abonnements, version complète, contenu premium) exige l'achat in-app. Les apps ne peuvent pas utiliser leurs propres mécanismes comme les « license keys » ou les « QR codes » — [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/)
- **Apple 3.1.3(a)** (reader apps : vidéo, musique, etc.) : elles permettent l'accès à du contenu ou à des abonnements achetés ailleurs. Un lien externe est possible via l'External Link Account Entitlement. Sur le storefront US, l'entitlement n'est plus nécessaire pour mettre des boutons ou liens externes — [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/)
- **Samsung** : aucune source trouvée sur Samsung Checkout ni sur les règles d'achat in-app pour une app IPTV (recherche infructueuse) — [résultats Seller Office](https://developer.samsung.com/tv-seller-office/overview.html)

### Inferences
- Un lecteur IPTV n'est probablement pas une « reader app », puisqu'il ne donne pas accès à du contenu acheté auprès du développeur. Sur iOS et tvOS, il faut donc partir sur un achat in-app Apple (achat unique ou abonnement) pour débloquer les fonctions premium. Le modèle « payer sur le site puis entrer un code d'activation » est risqué sur iOS et tvOS à cause de 3.1.1.
- Sur Samsung, LG, VIDAA et Fire OS, le modèle du marché est typiquement une activation par adresse MAC ou identifiant d'appareil avec paiement web. Il doit être vérifié contre les règles de chaque store, car aucune source n'a été trouvée ici.
- Le transfert de licence est recommandé via un compte NexusPlayer (pas seulement l'identifiant matériel), pour survivre aux changements de TV et aux retraits de store.

### Gaps
- Samsung Checkout et DPI : disponibilité, commission, abonnements. Non trouvés.
- Amazon IAP sur Vega (API, abonnements) et Google Play Billing sur Google TV : non vérifiés dans cette session.
- VIDAA : paiements in-app non recherchés.

## 5. Parts de marché et priorisation 2027 (Europe, MENA, Turquie, Amérique du Nord)

### Takeaway
En Europe, Google TV mène (environ 32 % en 2025 selon Omdia), Tizen suit (environ 23 %), et VIDAA dépasse webOS. En Amérique du Nord, Tizen est deuxième avec environ 17 % et VIDAA représente environ 6 %. Priorité suggérée : Android TV/Google TV et Fire OS (déjà couverts par React Native), puis Samsung, puis LG ou VIDAA. VIDAA mérite d'être réévalué à la hausse.

### Cited Findings
- Europe : Google TV à environ 32 % en 2025, projeté à 26 % en 2030. VIDAA, Titan OS et TiVo cumulés passent de 21 % (2025) à 28 % (2030) — [VideoWeek, 22 avr. 2026, données Omdia](https://videoweek.com/2026/04/22/google-tv-to-lose-european-market-share-to-vidaa-titan-os-and-tivo-suggests-omdia-data/)
- Europe : VIDAA devait dépasser webOS en livraisons en 2025, et Tizen et webOS perdent progressivement des parts — [Business Wire / Omdia, 15 avr. 2026](https://www.businesswire.com/news/home/20260415032885/en/Omdia-VIDAA-Set-to-Overtake-LGs-webOS-in-Europe-as-Chinese-TV-Brands-Gain-Ground) ; [CSI Magazine](https://csimagazine.com/csi/VIDAA-poised-to-surpass-webOS-in-Europe.php)
- Europe : Tizen devrait se stabiliser autour de 23 % — [9to5Google](https://9to5google.com/?p=712995)
- Amérique du Nord (prévision Omdia) : Tizen à 17 % en 2025 puis 16 % en 2029, deuxième OS TV. VIDAA passe de 6 % (2025) à près de 8 % (2029) — [Business Wire / Omdia, 29 oct. 2025](https://www.businesswire.com/news/home/20251029451188/en/)
- Amérique du Nord : Omdia prévoit une domination de Walmart (via VIZIO) sur l'OS CTV — [VideoWeek](https://videoweek.com/2026/04/22/google-tv-to-lose-european-market-share-to-vidaa-titan-os-and-tivo-suggests-omdia-data/)
- VIDAA a été renommé « V Home OS » au CES 2026 — [Business Wire / Omdia, 21 avr. 2026](https://www.businesswire.com/news/home/20260421901662/en/Omdia-Emerging-TV-OS-Platforms-Forecast-to-Capture-28-of-European-Market-by-2030)
- Analyse Omdia de juillet 2026 sur la « guerre des plateformes » TV OS — [Omdia blog](https://omdia.tech.informa.com/blogs/2026/july/the-smart-tv-data-and-platform-war-reshaping-the-tv-os-market) ; [IBC](https://www.ibc.org/distribution-consumption/news/smart-tv-data-and-platform-war-reshapes-the-tv-os-market-report/22794)

### Inferences
- Les chiffres européens sont des projections et non des valeurs réelles 2025. Ils portent sur les livraisons de TV, pas sur le parc installé. Le parc installé reste plus favorable à Samsung et LG.
- Pour un lecteur IPTV, il faut aussi tenir compte des boîtiers et clés : Fire TV, Google TV Streamer, boîtiers Android. Ils pèsent beaucoup dans l'usage IPTV mais ne figurent pas dans ces parts « OS de téléviseur ». Avec la fin du sideload sur Vega, la part Fire TV de 2027 basculera progressivement vers l'Appstore.
- Pour la région MENA et la Turquie, aucune donnée sourcée n'a été trouvée. Hisense (VIDAA) et les marques chinoises y sont probablement fortes, mais c'est une inférence.

### Gaps
- Parts de marché TV OS pour la région MENA et la Turquie : aucune source.
- Parts Roku en Europe et en Amérique du Nord : non chiffrées dans les sources consultées.
- Parc installé (et non livraisons) par OS : non trouvé.

## 6. Tests : émulateurs, simulateurs, débogage

### Takeaway
Vega fournit un appareil virtuel (Vega Virtual Device) avec le SDK, et Vega Studio s'intègre à VS Code. Pour Samsung et LG, les outils d'émulation n'ont pas été revérifiés dans cette session.

### Cited Findings
- Vega : le SDK installe le Vega Virtual Device. L'alternative matérielle est le Fire TV Stick 4K Select. L'outillage passe par Vega Studio (extension VS Code) et la CLI Vega — [Amazon Vega RN overview](https://developer.amazon.com/docs/vega/0.24/vega-rn-overview) ; [Guide to building for Fire TV on Vega OS](https://developer.amazon.com/apps-and-games/blogs/2026/07/guide-to-building-for-fire-tv-on-vega-os)
- Vega 2.0 apporte React Native DevTools — [Vega 2.0 SDK launch](https://developer.amazon.com/apps-and-games/blogs/2026/10/vega-2-0-sdk-launch)

### Inferences
- Les points suivants viennent de connaissances antérieures non revérifiées :
  - Samsung propose Tizen Studio avec un émulateur TV et le débogage distant via Chrome DevTools en mode développeur TV (sdb).
  - LG propose le webOS TV Simulator (l'ancien émulateur VirtualBox étant déprécié) et le débogage via ares-inspect.
  - Apple fournit le simulateur tvOS dans Xcode.
  - Google fournit des AVD Android TV et Google TV.
- Pour NexusPlayer, la TV Samsung disponible permet de valider Wasm et la mémoire en conditions réelles. LG et VIDAA ne peuvent être testés que via simulateur, aucun achat n'étant prévu. Vega peut être testé via le Virtual Device.

### Gaps
- Disponibilité actuelle (2026) de l'émulateur Tizen pour Tizen 9 et 10, et fidélité du simulateur webOS pour la lecture vidéo (AVPlay et lecteur natif webOS non émulés ?) : non vérifiées.
- Outils VIDAA (simulateur, mode développeur) : non recherchés.
- Recherches non réalisées faute de budget (15 requêtes) : Roku, VIDAA, iOS/iPadOS et Android téléphones en détail (arrière-plan, mémoire), exigences de démarrage, voix.
