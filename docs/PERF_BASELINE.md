# Référence de performance — import de catalogue

## Commande

```bash
npm run bench:import                                   # volume de référence (scale=1)
node scripts/bench-import.cjs 0.05                     # contrôle rapide (5 %)
node scripts/bench-import.cjs 0.25 --max-calls 300000  # seuil CI (appels déterministes)
```

Catalogue Xtream synthétique et déterministe (titres de 3 mots parmi 60, quelques doublons
réalistes), base SQLite en mémoire (`node:sqlite`), code réel de
`XtreamImportRepository.storeXtreamCatalog` puis `AggregationRepository.ensure`.
Aucun réseau, aucune donnée privée. Volume scale=1 : 44 167 chaînes, 131 030 films,
28 335 séries, 1 800 catégories.

Sur mobile, chaque appel traverse le pont JS↔SQLite natif : le **nombre d'appels** est
l'indicateur principal ; la durée PC ne sert qu'à comparer deux versions entre elles.

## Résultats PC (Node 22.14, scale=1)

| | Départ J0 (`e3ae059`) | J1 étape 1 | Écart |
|---|---:|---:|---:|
| Appels import | 408 866 | 938 | −99,8 % |
| Appels agrégation | 2 047 232 | 1 034 345 | −49 % |
| **Appels totaux** | **2 456 098** | **1 035 283** | **−58 %** |
| Durée import | 12,3 s | 8,0 s | −35 % |
| Durée agrégation | 97,2 s | 65,4 s | −33 % |
| **Durée totale** | **109 s** | **73 s** | **−33 %** |
| Tas JS en fin de mesure | 98 Mo | 118 Mo | |
| Propositions de fusion | 765 | 765 | identique |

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

## Reste à gagner (J1 suite)

- Agrégation : ~4 écritures + 1 lecture par contenu restent (identité, source, genres).
  Prochaine étape : écritures différées par lot avec superposition mémoire pour le dédoublonnage.
- Live navigable avant films/séries (transactions séparées, progression par étape).
- Appels `player_api` en parallèle, priorité des écritures de l'interface pendant l'import.

## Cibles J1

| Indicateur | Départ | Actuel | Cible |
|---|---:|---:|---:|
| Appels SQLite totaux (scale=1) | 2,46 M | 1,04 M | < 250 k |
| Total PC (scale=1) | 109 s | 73 s | < 20 s |
| Live navigable (émulateur) | > 338 s | à mesurer | < 15 s |
| Catalogue complet (émulateur) | > 338 s | à mesurer | < 60 s |
