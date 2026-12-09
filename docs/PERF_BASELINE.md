# Référence de performance — import de catalogue

## Commande

```bash
npm run bench:import                                   # volume de référence (scale=1)
node scripts/bench-import.cjs 0.05                     # contrôle rapide (5 %)
node scripts/bench-import.cjs 0.25 --max-calls 8000  # seuil CI (appels déterministes, 2 029 mesurés)
node scripts/verify-aggregation-equivalence.cjs <réf-git>  # mêmes identités/sources/genres qu'une version de référence
```

Catalogue Xtream synthétique et déterministe (titres de 3 mots parmi 60, quelques doublons
réalistes), base SQLite en mémoire (`node:sqlite`), code réel de
`XtreamImportRepository.storeXtreamCatalog` puis `AggregationRepository.ensure`.
Aucun réseau, aucune donnée privée. Volume scale=1 : 44 167 chaînes, 131 030 films,
28 335 séries, 1 800 catégories.

Sur mobile, chaque appel traverse le pont JS↔SQLite natif : le **nombre d'appels** est
l'indicateur principal ; la durée PC ne sert qu'à comparer deux versions entre elles.

## Résultats PC (Node 22.14, scale=1)

| | Départ J0 (`e3ae059`) | J1 étape 1 | J1 étape 3 | Écart total |
|---|---:|---:|---:|---:|
| Appels import | 408 866 | 938 | 940 | −99,8 % |
| Appels agrégation | 2 047 232 | 1 034 345 | 24 640 | −98,8 % |
| **Appels totaux** | **2 456 098** | **1 035 283** | **25 580** | **−99,0 %** |
| Durée import | 12,3 s | 8,0 s | 8–11 s | |
| Durée agrégation | 97,2 s | 65,4 s | 27,0 s | −72 % |
| **Durée totale** | **109 s** | **73 s** | **38 s** | **−65 %** |
| Tas JS en fin de mesure | 98 Mo | 118 Mo | 170 Mo | |
| Propositions de fusion | 765 | 765 | 765 | identique |

Les durées PC varient de ±30 % d'une exécution à l'autre ; les appels sont exacts.

Référence appareil connue (`docs/NEXT_STEPS.md`) : import seul ≈ 338 s sur émulateur Android
en debug. **Non remesuré sur émulateur après J1 étape 1.**

## J1 étape 1 — ce qui a changé

- Import : insertions multi-lignes par paquets (`insertRows`, ≤ 4 000 paramètres), lignes
  construites paquet par paquet, même transaction exclusive, même ordre d'écriture.
- Agrégation : réglages manuels, identités vérifiées et reprises lus une fois par lot au lieu
  d'une fois par contenu ; genres lus et écrits en une requête ; état utilisateur écrit seulement
  s'il existe un favori ou une reprise.
- Migration V16 : index partiel des identités vérifiées, index `aggregation_payloads(legacy_id, kind)`.
- PRAGMA : `synchronous=NORMAL` (WAL), `temp_store=MEMORY`, `cache_size` 16 Mo.

## J1 étape 2 — Live d'abord

- Import par sections : compte vérifié → Live téléchargé et commité (source visible, statut
  `syncing`) → films → séries, chacun dans sa transaction ; statut `ready` à la fin.
- Échec après le Live : la source reste utilisable avec ses chaînes, statut `error` et message
  « actualisez pour réessayer » (`XtreamPartialImportError`).
- Écran d'ajout : progression en 4 étapes et bouton « Regarder le Live » dès l'étape films.
- Téléchargements toujours séquentiels (choix délibéré TV) : une seule grosse réponse en mémoire
  à la fois, au lieu du catalogue complet auparavant.
- Une écriture de l'interface n'attend plus que la section en cours, plus tout l'import.

| Mesure PC, scale=1 (écritures seules, hors réseau) | Avant | Après |
|---|---:|---:|
| Live disponible | après l'import complet (12,3 s) | **1,9 s** |
| Import complet | 12,3 s | 8,3 s |

## J1 étape 3 — écritures d'agrégation par lot

- `AggregationBatch` : identités, sources et genres d'un lot de 128 contenus sont écrits en
  quelques requêtes multi-lignes à la fin du lot, au lieu de ~5 requêtes par contenu.
- Les candidats au dédoublonnage et les identités probables sont lus en une requête par lot ;
  les lectures suivantes superposent les écritures en attente, dans l'ordre exact des index
  SQLite remplacés : les décisions de fusion restent identiques.
- Genres : opérations rejouées par identité dans l'ordre d'origine ; le lot est vidé avant
  qu'une source quitte une identité dont les genres sont en attente.
- Restent immédiats (rares) : épisodes M3U, favoris et reprises, remplacement d'identité.
- Filet de sécurité : `scripts/verify-aggregation-equivalence.cjs` compare toutes les tables
  produites avec une version git de référence (doublons, M3U, épisodes, état utilisateur,
  renommages, suppressions, nouvelle source). Identique à `46764aa`.

## Mesure émulateur — 3 décembre 2026 (`4f5bfaf`)

Build **release** Android TV (API 36, x86, émulateur sur ce PC), données de l'app vidées,
catalogue synthétique scale=1 servi par `node scripts/fake-xtream-server.cjs` (43 Mo, réseau
local via `adb reverse`). Temps lus dans logcat (`adb logcat -s ReactNativeJS | grep perf:import`),
depuis l'appui sur « Connecter ».

| Étape | Temps |
|---|---:|
| Compte vérifié | 0,2 s |
| Live téléchargé et validé (44 167) | 11,6 s |
| **Live disponible** (bouton « Regarder le Live ») | **22,9 s** |
| Films disponibles (131 030) | 100,6 s |
| **Import complet** (28 335 séries) | **114,9 s** |
| Indexation (agrégation, 203 532 contenus) | +327 s (fin à 442 s) |

- Référence précédente : import seul ≈ 338 s (émulateur, **debug**) ; les mesures ne sont pas
  strictement comparables (release ici), mais l'import est ~3× plus court.
- 765 propositions de fusion, identiques au banc PC.
- L'agrégation ne fait plus que 25 k appels SQLite : sur l'appareil, son temps vient désormais
  du calcul JS (normalisation, JSON, décisions), ~12× plus lent que sur PC.
- Écran Live : pendant 20 à 50 s après l'import, il affiche « Ajoutez une source » au lieu d'un
  état de chargement (le catalogue Live se construit). Aucun plantage pendant la mesure.

## Indexation sur appareil — 3 décembre 2026 (suite)

Même scénario émulateur (release, données vidées). Le marqueur `perf:import:aggregation`
donne maintenant le temps par étape.

| Étape (émulateur) | Mesure 1 | Lots de 512 | + normalisation optimisée |
|---|---:|---:|---:|
| **Indexation totale** | **327 s** | **274 s** | **205 s** |
| Aller-retour worker (total) | non mesuré | 128,8 s | 64,7 s |
| ↳ normalisation | non mesuré | 64,0 s | 14,3 s |
| ↳ classification | non mesuré | 20,0 s | 7,9 s |
| Écritures du lot (indexation) | non mesuré | 112,5 s | 106,7 s |
| Lecture des pages + parsing | non mesuré | 19,5 s | 21,0 s |
| Pauses entre lots | non mesuré | 7,1 s | 7,2 s |
| Propositions de fusion | 765 | 765 | 765 |

- Lots de 512 contenus au lieu de 128 : 3× moins d'appels SQLite (2 029 à l'échelle 25 %).
- Normalisation : la fin nettoyée du titre est calculée une fois par passage (au lieu d'une fois
  par suffixe), tables constantes sorties de la boucle, langue de dossier mémorisée par catégorie.
- Classification : genres fournis et genres de dossier mémorisés par texte dans le lot.
- Le worker ne reçoit plus que les champs du payload lus par la normalisation.
- Chaque contenu brut et chaque contenu normalisé ne sont sérialisés en JSON qu'une fois.
- Vérifié : équivalence complète des tables, et 10 771 contenus normalisés/classés identiques
  entre l'ancien et le nouveau code.

## Indexation sur appareil — écritures et copies entre threads

Même scénario. L'indexation du Live (44 167 chaînes, 37 s) se termine désormais pendant
l'import des films ; la mesure ci-dessous est la passe principale lancée à la fin de l'import.

| Étape (émulateur) | Avant | Après |
|---|---:|---:|
| **Indexation après l'import** | **205 s** | **125 s** |
| Fin de l'indexation depuis « Connecter » | ~320 s | **231 s** |
| Aller-retour worker (calcul inclus) | 64,7 s | 21,9 s |
| ↳ dont copie entre threads | ~43 s | ~7 s |
| Recherche des identités probables | 15,8 s | 2,1 s |
| Écritures du lot (total) | 106,7 s | 72,9 s |
| ↳ identités / sources / genres | non mesuré | 9,7 / 11,4 / 4,4 s |
| ↳ lecture des candidats (préchargement) | non mesuré | 9,5 s |
| Propositions de fusion | 765 | 765 |

- Worker : une seule chaîne JSON dans chaque sens au lieu d'objets copiés propriété par
  propriété (le banc PC, sans vrai thread, paie ce JSON sans rien y gagner : +1,7 s).
- Candidats en attente indexés par type et titre : recherche linéaire au lieu de quadratique.
- Empreinte d'une source : le JSON brut n'y est plus recopié (~650 octets de moins par source) ;
  il est comparé au `raw_json` déjà stocké. Les empreintes de l'ancien format restent reconnues :
  pas de réindexation à la mise à jour (vérifié par `verify-aggregation-equivalence`).
- Le marqueur `perf:import:aggregation` détaille aussi les écritures (`writeCanonicals`,
  `writeSources`, `writeGenres`), le préchargement et les lectures par lot.

## Indexation sur appareil — préparation en parallèle des écritures

| Passe principale (émulateur) | `fc2ae50` | Écritures allégées (`ce919e3`) | + préparation en parallèle |
|---|---:|---:|---:|
| **Indexation après l'import** | **125 s** | **124 s** | **108 s** |
| Fin de l'indexation depuis « Connecter » | 231 s | 229 s | **220 s** |
| Attente de la page suivante (lecture, worker) | ~40 s | ~41 s | **0,65 s** |
| Écritures du lot (identités / sources / genres) | 25,5 s | 23,8 s | 36,0 s* |

\* Les étapes se partagent désormais le processeur de l'émulateur : chacune s'allonge, le total
baisse. Le Live (44 167 chaînes) s'indexe en 31 s pendant l'import des films.

- Page suivante lue, analysée et normalisée par le worker pendant l'écriture de la page
  courante. Si l'écriture a changé la révision du catalogue (matérialisation M3U), la page
  préparée est jetée et relue : résultats identiques (vérifié par l'équivalence, cas M3U inclus).
- Traces de normalisation réduites aux noms de règles (les titres n'étaient jamais relus) :
  ~13 % d'octets en moins, écrits deux fois par contenu.
- V17 : les déclencheurs d'horloge de présentation sont muets pendant un lot, qui avance
  l'horloge une fois à la fin (au lieu de jusqu'à 3 fois par contenu).
- Une connexion d'écriture par reconstruction, avec les PRAGMA de la connexion principale
  (expo-sqlite ouvrait une connexion par transaction exclusive) : pas de gain mesurable sur
  l'émulateur, utile sur un stockage eMMC où chaque `fsync` coûte.

## Reste à gagner (J1 suite)

- Écritures et validation : ~70 % de la passe, liées au volume (~2,4 Ko de JSON par contenu,
  écrit deux fois via le WAL).
- Normalisation sur appareil : 65 µs par contenu (expressions régulières).
- Films/séries : 78 s pour 131 k films → écriture et validation JSON à profiler.
- Live : 11 s de téléchargement/validation + 11 s d'écriture pour 44 k chaînes.
- Écran Live vide trompeur pendant la construction du catalogue.
- Risque mémoire : `LiveCatalogRepository` met tout le catalogue Live en cache dans une seule
  chaîne JSON passée à SQLite (un `OutOfMemoryError` natif a été observé avec l'ancienne app de
  dev et les anciennes données de l'émulateur ; non reproduit en release).

## Cibles J1

| Indicateur | Départ | Actuel | Cible |
|---|---:|---:|---:|
| Appels SQLite totaux (scale=1) | 2,46 M | **25,6 k** ✅ | < 250 k |
| Total PC (scale=1) | 109 s | 38 s | < 20 s |
| Live navigable (émulateur) | > 338 s | 22,9 s | < 15 s |
| Catalogue importé (émulateur) | > 338 s | 114,9 s | < 60 s |
| Indexation terminée (émulateur) | non mesuré | 220 s | à fixer |

## J2 — recherche par index de mots (4 décembre 2026)

- `search_terms(term, search_key, canonical_id)` (V21, puis V23) : chaque mot du titre d'une fiche et
  des noms de ses sources, sans accents ni casse, avec la clé de tri du titre. Un mot saisi trouve
  les mots qu'il commence (une seule lettre : le mot entier).
- Les 400 premières correspondances par ordre de titre sont lues dans l'index seul. Les contrôles de
  visibilité (parental, masquage, source disponible) ne portent que sur elles. Si moins de 80
  passent, toutes les correspondances sont contrôlées, donc le résultat reste exact.
- `search_documents` garde les mots actuels de chaque fiche. À chaque lot d'agrégation, seuls les mots
  qui changent sont écrits. Un catalogue existant est indexé une fois en arrière-plan ; la recherche
  reprend l'ancien parcours d'ici là.
- `epg_title_terms` (V22) : mots des titres du guide, écrits à chaque import du guide.
- Pas de module FTS5 : les mêmes tables fonctionnent avec `node:sqlite` (outils, banc) et pourront
  servir aux versions TV web.

Catalogue réel (125 140 fiches, 206 k sources), PC :

| Requête | Avant | Après |
|---|---:|---:|
| Recherche universelle « tf1 » (à froid) | 13,9 s | 8 ms |
| Titres (avatar, breaking, game of thrones…) | 1,6–1,9 s | 3–17 ms |
| « the » (mot très courant) | 1,7 s | 9 ms |
| « football arabe 4k » (intention seule) | 1,4 s | 147 ms |
| Recherche dans Films (`catalogPage`) | 0,85–0,97 s | 6–44 ms |

Émulateur (catalogue synthétique, 237 677 fiches) : « tf1 » 4 ms, « phoenix » 7 ms, « angel » 8 ms,
« ph » 563 ms (3,2 s sans la clé de tri), « sport » 437 ms. Index construit en arrière-plan en 166 s
après la mise à jour.

- Index : 842 k mots ; construction complète 56 s sur PC.
- Agrégation du banc (scale 0.25) : environ +1 s sur 5,6 s pour écrire les mots.
- Différence voulue : une sous-chaîne au milieu d'un mot ne correspond plus (« avatar » ne
  trouve plus « Dashavatar »). Sans index construit, les résultats restent identiques à avant.
- Langue, pays et qualité (V24) : chaque fiche porte aussi `~language:ar`, `~country:fr`,
  `~quality:4k`… pour toutes ses sources (mots qu'une saisie ne peut pas produire). « football
  arabe » lit ses candidates dans l'index ; le contrôle exact (une source disponible porte toutes les
  valeurs demandées) ne porte plus que sur elles. +207 k mots ; un index existant est refait en
  arrière-plan après la mise à jour (seuls ces mots sont écrits).

| Requête (catalogue réel, PC) | Avant V24 | Après |
|---|---:|---:|
| « football arabe 4k », « football arabe », « sport france » | 150–183 ms | 7–13 ms |
| « arabe », « 4k », « turc », « uk », « espagnol » | 2,3–2,6 s | 2–19 ms |
| « news usa » (genre + pays, peu de fiches des deux) | 23 ms | 152 ms |

  Résultats identiques à avant V24 sur ces 16 requêtes. Émulateur : réindexation après la mise à jour
  en 118 s ; « football arabe » (17 s avant) s'affiche aussi vite qu'une recherche de titre de même
  longueur (≈3,3 s mesurées de la saisie adb à l'écran, dont la saisie lettre par lettre et le relevé).
- File des recherches : une recherche à la fois par écran (`src/utils/latestOnly.ts`), et seule la
  dernière saisie attend ; les recherches rendues périmées par la frappe ne partent plus (SQLite ne
  sait pas interrompre une requête lancée). Émulateur, « sport france 4k » tapé à 0,3 s par touche :
  10 recherches sur 15 sautées. La grille Films/Séries ne garde plus les résultats d'une saisie
  précédente quand une page était en cours de lecture.
- Thèmes (V25) : chaque fiche porte aussi ses catégories (`~category:sports`, +155 k mots sur le
  catalogue réel). Le genre demandé se lit dans l'index par ordre de titre, avec le même préfiltre de
  400 ; le contrôle exact du genre reste fait sur les candidates. Les écritures de catégories hors
  agrégation (genre fournisseur à l'ouverture d'un film, genres TMDB, fusion, séparation) rafraîchissent
  les mots de la fiche.

| Requête | Avant V25 | Après |
|---|---:|---:|
| « sport », « football », « action », « kids » (PC, catalogue réel) | 22–88 ms | 5–9 ms |
| « thriller francais », « news usa » (PC) | 148–169 ms | 26–28 ms |
| « spor » (émulateur) | 3,7 s | 21 ms (833 ms à froid) |
| « sport france » (émulateur) | 8,2 s | ≈1,3 s |
| « sport france 4k » tapé à 0,3 s par touche, affichage après la dernière touche (émulateur) | 7,7 s | 0,8 s |

  Résultats identiques à avant V25 sur 26 requêtes (catalogue réel). Index incrémental identique à
  l'index complet (banc 0.25). Réindexation après la mise à jour : 116 s sur émulateur.
- Reste le plus lent : thème + pays sans mot de titre (« sport france » ≈1,3 s sur émulateur),
  intersection de deux grands ensembles de mots.

## Onglet Live pendant un import (4 décembre 2026)

Symptôme : juste après l'ajout d'une source, l'onglet Live affichait « Ajouter une source » ou rien
pendant 20 à 50 s, puis encore longtemps pendant le reste de l'import.

- Un catalogue gardé pendant son rechargement n'est plus pris pour une TV vide : l'écran garde les
  chaînes déjà connues, ou affiche le chargement s'il n'en a aucune (`LiveCatalogScreen`).
- Chaque étape d'import (Live prêt, films prêts, catalogue prêt) invalide le catalogue. Une
  reconstruction rendue inutile par une révision plus récente s'arrête et rend le catalogue suivant,
  au lieu de tourner en parallèle jusqu'au bout.
- La reconstruction passe avant les lots d'agrégation (`src/services/foregroundWork.ts`) : les lots
  attendent entre deux tours qu'elle soit finie.
- L'instantané du catalogue est écrit après l'affichage : son écriture attendait ≈7,8 s derrière
  les écritures d'agrégation.
- Les chaînes dérivées (nom, annuaire, langue, pays, qualité, réseau, thème, clés de recherche)
  restent en mémoire d'une reconstruction à l'autre : seules les chaînes nouvelles, modifiées ou
  corrigées sont recalculées. Résultat identique à une construction complète (catalogue réel).

| Mesure | Avant | Après |
|---|---:|---:|
| Index Live, PC, 45 k chaînes dont 10 % nouvelles | 2,9 s | 0,44 s |
| Index Live, PC, 45 k chaînes inchangées | 2,9 s | 0,14 s |
| Dernière reconstruction après l'import, émulateur, 66 k chaînes | ≈33 s | 16,8 s |

Reste :
- Pendant l'import, chaque lecture attend les écritures en cours (≈7 à 12 s pour une lecture
  triviale sur émulateur) : les nouvelles chaînes n'apparaissent qu'en fin d'import (≈78 s après
  « Live prêt » pour une source de 4,4 k chaînes, 13 k films et 2,8 k séries).
- Premier import, sans catalogue en mémoire : 67 s à froid pour 62 k chaînes sur émulateur.

## Suppression d'une source (4 décembre 2026)

Les transactions exclusives d'expo-sqlite ouvraient une connexion sans clés étrangères : supprimer
une source ne supprimait ni ses chaînes, ni ses titres, ni ses sources de catalogue (Films et Séries
les comptaient encore). Chaque connexion d'écriture a maintenant les PRAGMA de la connexion
principale, clés étrangères comprises. La migration V26 termine les suppressions passées.

| Mesure (source de 44 k chaînes, 131 k films, 28 k séries) | Avant | Après |
|---|---:|---:|
| Suppression, PC (base de 1 Go) | instantanée, restes conservés | 10 s |
| Suppression, émulateur | instantanée, restes conservés | 151 s |
| Purge V26, PC (une source orpheline) | — | 14 s (37 s table par table) |
| Premier démarrage après mise à jour, émulateur (restes de 7 sources) | — | 237 s, une fois |
| Import, PC, clés étrangères actives / inactives | 8,2–8,8 s | 8,6–9,4 s (bruit) |

- Le déclencheur `aggregation_channel_delete` parcourait toute la table `aggregation_sources` pour
  chaque chaîne supprimée (44 k × 203 k lignes) : il passe par l'index `(playlist_id, origin_kind,
  origin_id)`.
- Cache de 2 Mo sur la connexion de suppression : 10 s au lieu de 5 s avec 64 Mo, 16 Mo retenus.
- Import sur émulateur juste après la purge (base non vidée) : Live prêt 35 s, catalogue 197 s
  (référence données vidées : 22,9 s et 115 s) ; non comparé à données vidées.

### Suppression en arrière-plan

La source disparaît de l'écran Sources et du Live dès la confirmation ; ses lignes sont supprimées
ensuite par lots, une transaction par lot, sur la connexion d'écriture des longs travaux. Une
suppression interrompue (app fermée) reprend au démarrage.

| Émulateur, source de 203 k contenus, app au repos | Une transaction | Par lots |
|---|---:|---:|
| Source retirée de l'écran Sources | 151 s | immédiat |
| Transaction de masquage (file d'écriture comprise) | — | 13,8 s → 8,2 s* |
| Sources du catalogue supprimées (Films et Séries vides) | 151 s | 23 s |
| Nettoyage complet | 151 s | 96 s (240 transactions) |
| Écritures (favoris, reprise) bloquées au plus | 151 s | 0,5 s en général, 3,9 s au pire |

\* Le nettoyage des reprises listait les 131 k titres de la source (1,5 s sur PC) : il part
désormais des reprises existantes. Les 8,2 s restantes sont l'attente derrière l'index de recherche
encore en construction.

- Ordre : sources du catalogue d'abord (Films et Séries ne les comptent plus, et supprimer un film ne
  les met plus à jour une à une : 7× plus lent sinon), puis films, épisodes, séries, chaînes.
- Taille des lots adaptée à l'appareil : chaque transaction vise 250 ms, commit compris, sans l'attente
  derrière les autres écritures (mesurée avec, elle faisait tomber les lots à 100 lignes pendant un
  import : des milliers de transactions, plus de 30 min). PC : 15 s au lieu de 8 s en une transaction.
- Petite source (17 k contenus) : nettoyage complet en 31 s.

Limites constatées :
- Pendant le nettoyage, les lectures attendent les écritures : Films et Séries peuvent afficher les
  anciens titres jusqu'à la fin (comme avant, pendant la transaction unique).
- Import sur émulateur, données vidées : catalogue 161 s, indexation 402 s ; les références de 115 s
  et 220 s datent d'avant l'index de recherche et ne sont pas comparables.

### Identités du catalogue d'une source supprimée

Une source supprimée laissait ses identités (`canonical_contents`), jamais affichées faute de source,
mais comparées à chaque nouveau titre. Elles sont maintenant supprimées après la source, en arrière-plan
(sauf favori, reprise ou correction de l'utilisateur, et séries dont un épisode reste), avec leurs
genres et leurs mots de recherche. V27 rattrape celles des suppressions passées.

| Émulateur, réimport du même catalogue (203 k contenus) | Avec les restes | Après nettoyage |
|---|---:|---:|
| Propositions de fusion | 161 660 | 765 (comme une base vide) |
| Dédoublonnage | 470 s | 9 s |
| Mots de recherche | 327 s | 79 s |
| Indexation totale | 1 376 s | 577 s (402 s sur base vidée) |

- Mots de recherche supprimés dans l'ordre de l'index, par plages, et non identité par identité : les
  mots d'une identité sont répartis dans tout l'index, et chaque lot en réécrivait la plus grande partie
  au commit (PC, 203 k identités : 99 s → 11 s, 71 transactions de 0,35 s au plus).
- Émulateur : 203 k identités en 204 s après la suppression de la source ; rattrapage V27 de 427 k
  identités en 377 s au démarrage (1 s par transaction au plus).
- Suppression complète d'une source de 203 k contenus lancée juste après son indexation, stockage
  plein à 80 % : catalogue vidé en 137 s, lignes en 295 s (une transaction de 6,9 s), identités en
  204 s de plus. Au repos, sur données vidées : 23 s et 96 s.

## Guide TV des sources Xtream (2026-12-04)

Catalogue réel rejoué par `node scripts/fake-xtream-server.cjs .tmp-tests/real-catalog.json 8099` : 3 285 identifiants de guide sur 44 920 chaînes. Le serveur génère un `xmltv.php` de 165 Mo (481 581 programmes, 7 jours).

- Émulateur, pendant la réindexation des règles v4 : guide lu en flux en 504 s, 149 139 programmes gardés (3 h passées, 48 h à venir), 75 transactions, la plus longue 609 ms, pas de plantage mémoire.
- Écran Guide : la requête `guideRange` passe par les chaînes puis l'index du guide (`CROSS JOIN`). Dans l'autre ordre elle dépasse 2 min sur PC ; dans celui-ci 121 ms sur PC. Sur l'émulateur, programmes affichés 30 s après l'installation, démarrage à froid compris.

## Actualisation Xtream d'une vraie source (2026-12-07)

Source réelle de 44 897 chaînes, 132 818 films et 28 746 séries, sur émulateur Android TV. Les durées viennent des jalons `perf:import:refresh-*` de `refreshXtreamPlaylist`.

| Étape | Avant (`449708a`) | Lignes par lots (`5fe369f`) | Lignes changées seules (`c1f9c05`) |
|---|---|---|---|
| Téléchargement des listes | environ 90 s | 85 s | 84 s, puis 95 s |
| Épisodes relus | environ 20 s | 4 s (1 série) | 4 s, puis 3 s |
| Enregistrement du catalogue | environ 365 s | 153 s | **81 s** au premier passage, **65 s** ensuite |
| Total | 8 min 07 | 4 min 01 | **2 min 49**, puis **2 min 44** |
| Résultat | +12, 56 modifiés, 207 612 inchangés | +10, 46 modifiés, 207 634 inchangés | +0, 90 modifiés, puis +0, 10 modifiés |

Le premier passage après la mise à jour réécrit les lignes dont une colonne dérivée suivait une règle plus ancienne. Le téléchargement chez le fournisseur est maintenant la plus longue étape.

Les durées « avant » viennent d'un relevé de la bannière toutes les 15 s, à 15 s près. Avant les lots, l'actualisation écrivait chaque titre et son entrée fournisseur ligne par ligne, soit environ 400 000 appels natifs.

**Banc `bench-import 0.25`** (liste du lendemain : 111 chaînes renommées, 12 supprimées, 12 films nouveaux) :
- actualisation : 102 268 → 286 appels SQLite ;
- le CI vérifie maintenant `--max-refresh-calls 600`.

**Où passe le reste, profil PC au quart du volume** (environ 5,4 s) :
- moitié : relecture de l'existant et comparaison ;
- moitié : réécriture des lignes, dont films 1,3 s, entrées fournisseur 0,6 s et chaînes 0,5 s.

Presque toutes les lignes réécrites étaient inchangées.

**Lignes changées seules (`c1f9c05`) :**
- Chaque ligne est comparée sur toutes les colonnes écrites. Les entrées fournisseur partent entières, mais SQLite n'écrit que celles qui diffèrent.
- Une empreinte calculée en JavaScript a été essayée puis écartée : sur PC, l'actualisation passait de 5,3 s à 7,3 s, et l'import de 1,9 s à 3,8 s.
- Banc au quart du volume : actualisation de 5,2 s à 2,5 s, et de 286 à 94 appels.
- op-sqlite n'apporterait presque rien ici.

## Premier import d'une vraie source (2026-12-07)

Même catalogue réel (44 920 chaînes, 132 625 films, 28 712 séries), servi par `scripts/fake-xtream-server.cjs` à un émulateur Android TV neuf (`pm clear`). Durées comptées depuis « Continuer », d'après les jalons `perf:import:*`.

| Étape | Avant (`1416c40`) | Index à côté (`f470139`) |
|---|---|---|
| Live regardable | 29 s | 27 s |
| Catalogue enregistré | 3 min 03 | 2 min 59 |
| Classement terminé (films et séries par catégorie) | 11 min 50 (528 s) | **8 min 29** (330 s) |
| Recherche par mots prête | 11 min 50 | **10 min 44** |

Le Live était déjà regardable en moins de 30 s : l'objectif « Live en 90 s » est tenu. Le premier import est dominé par le classement.

**Ce qui a changé :**
- Le classement n'écrit plus l'index de mots lot par lot. Chaque lot dispersait ses écritures dans tout l'index, et chaque validation réécrivait des pages partout.
- L'index est reconstruit une fois le classement fini, dans des tables à part, puis échangé d'un coup avec l'ancien.
  - Les mots sont insérés dans l'ordre de l'index, par groupes de 50 000.
  - Pendant la reconstruction, la recherche lit l'ancien index. S'il est vide (premier import), elle lit l'ancien balayage.
- Cette reconstruction est choisie au premier import, ou quand un passage apporte au moins 20 000 titres nouveaux pour un index pas plus de 4 fois plus grand. Sinon, l'index reste mis à jour lot par lot (actualisations).
- Les titres modifiés pendant la reconstruction (détails des films) sont repris dans la transaction de l'échange. Une première version recommençait la reconstruction à chaque détail reçu et ne finissait jamais sur appareil.

**Reconstruction sur l'émulateur** (124 903 titres, 135 s, une tentative, 42 titres repris) :
- préparation des mots : 113 s ;
- écriture dans l'ordre de l'index : 15 s ;
- échange : 7 s.

**Profil PC sur une copie de la vraie base** :
- classement de 164 s à 87 s, puis 93 s mesurés pendant une compilation Android ;
- reconstruction en 17 s : préparation 12,8 s, écriture 4,4 s, échange 0,24 s ;
- index identique à l'ancien chemin : 1 206 979 mots et 125 511 titres, aucune différence (`EXCEPT` dans les deux sens) ;
- fichier plus gros de 124 Mo : la table de préparation laisse 137 Mo de pages libres, réutilisées par les écritures suivantes. Les pages occupées baissent de 14 Mo.

**Reste à gagner :**
- La préparation des mots coûte 9 fois plus sur l'émulateur que sur PC. Elle relit chaque source et extrait le nom et la langue de son JSON brut, puis découpe les mots en JavaScript.
  - Pistes : lire ces champs dans une colonne allégée (catalogue allégé), ou garder les mots calculés pendant le classement.
- Le classement lui-même (330 s sur l'émulateur) :
  - lecture des entrées : 59 s ;
  - aller-retour avec le worker : 62 s ;
  - normalisation : 36 s ;
  - écritures : 94 s (titres 29 s, sources 31 s, genres 35 s).

### Mots préparés par numéro de titre (2026-12-07, `9adc52d`)

Même banc : catalogue réel servi par `scripts/fake-xtream-server.cjs`, émulateur Android TV neuf, aucun autre travail lourd sur le PC pendant la mesure.

| Étape | Index à côté (`f470139`) | Mots numérotés (`9adc52d`) |
|---|---|---|
| Live regardable | 27 s | 28 s |
| Catalogue enregistré | 2 min 59 | 3 min 04 |
| Classement terminé | 8 min 29 (330 s) | 8 min 35 (331 s) |
| Recherche par mots prête | 10 min 44 | **9 min 58** |

**Reconstruction de l'index :**

| | Premier import, avant | Premier import, après | À froid, avant | À froid, après |
|---|---|---|---|---|
| Total | 135 s | **82 s** | 197 s | **93 s** |
| Préparation des mots | 113 s | 75 s | 162 s | 81 s |
| Écriture dans l'ordre de l'index | 15 s | 6,4 s | 29 s | 11 s |
| Échange | 7 s | 0,3 s | 6,1 s | 1,2 s |

« À froid » : l'émulateur redémarre sur une copie de la vraie base avec une reconstruction due, puis l'app s'ouvre sur l'accueil.

**Ce qui a changé :**
- **Mots sans identifiant.** Un mot préparé portait l'identifiant et la clé de son titre, soit 130 caractères en moyenne, écrits puis relus pour 1,2 million de mots. Il ne garde plus que le numéro de son titre. Les identifiants et les clés sont dans une table de 125 000 lignes, jointe au moment de l'écriture.
- **Découpage par SQLite.** Les mots sont découpés à partir des documents déjà écrits, et aucun mot ne traverse plus le pont JavaScript. À froid, l'écriture des mots préparés et des documents passe de 52 s à environ 9 s (documents 6,7 s, découpage 2,7 s).
- **Listes de titres sur la connexion d'écriture.** Elles passaient par la connexion partagée avec les écrans. Au démarrage à froid, une liste attendait derrière les lectures de l'accueil (jusqu'à 55 s), et les titres de l'accueil attendaient derrière elles (`home-titles` de 41 à 47 s). Ils s'affichent maintenant en 3,1 à 3,8 s. Le comptage des groupes de mots a été déplacé de la même façon.
- **Pauses pour l'écran.** La reconstruction cède toujours la place à l'écran. Dans une mesure à froid où l'app reconstruisait son catalogue Live (29 s), elle a fait 27 s de pauses, pour un total de 121 s.

**Profil PC sur une copie de la vraie base :**
- reconstruction de 13,1–16,2 s à 9,9–10,8 s ;
- fichier plus petit de 144 Mo ;
- index identique à celui de l'ancien chemin.

**Reste à gagner :**
- **Lecture des sources : 49 à 55 s** sur 75 à 81 s de préparation. Chaque source garde un JSON brut d'environ 2 Ko, dont seuls le nom et la langue servent. Le catalogue allégé (P1) supprime cette lecture.
- Calcul des mots en JavaScript : 9 à 13 s.
- Le classement (330 s) reste le gros du premier import.

**Pistes écartées pour l'instant :**
- **Index d'expression sur le nom et la langue** (`->>`) : un JSON mal formé ferait échouer les insertions, et l'index coûterait à chaque écriture. Il vaut mieux attendre le catalogue allégé.
- **Préparation dans un fichier attaché à part :** les validations ne coûtent que 0,7 à 2 s.
- **Numéro de titre dans `search_terms` lui-même :** la recherche serait 2 à 3 fois plus lente sur les mots fréquents, et il faudrait une migration.

### Classement et guide TV allégés (2026-12-07, `b7575fd`, `5b1732a`, `926fd11`)

Même banc : catalogue réel servi par `scripts/fake-xtream-server.cjs` à l'émulateur Android TV neuf (`pm clear`). Durées comptées depuis « Continuer ». Une mesure par colonne.

| Étape | Avant (`b17800f`) | Genres, pages, guide (`5b1732a`) | Lots de 1 024 (`926fd11`) |
|---|---|---|---|
| Live regardable | 27 s | 28 s | 28 s |
| Catalogue enregistré | 3 min 04 | 3 min 00 | 3 min 01 |
| Guide TV | 141 s | 89 s | 125 s |
| Classement | 331 s | 268 s | **245 s** |
| dont validations (COMMIT et recopie du journal) | 52 à 56 s (estimé) | 53 s | **26 s** |
| dont attente de la file d'écriture | 93 à 96 s (estimé) | 21 s | 26 s |
| Recherche prête | 9 min 58 | 9 min 05 | **8 min 41** |

Les chiffres « avant » de la file et des validations viennent d'une mesure instrumentée, perturbée par d'autres travaux sur le PC. Ils servent d'ordre de grandeur.

**Ce qui a changé :**
- **Genres en mémoire.** Les genres des titres créés par le passage ne sont plus relus dans le JSON de toutes leurs copies : de 34 à 22–27 s.
- **Pages inchangées sautées.** Les 80 pages de chaînes déjà classées n'ouvrent plus de transaction. Elles attendaient chacune derrière le guide.
- **Guide lu en octets.** Le guide est lu en octets et filtré avant décodage. La lecture rend la main toutes les 50 ms pendant le classement.
- **Mots des titres de programmes après le classement.** Leurs 70 transactions passent après le classement, dans la reconstruction de l'index de recherche (138 000 titres, compris dans ses 96 s).
- **Lots plus gros, journal recopié moins souvent.** Lots de 1 024 titres, point de contrôle du journal à 8 192 pages au lieu de 1 000. Sur PC, un lot de 512 titres touchait 2 600 pages d'index, soit 4,9 Go écrits dans le journal pour tout le classement, et chaque validation les recopiait dans la base.

**Reste à gagner dans le classement (245 s) :**
- lecture des pages et normalisation dans le worker : 53 s et 61 s ;
- écriture des titres, des sources et des genres : 34, 29 et 22 s ;
- recherche des candidats : 25 s.

Le catalogue allégé (P1) réduirait la lecture et l'écriture des sources (JSON brut de 2 Ko par copie).

### Banc sans boîtier de référence (2026-12-08)

Aucun boîtier n'est acheté. Deux outils les remplacent :

- **Émulateur bridé.** `bash scripts/device-bench/create-low-end-avd.sh` crée `NexusPlayer_TV_LowEnd` : 1 Go de mémoire et 2 cœurs, comme un Fire TV Stick Lite. Il reproduit le manque de mémoire, pas la lenteur du processeur : un cœur x86 de PC reste plusieurs fois plus rapide qu'un Cortex-A53. Ses temps sont donc un minimum.
- **Mesures répétées.** `python scripts/device-bench/measure-first-import.py --runs 3` refait le premier import et donne la médiane de chaque étape. Il demande le faux serveur (`node scripts/fake-xtream-server.cjs <catalogue> 8099`) et refuse tout appareil qui n'est pas l'émulateur de banc nommé, car il efface les données de l'app.

**Contrôle avant commit :** `npm run validate` (types, lint, tests, banc d'import). Le banc vérifie aussi la taille de la base une fois classée : **298,9 Mo à l'échelle 0,25**, plafond à 345 Mo (+15 %). Le catalogue allégé devra la faire baisser. `npm run verify:aggregation` compare le classement à celui du dernier commit.

**Essai écarté : empreinte du JSON brut (2026-12-08).** Garder dans `raw_json` le nom, l'adresse et une empreinte 64 bits à la place du JSON du fournisseur fait passer la base de 298,9 à 266,5 Mo (−11 % à l'échelle 0,25, environ −5 % sur la vraie source). Mais l'empreinte se calcule caractère par caractère en JavaScript, à chaque écriture de source. En mode interprété (`node --jitless`, proche de Hermes, qui n'a pas de JIT), cela coûte environ 3 s pour 60 000 titres d'1 Ko. Pour la vraie source (environ 250 000 sources), on estime 40 à 60 s de plus sur un processeur de boîtier bas de gamme. Le gain de place ne vaut pas ce temps d'import. À reprendre avec le cœur Rust (P4), où ce calcul est presque gratuit.

Note sur le banc : il exécute le code de l'app dans un contexte `vm` de Node, où chaque lecture d'une variable globale (`Math`…) est lente. Les boucles par caractère y paraissent beaucoup plus coûteuses qu'en vrai (`stableId` : environ 2 s). Pour juger leur coût, on utilise `node --jitless` sur une copie isolée de la boucle.

### Accueil : suggestions et titres récents (2026-12-08)

Sur la copie de la vraie base, les rangées « Pour vous » de l'accueil classaient tout le catalogue selon les goûts déclarés (pays lu dans chaque source) : **20,6 s** pour les films et **4 s** pour les séries sur PC. Elles tenaient l'unique connexion SQLite, donc les autres lectures de l'accueil attendaient derrière. Sur l'émulateur TV, `perf:app:home-titles` arrivait entre **16 et 38 s** après le lancement.

**Correctif :**
- les suggestions classent désormais un petit lot de candidats lus par l'index : les favoris, puis les 200 derniers titres des thèmes préférés, puis les derniers titres. Elles prennent **44 ms** (films) et **32 ms** (séries) ;
- les pages « derniers titres » et « A-Z » lisent d'abord les identifiants de la page par l'index, puis leurs cartes. Le plan ne trie plus aucune table temporaire (`catalogPagePlan.test.ts`).

**Émulateur TV, 3 démarrages à froid :** `home-titles` à **6,1 s, 0,6 s et 3,7 s**, contre 16 à 38 s avant. `home-usable` reste à environ 0,5 s. Quand les titres tardent, c'est qu'ils passent après la relecture du catalogue Live (`perf:live:catalog-snapshot`, 2,7 à 3,3 s), qui occupe le fil JavaScript. C'est la prochaine lenteur à traiter.

### Relecture du catalogue Live au démarrage (2026-12-08)

Avec une grosse source (34 037 chaînes regroupées), le catalogue Live enregistré fait 19 fichiers d'environ 2,5 Mo. Sur l'émulateur TV, sa relecture prend :
- **lecture : 1,8 à 2 s.** Elle est asynchrone et ne bloque pas l'écran ;
- **décodage JSON : 0,4 à 0,55 s,** qui bloque le fil JavaScript.

**Essai écarté :** lire 4 fichiers à la fois ne gagne que 0,15 s (1,77 à 1,88 s au lieu de 2,03 s). Le coût vient du volume lu, pas de l'enchaînement des fichiers. Comme Android garde en mémoire environ trois fois chaque fichier pendant sa lecture, on reste à un fichier à la fois.

**Piste suivante :** un format plus compact. Chaque variante répète le nom de la source, celui du dossier, son nom affiché et son texte de recherche. Une table de chaînes partagées et des textes de recherche recalculés à la demande réduiraient à la fois la lecture et le décodage.

### Sources classées sans le JSON du fournisseur (2026-12-08)

`aggregation_sources.raw_json` gardait une copie entière de chaque source, avec tout l'enregistrement du fournisseur (affiches, bande-annonce, identifiants) : environ 730 octets par chaîne, 800 par film et 2 000 par série. Cet enregistrement est déjà rangé une fois dans `aggregation_payloads`. `raw_json` ne garde plus que ce que le classement lit : les champs de la source, les champs du fournisseur listés dans `NORMALIZE_PAYLOAD_FIELDS` et le nom de la série parente. C'est le même objet que celui envoyé au worker.

**Banc sur le vrai catalogue** (`node --max-old-space-size=8192 scripts/bench-import.cjs --catalog .tmp-tests/real-catalog.json`, 206 257 sources, sur PC) :

| | Avant | Après |
|---|---|---|
| Base classée | 1 620,5 Mo | **1 371,4 Mo (−15 %)** |
| Classement | 34,1 s | 33,3 s |
| Index de recherche | 7,5 s | 7,4 s |

Le temps ne bouge pas sur PC : la sérialisation porte sur un objet plus petit, sans calcul supplémentaire. Sur un boîtier, ce sont environ 250 Mo de moins à écrire dans la base et dans son journal.

**Effets de bord :**
- **Affiche ou bande-annonce changées seules :** la source n'est plus reclassée à l'actualisation.
- **Bases déjà installées :** une ligne écrite à l'ancien format est encore reconnue (comparaison du JSON complet), donc la mise à jour ne reclasse rien (`npm run verify:aggregation` : 3 756 sources inchangées). Elle passe au nouveau format à sa prochaine modification.
- **Banc à l'échelle 0,25 :** il ne bouge pas (295,6 Mo), car ses sources synthétiques n'ont presque pas de champs fournisseur.

Le banc accepte désormais `--catalog` pour rejouer un catalogue enregistré par `fake-xtream-server`. Il utilise alors des identifiants `playlist2_`, sans perte. Les anciens hachages de 32 bits se télescopent au-delà d'environ 100 000 titres.

### Premier import sur l'émulateur après `ddbc5fb` (2026-12-08)

Même banc : émulateur Android TV `NexusPlayer_TV_Bench` neuf, catalogue réel servi par `fake-xtream-server`, une mesure par colonne.

`measure-first-import.py` gardait le premier jalon de chaque nom : il lisait donc le classement du Live seul, qui tourne pendant le téléchargement des films. Il distingue maintenant `live-aggregation` du classement complet qui suit « catalogue enregistré », et `searchIndex` est la reconstruction qui le suit.

| Étape (depuis « Continuer ») | `ddbc5fb` | + champs extraits par SQLite | + connexion de lecture dédiée |
|---|---|---|---|
| Live regardable | 25 s | 29 s | 28 s |
| Classement du Live | 65 s | 67 s | 77 s |
| Catalogue enregistré | 2 min 45 | 3 min 08 | 3 min 54 |
| Classement complet | 188 s, fini à 5 min 54 | 175 s, fini à 6 min 04 | 272 s, fini à 8 min 26 |
| dont lecture des pages | 44 s | 45 s | 68 s |
| Recherche prête | **7 min 03** | 7 min 12 | 10 min 34 |

La précédente mesure de référence donnait un classement de 245 s et une recherche prête à 8 min 41.

**Deux essais écartés :**
- **Champs du fournisseur extraits par SQLite** (`json_each`, seuls les champs lus par le classement) : la lecture des pages ne baisse pas. Ce n'est donc pas la taille des fiches qui la ralentit.
- **Pages lues sur une connexion à part** : aucun gain visible. Cette mesure est plus lente sur toutes les étapes, y compris celles qui n'ont pas changé (guide 152 s au lieu de 98 à 102 s).

**Le banc est limité par la mémoire.** L'émulateur a 2 Go, comme un Fire TV Stick 4K Max. Après l'import, 1,7 Go sont occupés et 642 Mo sont en swap compressé. L'app pèse 512 Mo au repos (PSS), dont environ 350 Mo de tas JavaScript (275 Mo en mémoire, 73 Mo en swap). La base de 1,4 Go ne tient donc pas dans le cache, et le swap coûte du processeur. Une mesure isolée peut varier de 40 %.

**Prochaine piste :** réduire ce que l'app garde en mémoire après l'import (objectif P2 : 250 Mo ou moins sur un Fire TV Stick Lite).

### Listes Xtream décodées par lots (2026-12-08)

**Mesure de la mémoire.** Les jalons `perf:import:*` portent maintenant la taille du tas JavaScript : `heapMb` (réservé par Hermes), `liveMb` (objets, déchets compris) et `externalMb`. `perf:app:memory` paraît dès que le tas bouge de 16 Mo. Sur l'émulateur TV de 2 Go, le tas montait à **432 Mo** pendant l'enregistrement des films, et ne redescendait qu'à 330 Mo même quand les objets vivants retombaient sous 100 Mo. Hermes rend peu de mémoire au système : c'est le pic qu'il faut baisser.

**Correctif.** `readCatalogJson` reconstruisait chaque entrée de la liste caractère par caractère (`token += char`). Il saute maintenant d'un guillemet, d'un échappement ou d'une accolade au suivant avec une recherche native, puis décode ensemble toutes les entrées complètes d'un morceau de 64 Ko. Le résultat est identique à `JSON.parse`, quelle que soit la découpe du flux. Mêmes limites : 128 Ko par entrée, 250 000 entrées, 128 Mo.

**PC, mode interprété** (`node --jitless`, proche de Hermes), liste des films de la vraie source (50 Mo, 132 625 entrées) : **6,0 s → 2,0 s**.

**Émulateur TV, premier import** (une mesure chacun, même APK instrumenté) :

| | Avant | Après |
|---|---|---|
| Chaînes téléchargées et décodées | 24 s | **7,6 s** |
| Live regardable | 43 s | **23 s** |
| Films enregistrés | 207 s | **116 s** |
| Catalogue enregistré | 4 min 29 | **2 min 23** |
| Pic du tas JavaScript | 432 Mo | **384 Mo** |
| Tas à la fin de l'import | 328 Mo | **288 Mo** |
| App au repos (PSS), dont swap | 532 Mo, dont 96 Mo | **480 Mo, dont 40 Mo** |
| Recherche prête | 10 min 12 | 8 min 46 |

**Effet de bord.** Les films arrivent maintenant pendant le classement du Live, qui tournait seul jusque-là. Le catalogue change en cours de passage, et ce passage n'aboutit pas. Le classement complet reprend donc toutes les sources : 282 s au lieu de 247 s. C'est la prochaine piste : ne pas lancer de classement tant que l'import écrit, ou lui faire garder ses pages déjà classées.

## R1 : la base SQLite servie par le cœur Rust sur Android (2026-12-08)

Sur Android, `src/storage/sqliteDriver.android.ts` remplace expo-sqlite par le cœur Rust (`core/src/database.rs`, rusqlite avec SQLite 3.54.1 intégré). L'interface utilisée par l'app ne change pas. Chaque connexion a son propre fil d'exécution. Même fichier, même schéma, mêmes migrations. iOS et le web gardent expo-sqlite.

**Fuite native trouvée et corrigée.** Au premier essai, le tas natif montait à 1,44 Go pendant l'import. Les compteurs ajoutés à `perf:app:memory` (`rustMb`, `sqliteMb`, `connections`) restaient bas : Rust ≈ 0 Mo, SQLite 46 Mo au plus, 3 connexions au plus. La fuite venait du C++ d'ubrn : `CMutableBuffer` n'a pas de destructeur, donc chaque chaîne envoyée de JavaScript à Rust (chaque requête et ses paramètres) restait en mémoire. `scripts/patch-ubrn.cjs` (lancé par `postinstall`) corrige ubrn avec un tampon qui libère sa copie. Après correctif : tas natif de 76 Mo après l'import.

**Démarrage à froid, base déjà remplie** (émulateur TV, médianes de 6 lancements) :

| Jalon | expo-sqlite | Cœur Rust |
|---|---|---|
| Base prête | 95 ms | **77 ms** |
| Live affiché | 211 ms | **167 ms** |
| Accueil prêt | **130 ms** | 210 ms |
| Accueil utilisable | **354 ms** | 397 ms |
| Titres de l'accueil | 457 ms | **314 ms** |
| Sagas de l'accueil | 793 ms | **634 ms** |

L'accueil prêt perd 80 ms : une connexion traite ses requêtes l'une après l'autre, alors qu'expo-sqlite laissait SQLite les entrelacer. Piste : une connexion dédiée aux lectures.

**Premier import, vraie source** (émulateur TV, une mesure, même faux serveur que plus haut) :

| Étape | Avant R1 (expo-sqlite) | R1 |
|---|---|---|
| Live regardable | 23 s | **18,7 s** |
| Films enregistrés | 116 s | **97,9 s** |
| Catalogue enregistré | 2 min 23 | **2 min 08** |
| Classement | 282 s | **218 s** |
| Recherche prête | 8 min 46 | **7 min 03** |
| Pic du tas JavaScript | 384 Mo | **304 Mo** |
| App au repos (PSS) | 480 Mo | **424 Mo** |

Le critère d'R1 est tenu sur l'import et la plupart des jalons du démarrage ; seul l'accueil prêt recule de 80 ms.

## R2, premier incrément : listes Xtream lues et écrites par le cœur (2026-12-08)

Sur Android, `src/services/xtreamSectionDownload.android.ts` envoie la liste Xtream au cœur par morceaux de 64 Ko pendant le téléchargement. Le JavaScript garde le réseau. Le cœur (`core/src/xtream.rs`) lit le JSON en flux, valide, dédoublonne et prépare les lignes dans des blocs compressés en LZ4. Il les écrit ensuite d'un coup, dans la transaction de l'import (`store_xtream_section`). Le verrou d'écriture n'est pas pris pendant le téléchargement. iOS, le web et les tests gardent le chemin JavaScript.

**Équivalence.** `npm run verify:core-xtream` importe la même liste par les deux chemins et compare chaque colonne et l'ordre des lignes. Sur la vraie source, toutes les tables sont identiques : 44 920 chaînes, 132 625 films, 28 712 séries, 206 257 fiches et 1 182 catégories. Le contrôle automatique utilise un catalogue synthétique.

**Fichiers temporaires de SQLite.** Le cœur ouvrait ses connexions avec `temp_store` en fichier, alors qu'expo-sqlite le met en mémoire. Les insertions dans les tables qui ont beaucoup d'index étaient 5 fois plus lentes. `open_connection` met désormais `temp_store = MEMORY`.

**Sur PC, hors réseau** (`core/examples/xtream_import.rs`, lecture puis écriture) : Live 1,1 s + 1,2 s ; films 2,4 s + 4,7 s ; séries 0,8 s + 1,3 s.

**Premier import, vraie source** (émulateur TV, même faux serveur, une mesure par colonne) :

| Étape | R1 | R2, blocs bruts | R2, blocs LZ4 |
|---|---|---|---|
| Live regardable | 18,7 s | **7,8 s** | 13,4 s |
| Films enregistrés | 97,9 s | **53,5 s** | 55,3 s |
| Catalogue enregistré | 2 min 08 | **69,4 s** | 70,3 s |
| Guide prêt | 122,6 s | 214,5 s | 192,2 s |
| Classement terminé | 346 s | 348 s | **314,5 s** |
| Recherche prête | 7 min 03 | 7 min 27 | **6 min 43** |
| Tas JavaScript, jusqu'au catalogue | — | 144 Mo | **136 Mo** |
| Pic du tas JavaScript | 304 Mo | 240 Mo | 244 Mo |
| Mémoire Rust, au plus | ≈ 0 | 230 Mo | **48 Mo** |
| App au repos (PSS) | 424 Mo | 445 Mo | 428 Mo |

Le Live regardable varie de 7,8 s à 13,4 s : le téléchargement du Live finit à 11,2 s dans la seconde mesure. Une seule mesure ne suffit pas pour trancher.

Le critère d'R2 n'est pas encore tenu. Le catalogue est enregistré en 70 s au lieu de 60 s, réseau compris. Le tas JavaScript reste sous 150 Mo jusqu'au catalogue, puis monte à 244 Mo avec le guide et le classement. Restent : l'actualisation par différence, le M3U, et le guide et le classement dans le cœur.

## R2, deuxième incrément : actualisation Xtream par le cœur (2026-12-08)

Sur Android, l'actualisation envoie aussi ses trois listes au cœur pendant le téléchargement (`downloadXtreamCatalog`). Dans la transaction de l'actualisation, `refresh_xtream_catalog` (`core/src/refresh.rs`) compare chaque ligne reçue à la ligne en base. Les lignes en base sont réduites à des empreintes de leurs cellules. Le cœur n'écrit que les lignes nouvelles ou changées, et supprime celles qui ont disparu. Les épisodes restent en TypeScript, dans la même transaction : la dernière version valide est gardée jusqu'à la validation.

**Équivalence.** `npm run verify:core-xtream` actualise ensuite les deux bases avec des listes modifiées : entrées supprimées, renommées ou nouvelles ; catégories renommées, supprimées ou nouvelles ; détails lus depuis la fiche d'un film ; anciens films sans `list_signature`. Sur la vraie source, les lignes et le rapport (ajoutés, modifiés, supprimés, inchangés) sont identiques à ceux de `syncXtreamCatalog`.

**Sur PC** (vraie source, listes modifiées, réglages d'écriture de l'app) : actualisation écrite en 6 à 10 s par le cœur, contre 28 à 34 s pour le TypeScript, lecture des listes comprise.

**Émulateur TV, même catalogue déjà importé, faux serveur, liste inchangée** (`scripts/device-bench/measure-refresh.py`, l'APK installée par-dessus) :

| Étape | TypeScript (R2, 1er incrément) | Cœur Rust (2 mesures) |
|---|---|---|
| Listes téléchargées et lues | 47,1 s | **24,0 s** |
| Épisodes relus | 3,7 s | 2,9 s |
| Enregistrement | 83,8 s | **21,2 s** |
| Actualisation complète | 2 min 15 | **48 s** |
| Pic du tas JavaScript | 752 Mo | **124 Mo** |
| Mémoire Rust, au plus | — | 111 Mo |

Une première tentative en TypeScript, pendant une compilation sur le PC, avait échoué au milieu de la liste des films (« unexpected end of stream ») ; la dernière version valide avait été gardée.

Les trois listes attendent ensemble dans le cœur jusqu'à l'écriture, d'où les 111 Mo. Il reste 21 s d'enregistrement pour une liste inchangée : la relecture des lignes en base et la comparaison des 206 000 entrées fournisseur par SQLite.

## R2, troisième incrément : listes M3U lues et écrites par le cœur (2026-12-08)

Sur Android, la playlist M3U téléchargée (ou le fichier choisi) passe au cœur 64 Ko par 64 Ko (`src/services/m3uRead.android.ts`). `M3uReader` (`core/src/m3u.rs`) la décode et la lit au fil de l'eau ; les lignes à écrire restent dans le cœur, le JavaScript ne reçoit que les comptes. `Database.storeM3u` écrit le premier import, `Database.replaceM3u` l'actualisation (`core/src/m3u_store.rs`), dans la transaction de l'app.

**Équivalence.** `npm run verify:core-xtream` importe aussi une playlist tirée de la liste Live, avec les cas difficiles des fournisseurs (guillemets et virgules dans les titres, attributs sans guillemets, doublons, adresses répétées, mal encodées ou au mauvais port, lignes sans `#EXTINF`, CRLF, BOM), en UTF-8 ; puis l'actualise en UTF-16 avec des favoris et des dernières lectures à garder ; puis importe une playlist en Windows-1252. Sur la vraie source (49 004 chaînes à l'import, 46 744 à l'actualisation, 908 favoris gardés), les lignes, l'ordre d'insertion, les comptes, l'empreinte et le rapport sont identiques à ceux de `parseM3uBytes` et `M3uImportRepository.ts`.

**Émulateur TV, faux serveur, Live de la vraie source en M3U** (`/bench.m3u`, 12,6 Mo, 44 897 entrées ; `measure-first-import.py --m3u`, puis `measure-refresh.py` sur la liste inchangée ; 2 mesures de chaque côté, la même app avec ou sans `m3uRead.android.ts`) :

| Étape | TypeScript | Cœur Rust |
|---|---|---|
| Playlist téléchargée et lue | 17,6 à 18,1 s | **6,6 à 7,1 s** |
| Chaînes enregistrées (depuis le début) | 35,2 à 36,2 s | **8,6 à 9,3 s** |
| Tas JavaScript, chaînes enregistrées | 96 Mo | **16 à 20 Mo** |
| Mémoire Rust, au plus pendant la lecture | — | 42 Mo |
| Classement qui suit (inchangé) | 92,5 à 93,4 s | 93,0 à 93,9 s |
| Actualisation : playlist lue | 16,8 à 17,2 s | **6,8 à 7,5 s** |
| Actualisation : enregistrement | 54,3 à 57,2 s | **27,4 à 39,9 s** |
| Actualisation complète | 71,1 à 74,4 s | **34,3 à 47,4 s** |

L'actualisation remplace toutes les chaînes de la playlist, comme le chemin TypeScript : il reste 27 à 40 s d'écriture pour une liste inchangée. Le rapport d'une liste inchangée comptait 34 391 chaînes « modifiées » dans les deux chemins : il comparait la langue et le pays bruts de la playlist reçue à ceux déduits du nom et enregistrés en base. Corrigé ensuite des deux côtés (`asStored` dans `playlistSync.ts`) : 44 920 inchangées et 0 modifiée sur l'émulateur.

## R2 : critère du premier import Xtream (2026-12-08)

Le critère d'R2 est « catalogue enregistré en 60 s ou moins, hors réseau ». Il se lit sur les jalons de la seconde mesure du premier import (vraie source, émulateur TV, faux serveur), en retirant à chaque section le temps de son téléchargement :

| Section | Téléchargée | Enregistrée | Hors réseau |
|---|---|---|---|
| Live (44 920 chaînes) | 6,0 s | 8,0 s | 2,0 s |
| Films (132 625) | 36,7 s | 54,3 s | 17,6 s |
| Séries (28 712) | pas de jalon | 72,8 s | 18,5 s au plus, téléchargement compris |
| **Catalogue** | | **72,8 s réseau compris** | **38 s au plus** |

Le critère est tenu : 38 s au plus hors réseau, contre 60 s demandées. Le tas JavaScript reste à 144 Mo jusqu'au catalogue enregistré (critère : moins de 150 Mo). Il monte ensuite à 240 Mo pendant le guide et le classement, qui relèvent de R3 et R4.

## R3, premier incrément : normalisation et classement des sources par le cœur (2026-12-08)

Sur Android, `src/aggregation/worker.native.ts` envoie chaque lot de 1 024 sources au cœur (`normalizeBatchOffThread`, sur un fil à part) au lieu du worklet TypeScript. `core/src/normalize.rs` porte `normalizeBatch` et `classifyBatch` et rend le même JSON que `processBatchJson`. Sans le cœur, ou s'il refuse un lot, le worklet reste.

**Équivalence.** `npm run verify:core-xtream` classe le catalogue importé et passe chaque lot au cœur. Sur la vraie source, les 326 071 contenus de 354 lots sont identiques à ceux du TypeScript.

**Sur PC** (vraie source, 354 lots) : 5,7 s pour le cœur. Node, avec son compilateur JIT, met 4,7 s (normalisation 3,1 s, classement 1,6 s). Hermes n'a pas de JIT. Une première version prenait 12,1 s : chaque entrée de métadonnées créait une table de hachage, et le JSON passait par un arbre `Value`. Le JSON est désormais écrit directement.

**Premier import, vraie source** (émulateur TV, faux serveur, une mesure) :

| Étape du classement | TypeScript (R2) | Cœur Rust |
|---|---|---|
| Normalisation et classement des lots | 74,4 s | **27,5 s** |
| Aller-retour du fil de travail | 90,9 s | **30,1 s** |
| Attente d'un lot préparé | 4,4 s | 1,6 s |
| Classement complet | 283,0 s | 271,8 s |
| Tas JavaScript, fin du classement | 240 Mo | 232 Mo |

Le classement complet ne gagne que 11 s. La préparation des lots tourne en parallèle des écritures, et ce sont les écritures qui fixent la durée : écriture des titres 43 s, des sources 26 s, des genres 20 s, préchargement 27 s, doublons 21 s, validation 48 s. L'étape suivante d'R3 porte la boucle d'écriture (`rebuildBatches`) dans le cœur.

## R3, deuxième incrément : la boucle d'écriture du classement dans le cœur (2026-12-08)

Sur Android, `rebuildBatches` confie chaque page au cœur (`core/src/aggregate.rs`). `prepareAggregation` lit la page, la compare aux sources déjà classées et normalise celles qui ont changé, hors transaction : une page inchangée n'entre donc pas dans la file d'écriture. `aggregateBatch` identifie, dédoublonne et écrit le reste dans la transaction ouverte par l'app. L'app garde la vérification de la révision du catalogue, l'index des mots, les horloges et le curseur. Sans le cœur, la boucle TypeScript reste.

**Équivalence.** `npm run verify:core-xtream` classe chaque passe par les deux chemins, sur deux copies de la base, et compare toutes les tables du classement ligne par ligne, ordre d'insertion compris. Sur la vraie source : premier classement (254 807 sources) puis actualisation (29 569 sources changées), mêmes lignes dans toutes les tables.

**Premier import, vraie source** (émulateur TV, faux serveur, une mesure) :

| Étape du classement | Cœur, normalisation seule (R3, 1er incrément) | Cœur, boucle complète |
|---|---|---|
| Lecture des pages | 91,5 s | 38,8 s |
| Préparation des entrées | 19,8 s | 16,0 s |
| Normalisation | 27,5 s (+ 2,6 s d'aller-retour) | 6,5 s |
| Préchargement des candidats | 26,7 s | 8,2 s |
| Doublons | 20,8 s | 7,0 s |
| Écriture des titres, sources et genres | 88,7 s | 25,4 s |
| Validation des transactions | 48,0 s | 45,1 s |
| **Classement complet** | **271,8 s** | **210,9 s** |
| Tas JavaScript, fin du classement | 232 Mo | 148 Mo |

La lecture des pages et la normalisation ne tournent plus en parallèle des écritures : le cœur n'a qu'un fil par connexion. Restent au-dessus du critère (60 s) : la validation des transactions, la lecture des pages et la préparation des entrées.

### Index des écrans construits à la fin du premier classement (2026-12-08)

**Mesure sur PC** (passe 1 de la vraie source, `NEXUS_FRAMES=1 cargo run --release --example aggregate_pass`, bases gardées par `NEXUS_KEEP_PASSES`) : chaque transaction écrivait 3 438 pages (14 Mo), soit 856 000 pages pour la passe (3,5 Go dans le journal), et la copie du journal dans la base prenait 28,6 s sur 85 s. Chaque ligne écrite touche une douzaine d'arbres d'index à des endroits aléatoires.

Trois de ces index ne servent qu'aux écrans du catalogue (`canonical_kind_recent`, `canonical_kind_adult`, `canonical_category_contents`). Tant que le premier classement n'est pas fini, les écrans lisent les lignes du fournisseur (`ready()`). Ce classement les supprime donc au début et les construit à la fin, en 1,1 s. Sur PC : 2 270 pages par transaction au lieu de 3 438, passe en 67,5 s au lieu de 85 s ; le chemin TypeScript passe de 108 à 79 s.

Des lots de 4 096 sources au lieu de 1 024 réduiraient aussi les pages écrites (−37 %), mais une transaction bloquerait les autres écritures quatre fois plus longtemps : écarté.

| Premier import, vraie source (émulateur, une mesure) | Boucle complète | + index différés |
|---|---|---|
| Validation des transactions | 45,1 s | 40,2 s |
| Écriture des titres, sources et genres | 25,4 s | 20,1 s |
| **Classement complet** | **210,9 s** | **187,8 s** |

**Essai écarté : pages lues dans l'ordre physique des lignes.** Lues par `id`, les lignes des films et leurs données brutes sont dans un ordre physique aléatoire (70 % de retours en arrière). Lues par `rowid`, elles deviennent séquentielles : lecture des pages 37 → 19,6 s sur l'émulateur. Mais les sources et les titres arrivent alors dans le désordre de leurs identifiants, et chaque transaction écrit un tiers de pages de plus : validation 40 → 49,5 s, écritures 20 → 28 s, classement 193,1 s au lieu de 187,8 s. Sur l'appareil, ce sont les pages écrites qui comptent.

Une première mesure s'est arrêtée au téléchargement des films (aucune erreur dans les journaux, le faux serveur avait bien reçu la demande) ; la suivante s'est déroulée normalement. Non expliqué à ce jour.

### Catalogue allégé (V37, 2026-12-09)

**Ce qui était écrit.** Sur PC (passe 1, `NEXUS_FRAMES`, pages du journal rattachées à leur arbre), une transaction écrivait 2 270 à 2 583 pages. Les sources en prenaient 772 : chaque ligne gardait l'entrée du fournisseur (`raw_json`) et sa forme normalisée (`normalized_json`), 1,5 ko par source. Les genres (`canonical_assignments`) en prenaient 501, dans deux arbres : la table rangée par rowid et l'index de sa clé.

**Changement.** Une source garde en colonnes ce que lisent les écrans et la passe suivante : nom, adresse, pays, qualité, genres, et l'empreinte de son entrée de normalisation (`raw_hash`, même calcul en TypeScript et en Rust). `raw_json` et `normalized_json` restent vides. Les genres deviennent une table sans rowid, rangée par sa clé : un arbre au lieu de deux. La migration V37 ajoute les colonnes et recopie les genres (une ligne par titre et genre, 204 000 sur la vraie source). Les règles passent en version 6 : la passe suivante réécrit toutes les sources, plutôt qu'une mise à jour de chaque ligne pendant la migration, qui bloquerait l'écran de démarrage. Séparer une copie (`splitSource`) normalise à nouveau son entrée au lieu de relire le JSON gardé.

**Équivalence.** `npm run verify:core-xtream` sur la vraie source : mêmes lignes dans toutes les tables, au premier classement comme à l'actualisation.

| Vraie source, PC (passe 1, cœur) | Avant | Catalogue allégé |
|---|---|---|
| Pages écrites par transaction | 2 270 | 1 603 |
| Passe complète | 67,5 s | 43,9 s |
| Base après le premier classement | 1 807 Mo | 1 249 Mo |

| Premier import, vraie source (émulateur) | Avant (1 mesure) | Catalogue allégé (médiane de 2) |
|---|---|---|
| Lecture des pages | 37 s | 39,3 s |
| Écriture des titres, sources et genres | 20,1 s | 16,8 s |
| Validation des transactions | 40,2 s | 38,0 s |
| **Classement complet** | **187,8 s** | **183,0 s** (178,5 et 187,7) |

Sur l'émulateur, le gain se limite à 5 s : la validation d'une transaction y coûte surtout sa synchronisation sur disque, pas le nombre de pages. Le gain principal est la place : 558 Mo de moins (−31 %), utile pour le critère de base de 600 Mo ou moins. Une troisième mesure, faite pendant que la machine compilait, a donné 229 s ; elle est écartée.

Le téléchargement des films s'est figé une deuxième fois, sans erreur : le faux serveur a reçu la demande, l'app n'a plus rien reçu ni écrit pendant 20 min. L'import n'a pas de délai d'abandon sur une réponse qui n'avance plus. À traiter avec l'import, hors R3.

### Plusieurs pages par transaction (2026-12-09)

**Ce que fait le disque.** Relevé de `/proc/vmstat` sur l'émulateur (2 Go de RAM, 660 Mo libres) pendant le classement : environ 32 Mo/s écrits, 5,8 Go au compteur du noyau en 182 s, contre 0,6 Go lus. Ce compteur compte sans doute deux fois chaque écriture (couche chiffrée et disque) ; cela concorde avec les 3,0 Go calculés sur PC : 1,9 Go pour le journal et 1,1 Go pour sa recopie dans la base. Le classement est donc limité par le volume écrit. La base ne tient pas en mémoire, comme sur un vrai boîtier.

**Simulation sur PC** (pages de chaque transaction relevées dans le journal, vraie source) :

| Volume écrit par le classement | Total |
|---|---|
| Aujourd'hui : 1 page de 1 024 sources par transaction, journal recopié tous les 32 Mo | 2 976 Mo |
| Journal recopié tous les 256 Mo | 2 512 Mo |
| 2 pages par transaction | 2 391 Mo |
| 4 pages par transaction | 1 930 Mo |

Les index rangés par identifiant aléatoire (sources par titre, titres par nom, genres) sont touchés à nouveau par chaque page. Une transaction plus longue écrit chacune de leurs pages une seule fois.

**Changement.** Avec le cœur, une transaction enchaîne les pages suivantes tant qu'elle a duré moins de 1,5 s (8 pages au plus) et qu'aucune autre écriture n'attend dans la file (`waitingDatabaseWrites`). Les pages suivantes sont lues dans la transaction, après la page écrite avant elles, comme le ferait la transaction suivante. Le résultat ne change pas : `npm run verify:core-xtream` fait écrire 3 pages par transaction au cœur, contre 1 au TypeScript, et trouve les mêmes lignes dans toutes les tables, au premier classement comme à l'actualisation. Sur PC : 282 600 pages écrites au lieu de 399 200 (−29 %).

| Premier import, vraie source (émulateur, médiane de 2) | 1 page par transaction | Regroupé, sans céder | Regroupé, cède aux autres écritures |
|---|---|---|---|
| Validation des transactions | 38,0 s | 28,7 s | 33,5 s |
| **Classement complet** | **183,0 s** | **150,2 s** | **159,9 s** (153,6 et 166,2) |
| Guide, importé en même temps | 89,6 à 93 s | 193,7 s | 124,9 s |
| Fin de l'index de recherche, depuis le début de l'import | 302 s | 278 s | 266 s |

Sans céder la place, chacune des 75 transactions du guide attendait jusqu'à 1,5 s : le guide doublait de durée. En cédant, il prend encore 35 s de plus qu'avant, mais l'import entier se termine 36 s plus tôt. Les mesures regroupées incluent la correction de l'import Xtream figé (fb0f0d5), qui ne touche pas au classement.

**Essai écarté : cache de 32 Mo et journal recopié tous les 128 Mo** pour la connexion du classement (au lieu de 16 et 32 Mo). Sur l'émulateur, médiane de 2 : classement en 189,2 s au lieu de 159,9 s ; lecture des pages 40 s, attente de la file d'écriture 16 s au lieu de 2 s, guide 142 s. Un journal plus long ralentit chaque lecture (elle cherche d'abord la page dans le journal) et la recopie, plus grosse, bloque plus longtemps les autres écritures. La simulation sur PC ne comptait que les octets écrits.

**Bilan de R3 sur l'émulateur.** Classement complet : 283 s au départ, 160 s aujourd'hui, pour un critère de 60 s. Sur PC, le cœur classe la vraie source en 33 s. L'émulateur est limité par son disque (environ 32 Mo/s en écriture, base plus grande que la mémoire libre). Ce qui reste : lecture des pages (37 s, lectures dispersées), validation des transactions (34 s) et préparation des entrées (14 s). Le prochain gain demanderait de ranger les tables du catalogue dans l'ordre où le classement les lit, donc de changer l'import et le schéma ; il sera mesuré d'abord sur un vrai boîtier Android, quand il y en aura un pour les tests.

## R4 — Démarrage du Live (2026-12-09)

**Avant.** Au lancement, le catalogue Live enregistré (34 037 chaînes regroupées, 36 854 flux, vraie source) faisait 49 Mo de JSON en 19 fichiers. `perf:live:catalog-snapshot` : 1,5 s sur l'émulateur TV (lecture 0,95 s, décodage 0,35 à 0,42 s, vérification 0,09 s), pour un critère de 1 s.

**Ce qui pesait** (copie de la vraie source sur PC, 102,6 Mo pour 80 101 flux) : les noms des champs, répétés à chaque chaîne ; les champs que la requête lit seulement pour filtrer et regrouper (identité, genre, adulte, masqué : 15 %) ; les noms de source, de dossier, de pays et de langue, répétés ; la dérivation de chaque chaîne (23 %), qui ne sert qu'à reconstruire le catalogue après une synchronisation.

**Changement** (`src/services/liveCatalogCodec.ts`, format 3) :
- une station ou une chaîne est un tableau dans un ordre fixe ; les noms répétés sont des numéros dans une table de l'en-tête ;
- une chaîne ne garde plus les champs de filtrage ;
- les dérivations sont enregistrées après les stations, dans des fichiers à part : le lancement ne lit que les stations, la reconstruction lit les dérivations ;
- chaque fichier est décodé pendant que le suivant se lit, et la lecture commence pendant la vérification de la révision ;
- la vérification se fait pendant le décodage, champ par champ, au lieu d'un second parcours.

Relu à l'identique sur la copie de la vraie source (test d'aller-retour) ; stations : 26 Mo au lieu de 49 sur l'émulateur.

| Émulateur TV, démarrage à froid | Avant | Après (5 lancements) |
|---|---|---|
| `perf:live:catalog-snapshot` | 1,5 s | **0,67 à 0,73 s** |
| dont attente de lecture | 0,95 s | 0,40 à 0,47 s |
| dont décodage | 0,35 à 0,42 s | 0,27 s |
| Vérification | 0,09 s | incluse dans le décodage |

La première ouverture après la mise à jour reconstruit le catalogue Live une fois (environ 20 s sur l'émulateur), car l'ancien format n'est plus lu.

## R4 — Index de recherche dans le cœur (2026-12-09)

**Avant.** Après le classement, la reconstruction de l'index de recherche prenait 50 s sur l'émulateur TV (`perf:import:searchIndex`, vraie source) : 35,6 s de préparation, dont 14,7 s de lecture des fiches et 12,5 s de découpage en mots en JavaScript. La recherche était prête 266 s après « Continuer », pour un critère de 240 s.

**Changement** (`core/src/search.rs`) : sur Android, le cœur lit chaque lot de 4 000 fiches et en écrit les mots dans la table de préparation, dans la transaction que l'app ouvre (`stageSearchDocuments`). Les mots ne passent plus par JavaScript. Ailleurs (iOS, web, tests), `searchIndex.ts` garde son chemin. Les mots sont les mêmes : `npm run verify:search-index` le vérifie sur une base classée (172 731 fiches de la copie de la vraie source identiques ; 1,9 s en Rust contre 10,3 s en TypeScript sur PC).

| Émulateur TV, premier import (2 mesures) | Avant | Après |
|---|---|---|
| `perf:import:searchIndex` | 50 s | **36 à 37 s** |
| dont préparation | 35,6 s | 18,3 s (lecture 8,4 s, mots 0,8 s, écriture 0,5 s, découpage 3,1 s) |
| Recherche prête après « Continuer » | 266 s | **258 à 260 s** |

Le critère de 240 s n'est pas encore tenu : le classement finit à lui seul vers 223 s, ralenti par le guide qui se lit en même temps en JavaScript (128 s). Le guide passe à son tour dans le cœur.

**Version Cast fixée.** `react-native-google-cast` demandait la dernière version de `play-services-cast-framework`. La 23.0.0 exige mediarouter 1.9.0-beta01 (SDK 37, plugin Android 9.1) : plus aucune compilation ne passait. `plugins/withNexusPlayback.js` fixe la 22.1.0.

## R4 — Guide XMLTV dans le cœur (2026-12-09)

**Avant.** Au premier import, le guide (165 Mo, 147 000 programmes gardés) se lisait en JavaScript pendant le classement : décompression par pako et découpage par expressions régulières sur Hermes sans JIT. `perf:import:guide` : 128,6 s sur l'émulateur TV, tas JavaScript à 168 Mo. Le classement, qui partage le même fil, finissait vers 223 s.

**Changement** (`core/src/guide.rs`, `src/services/guideReader.android.ts`) : sur Android, les octets reçus vont au cœur, qui décompresse le gzip (flate2), garde les programmes des chaînes de la source dans la fenêtre du guide et les écrit dans la transaction de l'app (`storeGuideProgrammes`). JavaScript ne fait plus que transmettre les octets. Ailleurs, `xmltvParser.ts` garde son chemin.

Programmes identiques à ceux de `createXmltvStream` (`npm run verify:guide`) : 69 558 programmes sur le guide du serveur de test (165 Mo), en morceaux de 8 191 et 65 536 octets, en gzip à deux membres, et sur un guide de cas limites (entités, majuscules, apostrophes, dates invalides, octets cassés, programme coupé). La comparaison a révélé un défaut commun aux deux lecteurs : un `<PROGRAMME` en majuscules était perdu quand un morceau le coupait. Il est corrigé des deux côtés.

| Émulateur TV, premier import (2 mesures) | Avant | Après |
|---|---|---|
| `perf:import:guide` | 128,6 s | **36,5 s** |
| Tas JavaScript à la fin du guide | 168 Mo | 116 Mo |
| Fin du classement | 223 s | 184 à 213 s |
| Recherche prête après « Continuer » | 258 à 260 s | **224 et 254 s** (moyenne 239 s) |

Le critère de 240 s est tenu en moyenne, pas à chaque mesure : l'écart entre les deux vient surtout du catalogue (enregistré à 52 s dans un cas, 72 s dans l'autre), que l'émulateur écrit à 32 Mo/s. Il reste à le mesurer sur un vrai boîtier.

## Premier import sur un vrai iPhone (2026-12-09)

Source Xtream réelle, Wi-Fi, lu dans l'onglet Sources (« Fin » comptée depuis « Continuer »). Sur iOS, le cœur
Rust n'est pas branché : guide, classement et index tournent en JavaScript.

| Étape | Durée | Fin |
|---|---:|---:|
| Connexion au compte | 0,2 s | 0,2 s |
| Chaînes téléchargées | 3,6 s | 3,6 s |
| Chaînes enregistrées | 22,7 s | 22,7 s |
| Films téléchargés puis enregistrés | — | 23,7 s |
| Séries enregistrées, catalogue prêt | — | 54,4 s |
| Guide TV | 145,4 s | 201,4 s |
| Classement du catalogue | 258,3 s | 312,5 s |
| Index de recherche | 33,8 s | 346,4 s |

Retour du test : pendant le classement, les chaînes ne se lançaient pas et l'app répondait mal ; elle restait lente
ensuite. Corrigé sans nouvelle mesure : le travail de fond attend le toucher et le démarrage du lecteur
(`foregroundWork.ts`), et le chien de garde du direct ne prend plus un fil occupé pour une image figée.

## Plan « Direct d'abord » : campagne finale (2026-12-09)

Liste réelle retéléchargée le jour même (44 899 chaînes, 133 002 films, 28 787 séries), servie par `scripts/fake-xtream-server.cjs` à l'émulateur `NexusPlayer_TV_Bench` neuf (`pm clear`), APK release avec le cœur Rust. Durées comptées depuis « Continuer ». `measure-first-import.py` répond maintenant aux trois questions « Mon univers » et choisit « Charger maintenant » dès que les chaînes sont classées.

| Étape (depuis « Continuer ») | Mesure 1 | Mesure 2 | Médiane |
|---|---:|---:|---:|
| Chaînes regardables (`live-ready`) | 7,8 s | 9,2 s | **8,5 s** |
| Chaînes classées, recherche du Direct prête (`live-organized`) | 23,2 s | 26,6 s | **24,9 s** |
| Films enregistrés (`movies-ready`) | 83,6 s | 93,2 s | 88,4 s |
| Films et séries enregistrés (`media-ready`) | 99,0 s | 109,2 s | 104,1 s |
| Guide TV | 127,3 s | 118,5 s | 122,9 s |
| Classement complet | 225,6 s | 215,2 s | 220,4 s |
| Recherche complète prête (`searchIndex`) | 251,5 s | 250,1 s | **250,8 s** |

- Les films et séries ne partent qu'après la réponse à « C'est prêt » (vers 40 s, questions comprises). Lors d'un passage à la main, ils étaient enregistrés **45 s après le choix**, et la recherche complète était prête 2 min 31 après.
- Avant le plan, le Direct n'était regardable qu'à 25 s environ et la recherche prête vers 239 s (moyenne de la mesure R4). Le Direct arrive donc trois fois plus tôt, pour une fin d'import inchangée.
- **Recherche :** « sport » (5 lettres) donne 82 résultats en **0,9 s** (`perf:search:results`), catalogue complet classé.
- **Lecteur :** première image en **1,9 s** depuis les Matchs du jour (`perf:live:first-frame`, flux local).
- **Mémoire :** tas JavaScript de 216 à 248 Mo en fin d'import ; app au repos après l'import : 413 Mo (PSS), dont 45 Mo en swap.
- **Non mesuré :** la taille de la base (l'APK release n'est pas débogable, et l'émulateur n'a pas d'accès root ; `npm run bench:gate` la contrôle à l'échelle 0,25) et la fluidité pendant le chargement des films, faute de compteur d'images dans le banc.
