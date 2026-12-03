# Catalogue TV — 15 octobre 2026

## Parcours livré

- L'onglet Direct et les listes par source utilisent le même catalogue.
- Découvrir : dernière chaîne, thèmes (dont Sport), groupes de chaînes, pays,
  favoris/récents et rails thématiques avec accès à la collection complète.
- Toutes les chaînes : grille virtualisée, recherche sur tout le catalogue et
  filtres combinables thème/groupe/pays/langue/qualité/source/dossier fournisseur.
- Une fiche par chaîne rassemble ses variantes ; choix de langue, qualité,
  source et lecture explicite d'un flux. La préférence linguistique prime sur
  la qualité dans la suggestion. Les favoris sont persistés en SQLite.
- Programme en cours et suivant uniquement quand l'EPG de la source le fournit.
- Textes d'interface français/anglais, palette Obsidian violet-émeraude.

## Garanties de données

Les noms d'affichage ne remplacent jamais les noms fournisseur, les identifiants
ou les URL de lecture. `### FR | beIN.SPORTS_1 FHD ###` devient `beIN Sports 1`.
Les lettres décoratives, drapeaux et séparateurs parasites sont nettoyés. Les
numéros, éditions et décalages horaires restent distincts (`TF1` ≠ `TF1+1`).

Le regroupement utilise le nom nettoyé et le pays identifié ; sans pays, il
reste limité à une même source. Deux chaînes sans nom ne sont pas fusionnées.
Toutes les variantes sont conservées. Un filtre langue/qualité doit correspondre
au même flux, jamais à une combinaison imaginaire de deux variantes.

Le LEFT JOIN garde les chaînes sans catégorie ou dont le dossier a disparu.
Il n'y a pas de LIMIT dans la projection du catalogue. Le panneau Catalogue
compare le nombre réel de flux en base au total annoncé au dernier import.
Il ne peut pas confirmer ce qu'un fournisseur distant n'a pas envoyé.

Les alias algériens et plusieurs chaînes connues sont reconnus. Le marqueur
ambigu `AR` d'un dossier désigne l'arabe, pas automatiquement l'Argentine.
Les pays/langues inconnus ne sont ni masqués ni déduits artificiellement ; ils
restent accessibles dans Toutes les chaînes et les dossiers fournisseur.

## Architecture et performances

- `channelPresentation.ts` : nettoyage partagé avec lecture, accueil, recherche
  globale et guide, sans obligation de réimporter les données existantes.
- `liveCatalog.ts` : index pur, regroupement, facettes, recherche et sélection.
- `LiveCatalogRepository.ts` : projection locale sans URL de lecture, cache
  partagé entre écrans et promesse commune aux chargements concurrents.
- Le cache dépend de la révision des sources et de l'invalidation du catalogue.
  Les retours d'onglet lisent seulement la révision et l'activité ; les noms ne
  sont pas reclassés. L'identité de l'index est conservée si rien n'a changé.
- Construction par lots de 750 pour laisser l'interface répondre ; analyse des
  catégories mutualisée et calcul des scores de préférence une seule fois.
- Les listes de fiches/modales mesurent explicitement leur hauteur, notamment
  pour le wrapper de focus de FlatList sur Android TV.

## Validation de cette livraison

- TypeScript et ESLint validés (dernier avertissement du mock de test corrigé).
- Suite complète : 39 suites, 147 tests réussis.
- Intégration SQLite réelle : 2 401 flux → 1 201 chaînes ; conservation des flux,
  Algérie sans catégorie, recherche complète, cache et activité vérifiés.
- Exports Expo iOS mobile et Android TV réussis : `dist-ios-live`, `dist-tv-live`.
  Ce sont des exports JS/assets, pas de nouveaux IPA/APK signés.
- Contrôle sur émulateur Android TV API 36 avec 45 027 flux : vitrine, grille,
  recherche d'un groupe et ouverture de la fiche de variantes. Le contrôle a
  révélé puis fait corriger le manque de hauteur de la liste dans les modales.

## Limites et prochaine vérification

- Le classement est heuristique : une source mal renseignée peut nécessiter
  d'autres alias. Ne pas présenter les qualités déclarées comme des mesures du flux.
- Le cache est actuellement en mémoire. Le premier index complet après fermeture
  du processus reste coûteux : environ 24 s observées pour 45 027 flux sur
  l'émulateur en développement. Ne pas promettre un démarrage à froid instantané.
  Prochaine optimisation : persister un index dérivé versionné et invalider
  uniquement les sources modifiées, puis mesurer en build release sur TV réelle.
- Vérifier sur iPhone/iPad et téléphones/tablettes Android physiques, portrait,
  paysage, grandes polices, clavier et télécommande ; Apple TV physique aussi.
- Recompiler/distribuer une nouvelle version avant un essai via IPA/APK. Les
  anciens liens d'installation ne se mettent pas à jour avec ces changements.
- Aucun push Git ni build EAS cloud n'a été déclenché par cette livraison.
