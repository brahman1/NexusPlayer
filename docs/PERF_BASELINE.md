# Référence de performance — import de catalogue

## Commande

```bash
npm run bench:import                                   # volume de référence (scale=1)
node scripts/bench-import.cjs 0.05                     # contrôle rapide (5 %)
node scripts/bench-import.cjs 0.25 --max-calls 8000  # seuil CI (appels déterministes, 6 301 mesurés)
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

## Reste à gagner (J1 suite)

- Mesure réelle sur émulateur Android (réseau + pont natif) : le pont ne devrait plus dominer.
- Normalisation (worker) et JSON : désormais la majorité du temps PC restant.

## Cibles J1

| Indicateur | Départ | Actuel | Cible |
|---|---:|---:|---:|
| Appels SQLite totaux (scale=1) | 2,46 M | **25,6 k** ✅ | < 250 k |
| Total PC (scale=1) | 109 s | 38 s | < 20 s |
| Live navigable (émulateur) | > 338 s | à mesurer | < 15 s |
| Catalogue complet (émulateur) | > 338 s | à mesurer | < 60 s |
