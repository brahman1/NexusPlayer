# Mission agrégation — audit et architecture — 6 novembre 2026

## A. Diagnostic avant modification

Inspection du dépôt réel : SDK Expo 57, SQLite V14, React Native TV, deux moteurs
de lecture conservés. Connecteurs : services/m3uParser, m3uImportService,
xtreamClient, xtreamImportService ; persistance M3uImportRepository,
XtreamImportRepository/XtreamSyncRepository. EPG : xmltvParser/epgService,
EpgRepository/LiveProgrammeRepository. Affichage : LiveCatalogScreen,
CatalogScreen, MediaDetailScreen, SearchScreen ; reprises : WatchProgressRepository.

Causes constatées :

1. Chaque M3U devient une ligne channels, quelle que soit sa nature réelle.
2. movies.external_id et series.external_id sont des IDs **fournisseur**, pas TMDB.
   Aucune intégration TMDB active trouvée. Ne pas réinterpréter ces colonnes.
3. Le VOD regroupe les dossiers fournisseur et transforme leurs libellés en genres
   et régions ; les axes genre/langue/pays restent partiellement confondus.
4. Le Live dispose d’un index dérivé et d’un petit référentiel, mais pas d’identité
   persistante commune au Live/VOD. Les IDs d’index peuvent changer avec le nom.
5. La synchronisation M3U conserve l’activité par URL ; Xtream par ID fournisseur.
   Un changement d’URL/ID peut donc rompre le lien avec l’activité précédente.
6. Les épisodes Xtream manquants/invalides sont ramenés à zéro et les épisodes
   M3U ne construisent aucune arborescence série/saison.
7. Les correspondances EPG utilisent ID OU nom et peuvent mélanger deux guides.
8. Cache/snapshots, synchronisation différentielle Xtream, HTTP conditionnel,
   bornes réseau et pagination existent et doivent être conservés.
9. Aucun jeu réel anonymisé supplémentaire n’est joint à cette mission. Les
   métriques sur fixtures synthétiques ne prouvent pas 95 % sur des playlists réelles.

## B. Modèle et migration

Couche additive, sans renommer ni supprimer les tables de lecture existantes :
RawContent (données originales privées), CanonicalContent (identité), ContentSource
(liaison fournisseur/flux/legacy), Metadata avec provenance, catégories et
associations multiples, saisons/épisodes, MatchDecision explicable, UserOverride.
Les identifiants fournisseur, canoniques, externes vérifiés et flux restent distincts.

Les routes existantes continuent à utiliser un identifiant lisible par les lecteurs.
Une fiche canonique choisit une source disponible, avec sélection explicite possible.
Les corrections et l’activité sont rattachées à l’identité persistante. Une source
supprimée retire ses données privées, sans détruire les autres correspondances.

Les données non résolues restent visibles. Un score de similitude seul n’entraîne
jamais une fusion ; les suggestions moyennes attendent une validation. Les remakes,
années contradictoires, éditions régionales et +1 sont des barrières.

Les étapes sont séparées : ingestion, parsing, normalisation tracée, identification,
enrichissement facultatif, déduplication conservatrice, classification multiaxe,
indexation SQLite et adaptation minimale des lecteurs de catalogue.

Normalisation lourde sur runtime Worklets dédié sur appareils natifs, SQL asynchrone
et lots bornés. Le parcours Node de test utilise un exécuteur pur ; il ne valide
pas à lui seul le threading iOS/tvOS/Android réel.

TMDB est facultatif, avec cache persistant, concurrence bornée, backoff, absence
d’identifiants fournisseur/URLs privés dans les requêtes et aucun accès sans
configuration/licence autorisée. Références :
https://developer.themoviedb.org/docs/faq et https://developer.themoviedb.org/reference/search-movie.

Les rapports n’exportent ni noms bruts privés, ni URLs, ni identifiants d’abonnement.
Le design et la palette ne sont pas refaits. FR/EN et commandes tactiles/D-pad conservés.

## C–F. Implémentation et points d'entrée

```mermaid
flowchart LR
  A[M3U / Xtream] --> B[Validation et originaux privés]
  B --> C[Décodage et parsing sur runtime Worklets]
  C --> D[Normalisation et classification versionnées]
  D --> E[Identités canoniques et décisions explicables]
  E --> F[Sources disponibles et priorités]
  E --> G[Favoris, corrections, reprises persistantes]
  E --> H[TMDB facultatif et cache local]
  F --> I[Catalogues, recherche et lecteurs existants]
```

- `src/aggregation/models.ts` : contrats RawContent, CanonicalContent, ContentSource,
  métadonnées avec provenance, décisions, catégories, saisons/épisodes et corrections.
- `rules.ts` : taxonomie et seuils configurables HIGH=95 / MEDIUM=65, version 1.
  Un score textuel seul est plafonné sous HIGH. Ces scores ne sont pas des probabilités.
- `encoding.ts`, `parse.ts`, `normalize.ts`, `classify.ts`, `pipeline.ts` : étapes
  pures testables. UTF-8 strict, UTF-16 avec BOM, ISO-8859-1 et Windows-1252 déclarés.
  Taille M3U limitée à 25 Mo ; entrées HTTP(S) uniquement. Les EXTINF et attributs
  originaux restent disponibles dans les données privées de provenance.
- `worker.native.ts` : runtime Worklets dédié ; décodage, parsing et traitement
  par lots de 128 hors du thread UI. `worker.ts` : exécuteur pur pour Node/tests.
- `matching.ts` : barrières de type/année/coordonnées/édition ; aucune fusion par
  similitude textuelle seule. Les cas moyens sont proposés et attendent confirmation.
- `AggregationRepository` : ingestion paginée par clés indexées, empreintes,
  checkpoints, transactions exclusives lorsque disponibles, reprise, projections
  vers les lecteurs existants, variantes, choix de source et diagnostics.
- `enrichment.ts` / `storage/metadataAccess.ts` : intégration TMDB facultative.
  Deux requêtes concurrentes au maximum, budget de 40 requêtes réelles par session,
  timeout de 8 s, trois tentatives bornées sur 429/5xx, réponses plafonnées à 2 Mo.
  Cache positif 7 jours, négatif 6 heures, requêtes identiques mutualisées.

Une nouvelle entrée sans preuve est marquée LOW/non identifiée. Elle reste accessible.
Les IDs fournisseur ne sont pas des IDs TMDB. Un indice TMDB n'est accepté qu'après
validation de la ressource, du titre/alias et de l'année lorsqu'elle est connue.
Les métadonnées vérifiées survivent aux rafraîchissements ; les corrections utilisateur
priment, y compris sur les genres vérifiés, et peuvent être réinitialisées.

Le référentiel Live est volontairement réduit et révisé (version 3). Une identité
connue avec édition/langue/pays compatibles peut regrouper des qualités au sein du
même fournisseur ; entre fournisseurs, une preuve de guide identique est également
demandée. Les éditions régionales, +1 et langues contradictoires restent séparées.
Des guides explicites contradictoires empêchent également une fusion automatique ;
ce cas a été contrôlé séparément dans la fixture SQLite finale.
Un pays de marché national du référentiel n'est jamais transformé en langue audio.
Une langue provenant d'un dossier reste un indice de confiance 50, pas une piste
audio vérifiée. AR dans un préfixe signifie arabe ; un pays AR explicitement déclaré
reste l'Argentine.

Les épisodes conservent les coordonnées inconnues à NULL dans le modèle canonique
(-1 dans l'ancien schéma NOT NULL). La saison 0 est réservée aux spéciaux déclarés.
Les épisodes doubles gardent leur borne finale. Aucun épisode manquant n'est inventé.
La fusion validée de séries regroupe les coordonnées connues compatibles ; séparer
une source sépare aussi ses épisodes, avec conservation de leurs progressions.

Une source retirée est distinguée d'une source présente dans le dernier catalogue.
Cela ne constitue pas une sonde réseau garantissant que le flux répond actuellement.
L'échec d'un rafraîchissement conserve le catalogue antérieur. Une même URL et un même
titre/année exacts, dans une même source, peuvent conserver une identité après changement
d'ID fournisseur ; sans preuve suffisante, le rapprochement reste à confirmer.

Les correspondances EPG utilisent un identifiant prioritaire, plutôt qu'un OR entre
plusieurs guides. Un identifiant explicite manquant ne déclenche pas un mélange avec
un autre guide de nom similaire. Les noms ambigus ne sont pas associés arbitrairement.
Le parsing XMLTV UTC/fuseaux et l'absence d'EPG restent indépendants de la lecture.

### Interface conservée, données mieux exposées

- Films/Séries → **Filtres et classement / Filters and organization** : genre, année,
  pays/édition, langue, qualité, source, contenus retirés, masqués ou non classés.
- Fiche → **Sources et classement / Sources and organization** : source préférée,
  séparation, nom personnel, plusieurs genres/collections, masquage, signalement
  adulte, suggestions de rapprochement et restauration automatique.
- Réglages → **Catalogue et contrôle parental** : PIN, diagnostic anonymisé,
  réorganisation et catégories personnelles (créer, renommer, masquer, fusionner).
- Une fiche ne devient pas « vérifiée » simplement parce que son nom a été nettoyé.
  Les champs affichent leur origine et leur score, et les règles appliquées sont lisibles.
- Accueil, favoris, catalogues, recherche et reprise utilisent les identités canoniques
  dès que le premier index est prêt ; le catalogue précédent reste utilisable pendant
  les rafraîchissements. Les rayons sont mémorisés en RAM et en SQLite.
- La fiche série utilise une liste virtualisée avec en-tête défilant, afin que la
  présentation et les commandes ne repoussent pas les épisodes hors d'un petit écran.
- Les composants de focus, modales et boutons existants restent utilisés. FR/EN
  est conservé pour toutes les commandes ajoutées. Aucune nouvelle palette ni ressource
  graphique n'est introduite.

Le contrôle parental masque les contenus signalés adultes et protège les liens directs.
PIN de 4–8 chiffres dans SecureStore, déverrouillage de 15 minutes, verrouillage au
passage en arrière-plan, révocation du lecteur déjà ouvert. Cinq échecs déclenchent
une attente d'une minute. Il dépend de la qualité du signalement fournisseur ; ce
n'est pas une certification des âges ni une analyse du contenu vidéo.

## G. Validation réellement effectuée

- Suite globale Jest : **65 suites / 327 tests réussis**, exécutée une seule fois.
  Des contrôles ciblés ont ensuite couvert les corrections finales : **4 suites /
  69 tests réussis**, plus les scénarios SQLite complémentaires décrits ci-dessous.
- TypeScript et ESLint : réussis, sans erreur ni avertissement.
- SQLite réel, bases isolées en mémoire, jamais une base de l'utilisateur :
  migration V14→V15 et V13→V15, favoris/reprises, remakes, M3U typé films/séries,
  filtres combinés, réactivation, identifiants fournisseur réutilisés ou changés,
  fusion/séparation multisource et séries, renommage de dossier, retrait du premier
  épisode, données vérifiées et corrections prioritaires, interruption/rollback,
  checkpoint, suppression isolée d'une source et absence de fuite dans les rapports.
- Régression des catalogues antérieurs : 2 505 films + 2 505 séries ; Live :
  45 001 flux / 22 501 fiches, pagination complète, variantes, favoris et snapshots.
- 32 exemples synthétiques avec attendus explicites dans les fixtures : **32/32**
  normalisations/types/champs et **32/32** ensembles complets de catégories attendus.
  Sur ces seuls exemples : 34 associations correctes, 0 ajout erroné, 0 association
  manquante ; précision et rappel de catégorisation 100 %. Les abstentions « autres »
  attendues sont incluses. Aucun extrait réel autorisé ni validation humaine externe
  de ce corpus n'était joint : il ne s'agit pas de la précision sur des playlists réelles.
- 16 couples synthétiques de rapprochement : 4 rapprochements appliqués et corrects,
  **0 faux regroupement sur 12 cas négatifs**. Cela ne démontre pas un taux réel de 95 %.
- TMDB : tests avec transport simulé, indisponibilité, résultats ambigus, conflit
  d'année, cache, mutualisation, limite de concurrence/budget et backoff. L'application
  réelle n'a émis **aucune requête externe de métadonnées** pendant ces mesures.
- Compilations Hermes iOS, Android, Android TV et tvOS : contrôlées par export Expo.
  Un export de bundle n'est ni une compilation native signée ni un test sur appareil.

### Mesures comparables sur ce PC

Fixture : 50 000 films synthétiques supplémentaires, plus un petit corpus fonctionnel.
Node 22.14 / SQLite en mémoire ; règles pures exécutées dans le parcours Node, et non
dans un runtime natif physique. Réseau exclu. Les variations de charge du PC existent.

| Mesure | Première implémentation du lot | Après optimisation mesurée |
|---|---:|---:|
| Indexation complète de 50 000 nouvelles entrées | 35 242 ms | 20 961 ms |
| Rafraîchissement avec un seul titre modifié | 19 241 ms | 5 813 ms |
| Première préparation des rayons | 7 442 ms | 944 ms |
| Restauration du snapshot sur SQLite en mémoire | < 1 ms | < 1 ms |

Pendant ce rafraîchissement, **1 entrée est retraitée et 50 014 restent inchangées**.
Il reste un balayage paginé des empreintes : ce n'est pas encore une file de changements
évitant toute lecture du catalogue. L'index initial et ce balayage se font en arrière-plan.

Normalisation/classification pure de 50 000 entrées en un seul appel de stress :
968 ms ; augmentation du tas JS de 165 621 992 octets (~158 Mio). Ce test garde toute
la fixture et tous les résultats en mémoire ; l'application travaille par lots de 128.
Ce chiffre n'est ni le pic mémoire natif ni une mesure de batterie sur TV.

Le dernier relevé est conservé dans `docs/AGGREGATION_METRICS_2026-11-06.json`.
Des passages précédents ont mesuré 18 103 ms / 5 820 ms / 702 ms respectivement ;
la dispersion sous charge concurrente doit être conservée dans l'interprétation.

Régression Live antérieure : index initial 1 670 ms / restauration 119 ms au début du
lot ; contrôle final 2 242 ms / 173 ms sous charge concurrente des validations. Ce
chemin n'est pas un gain revendiqué ; les mesures sont des repères PC, pas un SLA.

### Reproduire les contrôles

```powershell
rtk proxy npx tsc --noEmit
rtk proxy npx expo lint
rtk proxy npm test -- --silent
rtk proxy node scripts/verify-aggregation.cjs 50000
rtk proxy node scripts/verify-catalog.cjs
rtk proxy node scripts/verify-live-catalog.cjs 22500
rtk proxy node scripts/verify-sync.cjs
```

Les exports utilisent `EXPO_TV=0/1`, `expo export --platform ios/android` et des dossiers
distincts sous `.tmp-tests/aggregation-*`. La dernière mesure JSON est produite dans
`.tmp-tests/aggregation-metrics.json` ; ce dossier est dérivé et n'est pas une livraison.

## H. Exemples, déploiement et limites

| Entrée synthétique | Sortie structurée |
|---|---|
| `#### FR \| TF1 HD ####` | TF1 ; Live ; pays FR ; qualité HD ; généralistes |
| `AR \| beIN Sports 1 4K` | beIN Sports 1 ; langue indiquée ar ; pays inconnu ; sport ; 4K |
| `Dune.2021.MULTI.2160p` | Dune ; film ; 2021 ; 4K ; multilingue indiqué, audio non vérifié |
| `Dune (1984) VF` | Dune ; film distinct du remake ; 1984 ; français indiqué |
| `Breaking.Bad.S01E02.FRENCH` | Breaking Bad ; série → saison 1 → épisode 2 ; français indiqué |
| `Show S00E01` | Show ; épisode spécial ; saison 0 explicitement indiquée |
| Épisode sans numérotation | Conservé ; saison/épisode inconnus, sans numéro inventé |

**Migration** : V15 est additive et exécutée transactionnellement par l'initialisation
existante. Les tables de lecture et leurs IDs ne sont pas supprimés. Le premier lancement
construit l'index en arrière-plan ; aucune nouvelle dépendance native n'est ajoutée.
Une sauvegarde des sources avant le lot est disponible sous
`release/NexusPlayer-before-aggregation-2026-11-06` ; elle ne contient ni base utilisateur
ni secrets et ne constitue donc pas une sauvegarde des données d'un téléphone.
Pour une mise en production, valider d'abord sur une copie autorisée de la base de test,
conserver une sauvegarde adaptée au système et à son coffre sécurisé, puis reconstruire
et installer la nouvelle version. Ne pas supprimer la base ni abaisser `user_version`
pour contourner une migration ; un retour arrière doit restaurer un couple binaire/base
compatible. Les anciens IPA/AAB et TestFlight ne reçoivent pas automatiquement ce code.

**Ajouter une règle** : modifier les données de `rules.ts`, conserver des IDs de
catégories stables et des libellés FR/EN, ajouter les exemples positifs et négatifs à
`referenceFixtures.ts` et `matchingReference.ts`, lancer les tests ciblés, puis augmenter
la version de règles pour invalider les empreintes. Pour une nouvelle identité Live,
ajouter uniquement des alias revus, préciser l'édition nationale lorsqu'elle est connue,
ajouter les cas régionaux/+1/langues contradictoires, et incrémenter la version du
référentiel. Ne pas baisser les seuils pour masquer des faux regroupements.

**Activer TMDB** : obtenir l'accès/licence adapté à l'usage de l'application et une
attribution/logo approuvés. Le point d'entrée propriétaire est
`configureMetadataAccess(token, authorized, approvedLogoUrl)`, qui conserve l'accès dans
SecureStore, jamais dans `EXPO_PUBLIC`. Tant qu'il n'est pas configuré, le système reste
local. Les crédits apparaissent dans les informations légales lorsque l'accès approuvé
est configuré. Aucun catalogue central obligatoire n'est introduit.

Restent à valider ou à configurer explicitement :

1. Qualité réelle ≥95 % : **non démontrée**. Il faut un corpus autorisé anonymisé,
   étiqueté et revu humainement, notamment les homonymes, remakes sans année, dossiers
   trompeurs et éditions internationales. Les cas incertains sont conservés, sans fusion
   forcée ; des doublons non résolus peuvent donc subsister.
2. TMDB réel/licence/logo non configurés : enrichissement réel **désactivé**, couverture
   externe de cette mesure **0 %**. Les affiches/logos fournis par les playlists restent
   des informations fournisseur et ne sont pas présentés comme vérifiés.
3. Catalogue M3U privé d'année, d'ID externe ou de coordonnées : aucune méthode locale
   ne peut garantir l'identité ou reconstruire des épisodes absents. Le rattachement
   initial d'une famille M3U est limité à la source, au dossier et au titre/année parsés.
4. Vérifications natives iPhone/iPad, Android téléphone/tablette et TV, tvOS : **à faire**.
   Aucun appareil ADB n'était connecté lors du contrôle. Le threading Worklets, le focus
   réel de télécommande, la mémoire et la fluidité restent à mesurer sur appareils.
   Les erreurs réseau/codec/seek des lecteurs ne sont pas certifiées par ces tests de catalogue.
5. Les anciens IDs de lecture FNV sont conservés pour compatibilité ; la nouvelle couche
   utilise des tuples JSON sans collision textuelle. Une collision déjà présente dans
   une ancienne importation ne peut pas être reconstituée à partir de données perdues.
6. Les données canoniques et historiques peuvent survivre au retrait d'une source pour
   préserver les autres sources/réimportations ; les notices locales ont été adaptées.
   Aucun site ni document légal n'a été publié.

Le lot est intégré localement. Aucun nouveau binaire signé, envoi store ou push Git ne
fait partie de cette mission. Le dépôt contenait déjà des développements non commités,
préservés dans leur état.
