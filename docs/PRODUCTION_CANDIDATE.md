# Candidate technique NexusPlayer — 23 octobre 2026

## Statut réel

Candidate locale gratuite renforcée et vérifiée automatiquement, sur la branche
`feature/accounts-subscriptions`. Ce document n'est pas une certification de
production, de compatibilité native de tous les codecs ni d'acceptation des stores.
Les travaux existants ont été conservés. Aucun commit, push, build cloud signé ou
envoi à un store n'a été effectué dans ce lot.

L'éditeur a demandé de remettre les informations légales à la fin. Elles ne sont
donc pas inventées ici. Les comptes, achats et services cloud non configurés restent
masqués dans les profils de production locale ; leur infrastructure n'est pas
considérée comme livrée.

## Correctifs et protections

### Lot complémentaire : finalisation technique, sans génération d'installateurs

- Live : lecture SQL par pagination sur clé, 1 024 métadonnées au maximum par
  transfert natif/JS. Tous les flux restent indexés, y compris les catégories
  absentes ; aucune limite de 1 024 chaînes dans le catalogue final.
- Réutilisation des normalisations de pays/langue/qualité au lieu de recalculer
  plusieurs fois les mêmes chaînes. Validation des objets imbriqués des snapshots,
  des IDs uniques et du nombre total de variantes avant restauration.
- VLC : l'échec de nettoyage d'une progression ne bloque plus l'épisode suivant.
  Durée et position sont capturées ensemble avant l'écriture différée. Les erreurs
  des commandes pause/lire/stop sont prises en charge ; les reprises différées
  après changement de piste sont annulées au démontage.
- IHM VOD : commandes en icônes accessibles sur une seule barre défilante en
  petit plein écran paysage ; noms FR/EN conservés pour les lecteurs d'écran.
  L'auto-masquage attend la fin du glissement et de la sélection des pistes.
  Le lecteur natif mesure sa place réelle pour garder titre et épisode suivant
  visibles, même sous l'en-tête TV. Les styles de cartes ne masquent plus le
  contour de focus D-pad ; action de préférence Live rendue plus discrète.
- Compte : erreurs SecureStore incluses dans la récupération, action Réessayer,
  requêtes annulées à la perte de focus et résultats périmés ignorés.
  API exclusivement HTTPS sans identifiant dans l'adresse, délai de 15 s incluant
  le corps, validation des droits/appareils et réponses bornées à 512 Kio.
  Erreurs filtrées ; aucun prix fictif, cloud ou publicité présenté comme actif.
  Ce durcissement du client n'implémente PAS Auth, RevenueCat ni un serveur déployé.
- Liens natifs externes : `+native-intent.tsx` rejette les encodages percent/UTF-8
  invalides, contrôles et liens de plus de 4 096 caractères avant leur analyse
  par Router. L'encodage valide n'est pas modifié. C'est une mitigation d'entrée,
  pas une mise à jour du paquet transitoire `decode-uri-component`.
- Mesure du lecteur : conserver la trace jusqu'à la fois un signal prêt et une
  progression, même lorsque le temps avance avant la première image native.

Validation complémentaire du 23 octobre : **57 suites / 241 tests réussis**,
TypeScript et ESLint réussis, fixtures SQLite VOD/synchronisation/Live et
configurations Release/natives mobile-TV réussies. Après le dernier ajustement
de hauteur du lecteur : ses 7 tests ciblés repassés. Pas de nouveaux IPA/AAB/APK.

Sur ce PC, fixture Live de 45 001 flux / 22 501 stations : premier index en
1 458 ms, 44 pages de métadonnées ; restauration persistante en 101 ms. Le
scénario complet comprend désormais QUATRE reconstructions (dont JSON valide
mais objets internes endommagés) et prend 6 577 ms. Ne pas le comparer au total
précédent à trois reconstructions, ni présenter ces valeurs comme un résultat
sur iPhone ou Android TV physique.

Contrôle visuel actuel : émulateur Android TV API 36, ancien client natif déjà
installé + JavaScript Metro à jour. Démarrage, accueil, Live et ajout de source
observés ; catalogue légal de démonstration installé. Image Sintel puis Big Buck
Bunny affichée, barre native Sintel déplacée, titre et bouton épisode suivant
visibles sans débordement. Passage manuel S1 E1 → S1 E2 observé, avec image de
Elephants Dream. Pour l'épisode démo : media/url prêts en 151 ms,
première progression en 270 ms et signal de première image native en 2 342 ms.
Ce n'est ni une certification sonore, ni un essai complet PiP/pistes/TV physiques.
Le retour à l'écran Live et son action de préférence discrète ont aussi été
observés après ces lectures. L'index restauré existant a été réutilisé : pas de
nouvelle mesure d'indexation initiale native revendiquée dans ce lot.
L'ancienne erreur Metro de résolution provenait du processus resté ouvert lors
de la mise à jour des dépendances ; redémarrage avec cache réinitialisé effectué.

- Expo SDK 57 mis à jour vers les correctifs compatibles : Expo 57.0.31,
  Router 57.0.29, SQLite 57.0.4 et dépendances recommandées. Le plugin SQLite est
  explicitement déclaré. La configuration dynamique préserve le contexte Expo
  et n'altère pas la configuration statique quand on change de variante.
- Migration SQLite V14 : horloges séparées Live/VOD. Une vérification de source
  sans changement, un favori ou une mise à jour de films ne reconstruit plus
  l'index Live. Les métadonnées réellement changées invalident les bons caches.
- L'indexation initiale Live cède régulièrement la main selon un budget de temps
  plutôt qu'après des blocs de 750 flux. Pas de deuxième copie complète des lignes
  SQL avant le regroupement. Ce n'est pas une promesse d'import instantané.
- Le lecteur natif n'est déclaré prêt qu'après son premier affichage vidéo,
  pas seulement après `readyToPlay`. Une vidéo sans image peut ainsi déclencher
  le moteur de secours au lieu de désarmer le contrôle de démarrage.
- Échec VOD borné : les événements d'erreur dupliqués ne font pas boucler les
  moteurs. Si tous échouent, le lecteur s'arrête et propose Réessayer, à la dernière
  position confirmée, et Épisode suivant lorsqu'il existe.
- Écritures natives de progression ordonnées ; terminer un épisode attend les
  sauvegardes précédentes avant l'effacement. Un échec local ne bloque pas le
  passage automatique au suivant. Les promesses de fin sont prises en charge.
- Une requête tardive d'un ancien film/épisode ne peut plus remplacer le média
  ouvert ensuite. Un ancien compte à rebours ne peut plus détourner la navigation.
  Les erreurs de chargement possèdent une action Réessayer.
- Requêtes Xtream bornées, y compris le téléchargement du corps. Validation du
  compte, des identifiants de contenu, des listes et des épisodes ; métadonnées
  facultatives incohérentes normalisées. Les réponses malformées sont refusées
  avant la synchronisation. Les IDs d'épisodes dupliqués sont traités.
- EPG : taille du téléchargement et de la décompression gzip bornées ; détection
  du gzip par ses octets, même si le transport a déjà décompressé une URL `.gz`.
- Erreurs affichées/persistées filtrées lorsqu'elles contiennent des URL ou clés
  sensibles, y compris en JSON. Cela ne certifie pas la suppression des journaux
  internes produits par les bibliothèques natives ou le système d'exploitation.
- JSON SecureStore endommagé géré sans crash ; sessions expirées refusées ;
  synchronisation abandonnée après arrêt du processus libérée au prochain démarrage.
- Suppression transactionnelle d'une source : ses reprises et les instantanés
  dérivés sont nettoyés, sans supprimer les progressions des autres sources.
- Frontière d'erreur de navigation bilingue, sans affichage d'un payload natif
  potentiellement sensible et sans suppression des données de l'utilisateur.

## Paquet et configurations natives

- Import direct d'Ionicons : les 18 autres polices ne sont plus embarquées par
  le code de l'app. Ressources déclarées par les exports : iOS 4 099 976 → 412 860
  octets ; Android 5 066 134 → 1 379 018 octets. Avec le bytecode, environ 4 Mo
  économisés par plateforme. Ce n'est pas la taille finale d'un IPA/AAB.
- `.easignore` exclut secrets locaux, bases utilisateur, sorties de tests,
  dépendances et projets natifs générés. EAS doit régénérer la variante demandée.
- Profils `production` et `production-tv` explicites : distribution store,
  sans client de développement, AAB Android, configuration Release Apple,
  incrémentation distante et édition locale. Identifiants enregistrés inchangés.
- Plugin local `plugins/withNexusPlayback.js` : ciblage Leanback obligatoire pour
  la variante TV, lanceur TV retiré de la variante mobile, sources HTTP autorisées
  hors debug et sauvegarde automatique Android désactivée pour les données locales.
  Les certificats HTTPS restent vérifiés. Le HTTP ne chiffre pas les identifiants
  ni les médias : utiliser HTTPS dès que le fournisseur le permet.
- Les paramètres PiP et audio d'arrière-plan sont présents dans les mods générés.
  Cela ne remplace pas leur essai sur un appareil compatible.

## Validation exécutée

| Contrôle | Résultat |
| --- | --- |
| Suite Jest complète actuelle | 57 suites, 241 tests réussis |
| Régression après import direct des icônes | 8 suites, 26 tests réussis |
| Régression filtrage des erreurs | 2 suites, 4 tests réussis |
| TypeScript / ESLint | Réussis, aucune alerte ESLint au dernier passage |
| Expo install --check | Dépendances compatibles à jour, exception RN TV prévue |
| Expo Doctor | 21/21 |
| npm ci --dry-run --ignore-scripts | Verrou compatible ; pas une installation propre sur macOS/Linux |
| SQLite catalogue VOD réel | 2 505 films + 2 505 séries, pagination complète, recherche, favoris |
| SQLite Live réel | 45 001 flux / 22 501 stations, variantes, recherche, favoris, cache et récupération |
| SQLite synchronisation réelle | Upgrade V13→V14, doublons, conservation, rollback, suppression isolée |
| Configuration Release | Profils, identifiants, exclusions, icônes et absence de mutation entre variantes |
| Introspection native mobile/TV | Transport, sauvegarde, lanceurs, PiP, audio d'arrière-plan conformes aux assertions |
| Bundles Hermes | iOS mobile, Android mobile, tvOS et Android TV générés |
| git diff --check | Réussi |

Les tests de composants utilisent des moteurs simulés. Aucun résultat actuel
sur une lecture physique iPhone/iPad/Android/TV n'est déduit de ces tests.
Le contrôle visuel précédent avait été interrompu. Un nouveau contrôle partiel
sur émulateur est décrit dans le lot complémentaire ; la matrice réelle reste ouverte.

Le scénario Live complet sur le PC a duré environ 4 994 ms, avec restauration
persistante en 87 ms. Il inclut plusieurs reconstructions : ce n'est ni une
mesure d'import initial seul ni une mesure iPhone. La première indexation native
de 45 027 flux mesurée avant ce lot prenait environ 28,7 s en émulation/dev ;
il faut remesurer le code actuel avant de revendiquer un gain natif.

Exports locaux, non installables seuls :

- `dist-production-ios`
- `dist-production-android`
- `dist-production-tv-ios`
- `dist-production-tv-android`

Les premières tentatives Hermes sous sandbox ont échoué sur l'écriture du fichier
temporaire `.hbc`. Les quatre exports ont ensuite réussi avec l'accès requis,
sans désactiver Hermes. Un avertissement de cache Metro a été récupéré par
reconstruction automatique. La CI proposée dans `.github/workflows/validate.yml`
est ajoutée localement, mais aucun run GitHub distant n'est revendiqué.

## Sécurité des dépendances : réserve de publication

Dernier audit npm de production réinterrogé le 23 octobre : **84 entrées signalées,
dont 82 hautes et 2 modérées**, aucune critique (précédent relevé : 47 entrées).
Les trois avis racines restent les mêmes ; leur propagation dans le graphe npm
actualisé a changé. Aucun correctif ou changement de dépendance dans ce lot ne
doit être déduit de cette variation. Ces entrées ne représentent pas 84 défauts
indépendants de l'app.
Le graphe npm dit « production » comprend aussi des outils Expo/Metro/Jest.

| Origine | Contexte et action nécessaire |
| --- | --- |
| `node-forge` 1.4.0 | Signature/outillage Expo ; dernier numéro publié vérifié encore affecté. Attendre ou évaluer un correctif amont, pas rétrograder Expo vers SDK 44 comme le suggère l'audit automatique. |
| `braces` 3.0.3 | Outillage Jest/Metro ; avis de déni de service sur motifs imbriqués. Pas de traitement de motifs fournisseur par le code de l'app. Analyse amont à poursuivre. |
| `decode-uri-component` 0.2.2 | Via query-string / Router ; évaluer notamment les liens malformés. Le correctif 0.5 est ESM : ne pas l'imposer aveuglément dans le consommateur CommonJS existant. |

Avis primaires revérifiés :
[braces](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm),
[node-forge](https://github.com/advisories/GHSA-86w9-cpqp-85rv),
[decode-uri-component](https://github.com/advisories/GHSA-vcc3-ghjq-m6fr).
Les deux premiers n'annoncent toujours pas de version corrigée. La protection
d'entrée native limite l'exposition au troisième, sans le retirer de l'audit.

Les correctifs compatibles de `shell-quote` et `source-map-js`, ainsi que ceux du
SDK 57, ont été appliqués. Aucun `npm audit fix --force`, aucune exclusion d'avis
et aucune fausse déclaration de sécurité sans réserve. Il reste une décision
de correction ou de risque documentée avant la publication.

## Ordre de reprise, sans nouvel audit général

1. Le propriétaire génèrera les installateurs. Pour les contrôles physiques,
   utiliser de **nouveaux builds natifs de test**, mobile et TV, avec les
   dépendances et plugins actuels. Un rechargement Metro ne modifie pas un ancien
   binaire. Utiliser EAS et les signatures existantes ; ne pas distribuer un
   Gradle local signé avec la clé debug comme une production.
2. Tester le catalogue légal de démonstration, puis des sources autorisées :
   Live HLS/TS, MP4/MKV, seek/reprise longue, arrêt, épisode suivant manuel/auto,
   pistes, sous-titres, plein écran, orientation, PiP et retour d'arrière-plan.
   Couvrir téléphone/tablette Android, iPhone/iPad, Android TV et Apple TV.
3. Mesurer séparément : import/index initial, restauration à froid, retour
   d'onglet, recherche, premier affichage, zapping et seek. Au moins 10 minutes
   de navigation D-pad et une session de lecture prolongée par moteur.
   Les erreurs HTTP 460/500 et un serveur sans accès partiel ne peuvent pas être
   rendus instantanés ou lisibles par une correction SQLite.
4. Lever la réserve de dépendances ci-dessus. Vérifier le manifeste **final**,
   signature, versionCode/buildNumber, ABI et alignement natif 16 Ko du véritable
   AAB/IPA ; un export JavaScript ne démontre pas ces points.
5. Configurer séparément Auth/API/achats si la livraison demandée inclut les
   comptes et abonnements. Ne jamais afficher ces fonctionnalités comme actives
   sans leur service et sans validation des droits côté serveur.
6. Terminer ensuite le légal et les éléments des stores, comme demandé, puis
   distribution de test / rapports stores avant autorisation de publication.

Commandes de contrôle ajoutées : `npm run verify:catalogs`, `npm run verify:sync`,
`npm run verify:release`, `npm run verify:native`. Elles utilisent des fixtures
isolées et n'effacent aucune donnée utilisateur.
