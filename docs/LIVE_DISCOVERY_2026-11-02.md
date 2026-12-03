# Catalogue Live — 2 novembre 2026

## Comportement livré dans les sources

- Deux entrées principales dans le Live : Regarder / Watch et Explorer / Explore.
  Les favoris restent accessibles directement. Les univers, bouquets, programmes
  EPG disponibles et recommandations locales existantes sont conservés.
- Filtres contextuels : chaque liste tient compte des autres critères et de la
  recherche. Langue et qualité doivent correspondre au même flux. Chaque filtre
  appliqué peut être retiré séparément depuis les résultats.
- Référentiel embarqué versionné, volontairement limité : alias exacts pour un
  premier ensemble de chaînes, bouquets et thèmes par chaîne. LCI est classée
  Information et Gulli Jeunesse indépendamment du thème général de leur bouquet.
  Aucun enrichissement distant, appariement approximatif ou catalogue mondial
  complet n’est prétendu. Étendre les entrées avec des exemples documentés.
- Identités prudentes : pays, langue d’édition et identifiant EPG conservés dans
  le regroupement. Les noms inconnus restent séparés par source/dossier. Les
  suffixes techniques BACKUP/HEVC/H264/H265 sont traités comme des variantes,
  les numéros, éditions régionales et +1 ne sont pas supprimés.
- La langue n’est plus déduite automatiquement du pays. Les anciennes langues
  inférées lors d’un import Xtream ne sont plus utilisées comme données explicites
  dans ce catalogue. Les indices du nom/dossier restent des indices, pas une
  vérification de piste audio. Les anciens imports M3U ne permettent pas toujours
  de retrouver l’origine exacte des métadonnées enregistrées avant ce lot.
- Provenance compacte par champ et niveau qualitatif de confiance : correction
  personnelle, référentiel, nom, dossier, import ou inconnu. Aucun pourcentage
  prétendument calibré. Les qualités demeurent annoncées par le fournisseur.
- Personnalisation depuis une fiche : nom, univers, langue, pays, séparation des
  flux fusionnés par erreur et retour au classement automatique. Stockage local
  MMKV, clés comprenant source et identifiant stable du flux ; aucune réécriture
  du nom fournisseur. Le nom personnel et le nom original restent recherchables.
  Les choix persistent lors d’une actualisation tant que l’identifiant source/flux
  reste stable. Supprimer/réimporter une source avec une nouvelle identité ne
  garantit pas une reprise des corrections. Pas de synchronisation cloud.
  Le nom personnel reste affiché dans le lecteur, même si le catalogue n’est pas
  encore en mémoire ; les noms/identifiants d’origine utilisés pour lire le flux
  ou retrouver l’EPG ne sont pas réécrits.
- Historique local de lecture pour le choix de qualité : premier affichage et
  échecs observés, 300 flux au maximum, sans URL ni identifiant d’abonnement.
  Succès pris en compte 24 h, échecs 5 minutes. Une version récente fonctionnelle
  passe avant la résolution annoncée, au sein de la même fiche/édition.
  Aucun balayage réseau du catalogue ni garantie de débit/résolution réels.
  Le moteur garde ses reprises de transport existantes ; pas de bascule automatique
  vers une autre édition éditoriale ou une autre langue.
- Cache dérivé Live version 5, version du référentiel et révision des corrections
  intégrées à sa clé. Les URLs de lecture restent hors des snapshots. Pagination
  SQLite complète et conservation de l’activité utilisateur existantes.

## Validation et limites

Validation finale : **61 suites / 258 tests réussis**, TypeScript et ESLint sans
erreur. Une seule exécution Jest complète après les tests ciblés du lot.
Une correction finale de cohérence du nom dans le lecteur a ensuite été vérifiée
par 12 tests ciblés (lecteur et dispositions), TypeScript et ESLint.
Compilations Hermes finales iOS et Android TV réussies :
`dist-live-nov02-final-ios` et `dist-live-nov02-final-android-tv`.
Ces exports JavaScript ne sont pas des installateurs signés. Diff Git sans erreur
d’espacement ni marqueur de conflit ; avertissements habituels LF/CRLF seulement.
Fixtures SQLite : 2 505 films + 2 505 séries ; Live 45 001 flux / 22 501 fiches,
44 pages de métadonnées, recherche intégrale, favoris et corrections personnelles.
Mesure PC de cette exécution : premier index 2 203 ms, restauration persistante
193 ms. Ces chiffres ne sont pas des engagements de latence sur téléphone/TV.

Tests ciblés : collisions de noms/EPG, éditions FR/AR, conservation des identifiants,
recherche d’alias et noms personnels, corrections après actualisation, remise à
zéro explicite, données locales endommagées, filtres contextuels et éditeur FR/EN,
vieillissement et bornage de l’historique des lectures.

Le script SQLite exerce 45 001 flux, pagination complète, snapshots persistants,
invalidation, favoris et corrections personnelles après actualisation/restauration.
Les mesures sur PC ne constituent pas une mesure de fluidité sur iPhone ou TV.

Ce lot modifie les sources. Les AAB/IPA du 1er novembre et le build TestFlight 6
déjà soumis ne contiennent pas ces changements. Un nouveau build et des essais
tactiles/D-pad sur appareils physiques restent nécessaires pour les distribuer.
Pas de push, publication web ou soumission store automatique dans ce lot.
