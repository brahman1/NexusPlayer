# Fichiers du lot d'agrégation — 6 novembre 2026

Inventaire du lot, comparé à la sauvegarde de sources précédant l'implémentation.
Le dépôt était déjà modifié avant cette mission : un `git diff` global inclut aussi
d'anciens développements et ne doit pas être confondu avec cet inventaire.

## Nouveau moteur

```text
src/aggregation/models.ts
src/aggregation/rules.ts
src/aggregation/normalize.ts
src/aggregation/classify.ts
src/aggregation/pipeline.ts
src/aggregation/matching.ts
src/aggregation/encoding.ts
src/aggregation/parse.ts
src/aggregation/enrichment.ts
src/aggregation/worker.ts
src/aggregation/worker.native.ts
src/aggregation/referenceFixtures.ts
src/aggregation/matchingReference.ts
src/repositories/AggregationRepository.ts
src/storage/catalogParental.ts
src/storage/metadataAccess.ts
src/hooks/useCatalogPlaybackAccess.ts
```

## Persistance et connecteurs adaptés

```text
src/storage/database.ts
src/storage/migrations.ts
src/repositories/M3uImportRepository.ts
src/repositories/XtreamImportRepository.ts
src/repositories/XtreamSyncRepository.ts
src/repositories/CatalogRepository.ts
src/repositories/DiscoveryRepository.ts
src/repositories/WatchProgressRepository.ts
src/repositories/LiveCatalogRepository.ts
src/repositories/EpgRepository.ts
src/repositories/LiveProgrammeRepository.ts
src/services/m3uImportService.ts
src/services/m3uParser.ts
src/services/xtreamImportService.ts
src/services/xtreamClient.ts
src/services/progressiveText.ts
src/services/channelDirectory.ts
src/services/channelPresentation.ts
src/services/contentTaxonomy.ts
src/utils/ids.ts
```

## Interface et démarrage

```text
src/components/AppBootstrap.tsx
src/components/CatalogTools.tsx
src/components/MediaOrganization.tsx
src/screens/CatalogScreen.tsx
src/screens/MediaDetailScreen.tsx
src/screens/MoviePlayerScreen.tsx
src/screens/EpisodePlayerScreen.tsx
src/screens/PlayerScreen.tsx
src/screens/MyListScreen.tsx
src/screens/SearchScreen.tsx
src/screens/SettingsScreen.tsx
src/screens/LegalScreen.tsx
```

## Tests et documentation

```text
scripts/verify-aggregation.cjs
scripts/verify-catalog.cjs
scripts/verify-live-catalog.cjs
scripts/verify-sync.cjs
src/testSupport/nativeStorageSetup.ts
src/__tests__/aggregation.test.ts
src/__tests__/metadataEnrichment.test.ts
src/__tests__/catalogParental.test.ts
src/__tests__/CatalogTools.test.tsx
src/__tests__/m3uParser.test.ts
src/__tests__/migrations.test.ts
src/__tests__/progressiveText.test.ts
src/__tests__/WatchProgressRepository.test.ts
src/__tests__/PlayerScreen.test.tsx
src/__tests__/VodNavigation.test.tsx
docs/AGGREGATION_ENGINE.md
docs/AGGREGATION_FILES.md
docs/AGGREGATION_METRICS_2026-11-06.json
docs/NEXT_STEPS.md
docs/PRIVACY_POLICY_FR_EN.md
```

Aucun changement de dépendance, de configuration native ou de palette dans ce lot.
Les sorties `.tmp-tests` et la sauvegarde `release` sont des artefacts dérivés,
pas des fichiers applicatifs destinés au dépôt.
