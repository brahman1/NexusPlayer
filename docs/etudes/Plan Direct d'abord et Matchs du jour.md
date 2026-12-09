# Plan : Direct d'abord, Matchs du jour, films et séries à la demande

Écrit le 9 décembre 2026. Il s'appuie sur l'étude [Etude de la source reelle 2026-12-09.md](Etude%20de%20la%20source%20reelle%202026-12-09.md) et sur les décisions prises avec le propriétaire.

## Le but

Une première installation où :
- le Direct est utilisable et cherchable en une minute ;
- un match se lance en deux gestes, dans la langue choisie au moment même ;
- les films et séries arrivent quand l'utilisateur le décide, sans ralentir l'app.

## Les décisions prises

- La première installation montre toujours que quelque chose avance : une barre de progression et un compteur réel, jamais une durée devinée.
- On demande explicitement si l'on charge les films et séries. L'app oriente le choix (une option en ambre) : cette nuit vers 3 h sur Android TV et Fire TV, pendant la recharge sur iPhone. Sur Samsung et LG, tout se charge directement, après le Direct.
- Ceux qui répondent « seulement le direct » reçoivent un rappel : au bon moment (Films & Séries ouvert, film cherché), et une fois après une semaine.
- **La langue n'est jamais un filtre.** On peut regarder un match sur beIN AR, le suivant sur beIN FR, un autre sur DAZN ES. La préférence de langue ne change que l'ordre d'affichage, et toutes les versions restent visibles.

## Ce qui existe déjà et sert de base

| Élément | Où |
|---|---|
| Lecture des noms de chaînes événement (match, état, heure, compétition) | `src/services/sportEvents.ts` |
| Événements vides | `deadEventStations`, `isDeadSportEvent` |
| Matchs de la soirée et cartes de match | `tonightMatches`, `MatchCard.tsx` (Accueil) |
| Langue et qualité d'une chaîne | `core/src/normalize.rs` / `src/aggregation/normalize.ts`, règles dans `src/aggregation/rules.ts` |
| Copies d'une chaîne jamais fusionnées entre langues | `src/aggregation/matching.ts` (`different-live-editions`) |
| Films et séries regroupés par l'identifiant TMDB du fournisseur, si le titre ou l'année concordent | `src/aggregation/matching.ts` |
| Versions d'un film (« VF · HD ») | `src/services/mediaCopies.ts` |
| Rangée des ajouts récents | `catalogOverview` (`AggregationRepository.ts`) |
| Versions d'une chaîne dans le lecteur | menu « ⋯ › Versions » (`LivePlayerChrome.tsx`) |

Une partie du travail consiste donc à brancher et réordonner, pas à tout recréer.

## Règles de travail

- Commits locaux par thème. Aucun envoi sur GitHub, aucun build EAS sans accord explicite.
- Chaque lot passe `npm run typecheck`, `npm run lint`, `npx jest`, `node scripts/i18n-extract.cjs` et les `verify:*` concernés.
- **Pas de mesure de vitesse pendant les lots.** Une seule campagne de mesures à la fin (voir « Vérification finale »).
- Aucun nom de chaîne, de film ou de programme de la source réelle dans les tests, la documentation ou les commits. Les tests utilisent des données inventées et le faux serveur local (`scripts/fake-xtream-server.cjs`, compte bench).

---

## Lot 1 — Supprimer la lenteur pendant l'import

**But :** l'interface reste fluide pendant le téléchargement des films et séries, et les chaînes sont cherchables sans attendre les films.

1. **Fusionner `feature/db-lean` dans `feature/accounts-subscriptions`.**
   - Elle apporte la base V38 allégée, la fenêtre du guide de -1 à +7 jours et l'import reprenable section par section.
   - Résoudre les conflits éventuels avec la refonte : écrans touchés par les deux branches, `preferences.ts`.
2. **Lire les listes hors du fil de l'interface.**
   - Aujourd'hui, `XtreamSectionReader.push` et `finish` (`core/src/xtream.rs`) sont synchrones : la lecture JSON de chaque morceau tourne sur le fil JavaScript.
   - Les rendre asynchrones dans l'export uniffi, comme `store_xtream_section`, pour que la lecture tourne sur un fil du cœur.
   - Adapter `src/services/xtreamSectionDownload.native.ts`. Le morceau suivant attend la fin du précédent, pour garder l'ordre et limiter la mémoire.
   - Régénérer les liaisons (`npm run core:android` et la chaîne iOS) ; `npm run verify:core-xtream` doit rester identique.
3. **Classer section par section, sans tout relancer.**
   - Aujourd'hui, `invalidateCatalogData()` lance `aggregationRepository.ensure()` (`AppBootstrap.tsx`) après les chaînes, puis le classement s'interrompt et repart à l'arrivée des films, puis des séries (« Catalog changed during aggregation »).
   - Pendant un import, ne lancer le classement qu'une fois une section enregistrée, et ne classer que les entrées nouvelles de cette section.
   - Signal à prévoir : un état « import en cours » lu par `ensure()`. La révision du catalogue reste la garantie de cohérence.
   - Construire l'index de recherche des **chaînes** dès leur classement terminé. Celui des films et séries vient après eux. `indexSearch()` doit pouvoir indexer une seule famille de contenus.
4. **Écrire par lots.**
   - `storeXtreamSectionFromCore` écrit une section entière dans une seule transaction exclusive (`XtreamImportRepository.ts`).
   - Pour les films et séries, écrire par lots de quelques milliers de lignes, en rendant la main entre deux. L'import reprenable de `feature/db-lean` sert de reprise en cas de coupure.
   - Les chaînes gardent une seule transaction : elles sont petites et doivent apparaître d'un coup.

**État (9 décembre 2026) :** points 1 à 3 faits.
- Point 1 : fusion `95248ac`.
- Point 2 : lecture hors du fil, `23b4af5`.
- Point 3 : classement sans relance, `3825163`.
- **Point 4 reporté.** L'écriture d'une section se fait déjà sur le fil du cœur, pas sur celui de l'interface, et le point de reprise de l'import est enregistré dans la même transaction que la section. Écrire par lots demanderait de rendre l'écriture rejouable (lignes déjà présentes après une coupure). On décidera après la campagne de mesures, si l'interface attend encore pendant l'écriture des films.

**Critères d'acceptation :**
- Sur le faux serveur à grande échelle, l'interface répond pendant le téléchargement des films (test manuel sur l'émulateur, sans chiffre).
- Un test vérifie que le classement des chaînes ne repart pas à l'arrivée des films.
- Un test vérifie qu'une chaîne est trouvée par la recherche avant la fin de l'import des films.
- `verify:core-xtream` et `verify:search-index` sont identiques.

---

## Lot 2 — La nouvelle première installation

**But :** le Direct en une minute, puis une seule question claire sur les films et séries.

1. **Nouvel ordre dans `importXtreamNow`** (`src/services/xtreamImportService.ts`) :
   1. connexion ;
   2. chaînes ;
   3. classement et index des chaînes ;
   4. guide, en arrière-plan ;
   5. **arrêt** : les films et séries ne partent que selon le choix de l'utilisateur.

   Le rafraîchissement d'une source déjà installée (`refreshXtreamPlaylist`) garde les trois listes.
2. **Écran de progression de la première installation :**
   - étapes cochées : Connexion · Chaînes · Classement · Guide ;
   - une barre de progression et le compteur réel (« 8 420 chaînes reçues ») ;
   - il se branche sur `XtreamImportProgress`, en ajoutant les étapes manquantes.
3. **Écran « C'est prêt »**, juste après l'écran Mon univers (`WelcomeWorldScreen.tsx`) :
   - trois entrées : **Matchs du jour** (lot 4), **Chaînes par langue** (lot 3) et la **question sur les films et séries** ;
   - les choix : « Maintenant », « Cette nuit » (ou « Pendant la recharge » sur iPhone), « Seulement le direct » ;
   - l'option recommandée est en ambre, selon l'appareil.
4. **Planification de la nuit :**
   - Android et Android TV : une tâche planifiée vers 3 h, sur réseau non mesuré, appareil en charge si possible. Module à choisir parmi ceux compatibles Expo (`expo-background-task` ou WorkManager natif), sans dépendance payante.
   - iPhone : une tâche de traitement en arrière-plan, avec charge et Wi-Fi demandés. iOS choisit le moment, l'app le dit honnêtement.
   - Dans tous les cas, si rien n'a été fait, le chargement reprend au lancement suivant, après le Direct.
   - Samsung et LG : pas de question, le chargement suit directement le Direct, avec la carte de progression.
5. **Carte de progression sur l'Accueil**
   - Pendant le chargement des films et séries : Chaînes ✓ · Films n · Séries n, avec une barre.
   - La pastille d'activité déjà faite reste sur les autres écrans.
6. **Rappels :**
   - en ouvrant Films & Séries, ou quand une recherche ne trouve aucun film : « Les films ne sont pas encore chargés. Les charger maintenant ? » ;
   - une fois au bout de 7 jours ;
   - les deux sont enregistrés dans les préférences, pour ne jamais insister.
7. **Sources :** le réglage « Films et séries » (chargés, prévus cette nuit, désactivés) est visible et modifiable dans Sources.

**État (9 décembre 2026) :** points 1, 2, 3, 5, 6 et 7 faits ; le point 4 est fait en partie.
- **Point 4, ce qui est fait :** « Cette nuit » se lance au premier lancement ou retour dans l'app après 3 h, ou à 3 h si l'app est ouverte (`src/services/xtreamMedia.ts`). Un chargement « maintenant » interrompu reprend au lancement suivant.
- **Point 4, ce qui reste :** la vraie tâche système de nuit, quand l'app est fermée (WorkManager sur Android, tâche de traitement en arrière-plan sur iPhone). Elle demande un module natif, donc un nouveau build et un essai sur appareil.
- **Point 3 :** les entrées « Matchs du jour » et « Chaînes par langue » de l'écran « C'est prêt » arriveront avec les lots 4 et 3.
- **Actualisation :** une source dont les films et séries ne sont pas chargés n'actualise que ses chaînes. Sinon, « Seulement le direct » serait contourné par l'actualisation automatique.

**Critères d'acceptation :**
- Tests d'écran : la question s'affiche à la première installation et l'option recommandée dépend de l'appareil.
- « Seulement le direct » ne télécharge ni films ni séries.
- Le rappel s'affiche une seule fois.
- Un test du service : l'import s'arrête après le guide tant que l'utilisateur n'a pas choisi.
- Textes traduits dans les 11 catalogues.

---

## Lot 3 — Organiser les chaînes : familles et langues

**But :** un Direct lisible. Une ligne par chaîne avec ses versions, et un parcours par langue au lieu des 693 groupes du fournisseur.

1. **Familles de chaînes**
   - Une famille, c'est le même nom une fois retirés la langue, la qualité et le bouquet (« beIN SPORTS 1 »).
   - Elle regroupe des identités de langues différentes, sans jamais les fusionner : la règle `different-live-editions` reste.
   - Nouvelle clé calculée au classement (cœur Rust et TypeScript, à garder identiques avec `verify:core-xtream`), stockée avec l'identité.
2. **Ligne de famille dans le Direct** (`LiveBrowse.tsx`, `LiveCatalogUI.tsx`) :
   - nom, logo, programme en cours, puis les versions en clair : **AR · FR · EN · ES**, puis la qualité au toucher ;
   - version par défaut, dans cet ordre : la dernière langue regardée pour cette famille, sinon la langue du téléphone, sinon la meilleure qualité ;
   - un appui long, ou la flèche sur TV, ouvre toutes les versions.
3. **Langue d'abord par le groupe, puis par le nom**
   - L'étude montre que le groupe porte la langue de 60 % des chaînes.
   - Une liste d'exclusion écarte les faux préfixes, qui sont des bouquets : VIP, TV, NEXT, GOLD, RK, VO, MEO, JOYN, SAT, TUBI…
   - Les lettres en exposant (ᴴᴰ, ᵁᴴᴰ, ᶠᴴᴰ) sont reconnues comme qualités.
   - Changements dans `rules.ts` / `normalize.rs`, vérifiés par `verify:core-xtream`.
4. **Parcourir par langue**
   - Dans le Direct, le panneau de filtres propose « Langue » (avec le nombre de chaînes par langue) en plus des groupes du fournisseur, qui restent accessibles.
   - La préférence de langue ne fait que trier : elle ne masque rien.
5. **Événements vides masqués**
   - `deadEventStations` est appliqué au Direct et à la recherche, pas seulement à l'Accueil.
   - Un événement réapparaît dès que son nom annonce un match.

**État (9 décembre 2026) :** fait.
- **Langue :** sur la liste réelle, la langue manquait pour 67 % des chaînes du Direct. Il n'en manque plus que 7 %. La langue vient du code pays en tête du groupe, puis du nom ; Belgique, Suisse, Inde et Maghreb sont écartés parce que leur code seul ne dit pas la langue.
- **Familles :** 2 130 noms couvrent plusieurs chaînes, dont 488 en plusieurs langues.
  - **Écart avec le plan :** la clé de famille est calculée là où le Direct construit ses chaînes (`src/services/liveFamilies.ts`), pas dans le classement Rust. Le Direct n'utilise pas ce classement : le cœur reste inchangé, et `verify:core-xtream` aussi.
  - Une famille ne réunit que des chaînes du même thème, au plus 8 versions, avec des libellés différents. Au-delà, le nom est générique (« Sport 1 ») et chaque chaîne garde sa ligne.
- **Parcourir par langue :** le panneau de filtres avait déjà « Langues ». Il devient utile maintenant que les langues sont connues, et « C'est prêt » l'ouvre directement.

**Critères d'acceptation :**
- Tests : une famille réunit les versions AR, FR et ES sans les fusionner ; la version par défaut suit l'ordre prévu ; un faux préfixe n'est pas pris pour une langue ; un événement vide n'apparaît ni dans le Direct ni dans la recherche.
- `verify:core-xtream` identique entre Rust et TypeScript.

---

## Lot 4 — Matchs du jour

**But :** partir du match, pas de la chaîne, et changer de langue sans quitter le match.

1. **Un espace « Matchs du jour »**, accessible depuis l'Accueil et depuis le Direct (chip « Matchs »).
   - Il s'appuie sur `tonightMatches` et `MatchCard.tsx`.
   - **Plus de filtre par pays.** `tonightMatches` ne garde aujourd'hui que les pays choisis (`countries`). Désormais, tous les matchs sont gardés et triés : la langue préférée passe en premier.
2. **Rapprocher un même match d'une langue à l'autre :**
   - une liste de noms d'équipes embarquée, `src/aggregation/teams.ts` (ou une table du cœur) :
     - environ 500 clubs et sélections des grands championnats et des pays de la diaspora (Maghreb, Turquie, Portugal, Pologne…) ;
     - leurs écritures latines et arabes, et les abréviations courantes (PSG, OM, Barça) ;
   - deux événements, ou un événement et un programme du guide, désignent le même match quand les deux équipes concordent et que les heures sont à moins de 30 minutes l'une de l'autre ;
   - à défaut, on regroupe par nom normalisé et heure, comme aujourd'hui ;
   - liste locale, versionnée dans le code, sans aucun appel extérieur ;
   - les équipes inconnues restent affichées, simplement moins bien regroupées.
3. **Une carte par match :**
   - heure, compétition, état (à venir, en cours en rouge, terminé) ;
   - les chaînes qui le diffusent, avec leur langue en clair : « AR · beIN 1 | FR · beIN 1 | ES · DAZN | + 3 » ;
   - la langue préférée en premier ;
   - le guide complète pour les chaînes sport classiques.
4. **Changer de langue dans le lecteur**
   - Le titre affiche « beIN SPORTS 1 · AR ».
   - Un bouton visible (pas seulement dans « ⋯ ») propose les autres versions de la famille, puis les autres chaînes du même match.
   - Le changement reste dans le lecteur, sans retour à la liste.
5. **Rafraîchissement plus fréquent de la liste des chaînes**
   - Les noms des événements changent chaque jour, et la liste ne pèse que 16 Mo.
   - On ne retélécharge que les chaînes : à l'ouverture de l'app si la liste date de plus de 3 heures, et en fin d'après-midi en arrière-plan quand le système le permet.
   - `src/services/sourceSyncPolicy.ts` et `automaticSourceSync.ts`.

**État (9 décembre 2026) :** fait, avec deux écarts.
- **« Matchs du jour » :** page `/matches`, ouverte depuis l'Accueil (carte « Tous les matchs du jour » au bout de la rangée) et depuis la puce « Matchs » du Direct.
  - Plus aucun filtre par pays : les matchs que l'on peut suivre dans ses langues passent après les directs, puis l'ordre suit l'heure.
- **Liste d'équipes :** `src/services/sportTeams.ts` compte 342 équipes, moins que les 500 prévues. Elle couvre les sélections, les grands championnats, le Golfe, l'Égypte, le Maghreb, la Turquie, le Portugal et la Pologne.
  - Deux noms désignent le même match quand les deux équipes concordent et que les coups d'envoi sont à moins de 30 minutes, ou que l'un tombe dans le créneau du guide de l'autre (un créneau commence avant le match).
- **Carte de match :** elle affiche les chaînes avec leur langue (« FR · SOCCER PPV 1 | AR · … | + 1 »). La langue d'une chaîne événement vient de son groupe, sinon de l'étiquette pays à la fin de son nom.
- **Lecteur :** le titre indique la langue (« beIN Sports 1 · FR »). Un bouton visible, en portrait comme en plein écran, liste les autres versions, puis les autres chaînes du match ouvert depuis « Matchs du jour » ou l'Accueil. Le changement se fait dans le lecteur.
- **Rafraîchissement (écart 1) :** une source Xtream dont les films et séries ne sont pas chargés retélécharge ses chaînes toutes les 3 heures au plus.
  - Une source dont les films sont chargés garde l'intervalle choisi : ne rafraîchir que les chaînes demande au cœur Rust un enregistrement de la seule section Direct, qui n'existe pas encore.
- **Rafraîchissement en fin d'après-midi (écart 2) :** il n'est pas fait, faute de tâche de fond système dans l'app.
- **Faux serveur :** cinq chaînes événement s'ajoutent au catalogue synthétique : un match en FR, AR et ES, un match d'équipes inconnues et un créneau vide.

**Critères d'acceptation :**
- Tests avec des noms d'événements inventés en plusieurs langues : le même match en FR, AR et ES donne une seule carte avec trois versions.
- Un match d'équipes inconnues reste visible.
- Changer de version dans le lecteur ne le ferme pas.
- Le faux serveur gagne des chaînes événement en plusieurs langues, pour les tests manuels.

---

## Lot 5 — Films et séries : finitions

L'essentiel existe déjà : regroupement par l'identifiant TMDB du fournisseur, versions, ajouts récents.

1. **Vérifier le regroupement sur la vraie liste**, en nombres seulement : combien des 36 730 copies de films se retrouvent en versions d'une même fiche. Corriger les règles si des copies évidentes restent séparées.
2. **Les détails** (résumé, genre, acteurs) sont lus à l'ouverture de la fiche, et en arrière-plan la nuit avec les films (`vodEnrichment`), plus jamais pendant l'import.
3. **Rangée « Nouveautés »** en tête de Films & Séries, si elle n'y est pas déjà, à partir des ajouts des 7 derniers jours (30 jours si la semaine est trop maigre).

**État (9 décembre 2026) :** fait.
- **Regroupement sur la vraie liste :** 133 002 films donnent 64 134 fiches (68 868 copies rangées en versions). 28 787 séries donnent 16 143 fiches. Seuls 414 titres de films identiques restent séparés, soit 0,7 % des fiches, sans erreur évidente : les règles restent telles quelles. Détail dans l'étude de la source.
- **Détails des films :** c'était déjà en place. Ils sont lus à l'ouverture de la fiche, puis en arrière-plan (`vodEnrichment`), en pause pendant tout import, chargement des films de la nuit compris, et pendant la lecture.
- **Nouveautés :** la rangée « Ajoutés cette semaine » (sur 30 jours si la semaine est maigre) existait. Elle passe en tête de Films & Séries, après « Reprendre ».

**Critères d'acceptation :** tests sur des listes inventées (même identifiant TMDB en FR et EN donne une fiche avec deux versions), et le comptage sur la vraie liste consigné dans l'étude.

---

## Vérification finale (une seule campagne, à la fin)

- **Sur la vraie liste**, en nombres seulement :
  - le temps jusqu'au Direct utilisable ;
  - le temps jusqu'à une chaîne trouvée par la recherche ;
  - la fluidité pendant le chargement des films ;
  - la taille de la base, avec et sans films.
- **Émulateur Android TV** (`NexusPlayer_TV_Bench`) : la première installation à la télécommande, la question, les Matchs du jour, le changement de langue dans le lecteur.
- **iPhone (TestFlight, avec ton accord pour le build)** : la même chose, plus la tâche de nuit.
- **TV Samsung** : le chargement direct après le Direct.

**État (9 décembre 2026) :** campagne faite sur l'émulateur TV, avec la liste réelle du jour. Chiffres dans `docs/PERF_BASELINE.md`.
- **Médianes de 2 imports :**
  - Direct regardable à **8,5 s** (environ 25 s avant le plan) ;
  - chaînes classées et cherchables à **25 s** ;
  - films et séries enregistrés 45 s après « Charger maintenant » ;
  - recherche complète prête à **251 s**, autant qu'avant.
  - Une recherche de 5 lettres répond en 0,9 s.
- **Parcours à la télécommande :** première installation, trois questions, « C'est prêt », Matchs du jour, lecture d'un match en 1,9 s.
- **Trois défauts trouvés à l'écran et corrigés :**
  - « Charger maintenant » illisible une fois sélectionné ;
  - flèche Retour invisible dans les boutons ronds ;
  - événements terminés (« ENDED … 09 00 EST ») encore proposés en zappant depuis un match.
- **Pas encore vérifié :**
  - le changement de langue dans le lecteur à l'écran (le match ouvert n'avait qu'une version ; couvert par les tests) ;
  - la fluidité pendant le chargement des films ;
  - la taille de la base sur l'appareil ;
  - l'iPhone, qui demande un build ;
  - la TV Samsung.

## Les risques

- Les motifs viennent d'une seule source. Il faut d'autres listes (autres fournisseurs) pour les valider, et l'app doit rester correcte quand ils ne reconnaissent rien.
- La liste des équipes est à entretenir à chaque saison.
- Sur iPhone, l'heure de la tâche de nuit dépend d'iOS.
- Rendre `push` asynchrone touche le cœur partagé par Android, iOS et Apple TV : il faut vérifier les trois avant la campagne finale.
