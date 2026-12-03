# Référence de performance — import de catalogue

Mesure de départ du jalon J0 (3 décembre 2026), avant toute optimisation.

## Commande

```bash
npm run bench:import            # volume de référence (scale=1)
node scripts/bench-import.cjs 0.05                 # contrôle rapide (5 %)
node scripts/bench-import.cjs 1 --json out.json --max-ms 120000
```

Catalogue Xtream synthétique et déterministe, base SQLite en mémoire (`node:sqlite`),
code réel de `XtreamImportRepository.storeXtreamCatalog` puis `AggregationRepository.ensure`.
Aucun réseau, aucune donnée privée.

## Résultats PC (Node 22.14, scale=1)

Volume : 44 167 chaînes, 131 030 films, 28 335 séries, 1 800 catégories.

| Étape | Durée | Appels SQLite (JS→natif sur mobile) |
|---|---:|---:|
| Import (`storeXtreamCatalog`) | 8,6 s | 408 865 `executeAsync` |
| Indexation d'agrégation (`ensure`) | 98,6 s | 1 224 405 écritures + 1 425 565 lectures |
| **Total** | **107 s** | **≈ 3,06 M** |

Détail de l'agrégation : indexation 77,2 s, déduplication 15,2 s, identification 9,4 s,
aller-retour worker 3,5 s, ingestion 2,2 s, normalisation 2,2 s, parsing 1,7 s, classification 1,3 s.
Tas JS : 107 Mo. Erreurs de clés étrangères : 0.

Référence appareil connue (`docs/NEXT_STEPS.md`) : import seul ≈ 338 s sur émulateur Android
en debug ; première indexation native de 45k chaînes live ≈ 28,7 s.

## Lecture

- Sur mobile, chaque appel traverse le pont JS↔SQLite : le nombre d'appels est l'indicateur
  principal, plus que la durée PC.
- **L'indexation d'agrégation représente 92 % du temps et 87 % des appels.** Elle passe avant
  l'import pur dans les priorités du J1 (requêtes ensemblistes, lots plus grands, index différés).
- Import pur : ~2 appels par contenu (payload + ligne) → cible J1 : insertions multi-lignes.

## Cibles J1

| Indicateur | Référence | Cible |
|---|---:|---:|
| Appels SQLite totaux (scale=1) | ≈ 3,06 M | < 50 k |
| Total PC (scale=1) | 107 s | < 20 s |
| Live navigable (émulateur) | > 338 s | < 15 s |
| Catalogue complet (émulateur) | > 338 s | < 60 s |
