# Expérience personnelle NexusPlayer — 16 octobre 2026

## Principes du produit

La demande explicite et les préférences priment sur une région de connexion.
Pas de GPS, de profilage démographique, ni d'inférence de nationalité/religion.
Interface FR/EN, langues des contenus indépendantes. Tous les contenus importés
restent accessibles dans les catalogues complets, y compris les métadonnées inconnues.

La recherche produit s'appuie sur l'Arcom 2024 (périmètre France / IPTV illicite,
non extrapolable au marché mondial), le fonctionnement public des recommandations
Netflix, les principes de découverte myCANAL, Ofcom Media Nations 2026 et la CNIL.
Ces références orientent le produit : elles ne décrivent pas les utilisateurs de
NexusPlayer et ne remplacent pas des entretiens et tests réels.

## Implémenté localement

- Navigation mobile : Accueil, Direct, Explorer, Favoris, Recherche. Films/Séries,
  guide et sources accessibles depuis Explorer ; Mon espace depuis l'accueil et
  Explorer. La navigation TV garde ses destinations D-pad dédiées.
- Mon univers : intérêts, langues Live, audio VOD et sous-titres séparés, régions
  multiples, qualité/économie de données, apprentissage local et effacement.
  Accessible avant même un import ou si les facettes de la source sont absentes.
- Classement Live explicable : favori 100, langue explicite 35, intérêt 25,
  habitude qualifiée jusqu'à 18 avec décroissance sur 14 jours, région choisie 5.
  Aucun bonus pour la région IP ou la langue de l'interface. Vue complète et
  recherches non amputées par la personnalisation. Moins de suggestions conserve
  l'accès à la chaîne, ses favoris et sa progression.
- Habitudes Live : uniquement une lecture qui progresse, au moins 30 secondes ;
  pas les clics accidentels, pauses ni grands sauts temporels. Historique borné à
  300 identités locales et feedback à 100. Aucune transmission analytique ajoutée.
- Accueil : sélection TV groupée, programmes EPG réellement à l'antenne,
  recommandations Films/Séries par intérêts et régions déclarées, reprise et
  ajouts récents conservés. Les recommandations VOD sont des règles locales, pas
  un modèle collaboratif ou un classement mondial de popularité.
- Programmes : requête groupée sur les 200 chaînes prioritaires, maximum deux
  variantes par chaîne, sans N+1. Les horaires utilisent le fuseau du téléphone.
  Pas d'événement sportif, de replay, de piste ou de disponibilité inventés.
- Identités : les éditions arabe/française beIN ne sont plus fusionnées en
  variantes techniques interchangeables. Toutes les qualités/identifiants sont
  conservés ; les favoris existants continuent d'utiliser leurs identifiants.
- Lecteur Live : identité compacte et unique ; vues Programme/Chaînes en portrait,
  informations latérales en large. Absence EPG réduite à une mention. La vidéo
  reste montée pendant les changements de panneau et de plein écran.
- Pistes intégrées Live : sélection réelle audio/sous-titres native/VLC séparée
  des versions de chaîne ; absence de piste explicitée. Préférences VOD appliquées
  aux pistes réellement détectées, sans écraser un choix manuel VLC ultérieur.
- Qualité Live : langues prioritaires, variante disponible basse résolution en
  mode économie, FHD privilégié sur téléphone non limité, meilleure résolution
  déclarée en mode qualité/TV. Le réseau cellulaire/coûteux active l'économie en
  automatique. Aucune version basse résolution n'est fabriquée : pas de transcodage.
- SQLite V13 : index Live dérivé persistant, snapshots d'aperçus Films/Séries,
  révisions déclenchées par les changements de métadonnées ; favoris/historique
  superposés sans reconstruire l'index. Cache endommagé reconstruit depuis la base.
  Les snapshots ne contiennent aucune URL de lecture ni identifiant Xtream.
- Recherche : annulation logique des anciennes réponses, erreurs récupérables,
  action Guide sur les résultats Programme. Les recherches Live combinent les
  facettes contre une même variante, sans fausse combinaison langue/qualité.

## Fichiers de reprise

- `src/services/personalization.ts` : règles pures, explications et décroissance.
- `src/storage/experience.ts` : préférences et signaux MMKV locaux.
- `src/repositories/LiveCatalogRepository.ts` : index persistant versionné.
- `src/repositories/LiveProgrammeRepository.ts` : programmes EPG prioritaires.
- `src/repositories/CatalogRepository.ts` : aperçus persistants Films/Séries.
- `src/screens/ContentPreferencesScreen.tsx`, `HomeScreen.tsx`,
  `LiveCatalogScreen.tsx`, `ExploreScreen.tsx` : parcours.
- `src/components/LiveWatchLayout.tsx`, `PlaybackTrackOptions.tsx`,
  `LivePlaybackSurface.tsx` : composition et capacités réelles du Live.

## Vérifications et mesures

- Validation finale automatique : 49 suites / 177 tests, TypeScript, ESLint et
  `git diff --check` réussis. Suite complète exécutée une fois en fin de lot.
- Exports Hermes iOS mobile, Android mobile et Android TV réussis dans
  `.tmp-tests/exports/personal-ios`, `personal-android` et `personal-tv`.
  Ils ne sont pas des IPA/APK/AAB signés ni une validation native tvOS.

`node scripts/verify-live-catalog.cjs 22500` : vraie base SQLite en mémoire,
45 001 flux, 22 501 chaînes, restauration sans regroupement, métadonnée modifiée,
cache corrompu et favoris. Mesure locale sur PC : restauration ~95 ms, pas une
promesse ni une mesure iPhone. `node scripts/verify-catalog.cjs` : 2 505 films et
2 505 séries, pagination/recherche/favoris sur tout le catalogue.

Journal de développement Android TV : la première indexation de 45 027 flux
reste coûteuse (~28,7 s observées, dont ~8 s de transfert des métadonnées, en
émulation/dev). La persistance évite le regroupement aux ouvertures suivantes ;
elle n'accélère pas encore cette première indexation. Mesurer la restauration
dans le runtime natif et optimiser/incrémentaliser le premier calcul en priorité.

Tests de composants : portrait 320/390, paysage et tablette, identité sans titre
dupliqué accessible, panneaux sans remontage vidéo, FR/EN, cinq onglets mobiles.
Contrôle visuel de l'émulateur interrompu par l'utilisateur avec Échap : ne pas
présenter cette étape comme une validation visuelle complète.

## Reste nécessaire pour fermer le chantier A à Z

1. Terminer le contrôle visuel mobile/tablette/TV et mesurer le chargement à froid
   sur de vrais appareils. Le premier calcul après import d'une nouvelle source
   n'est pas supprimé : les ouvertures suivantes utilisent le snapshot.
2. Valider iPhone/iPad, Android et TV physiques : pistes natives/VLC, PiP,
   sous-titres, qualité, mémoire, réseau cellulaire et télécommande. Un export JS
   ne remplace pas un build natif et un test sur appareil.
3. Compléter les corrections locales de métadonnées par titre et les préférences
   par équipe/compétition avec un référentiel EPG/événements autorisé ; les titres
   M3U seuls ne permettent pas une identification fiable de tous les programmes.
4. Mettre en place les profils isolés et la synchronisation multi-appareil :
   Supabase/Auth/API et secrets serveur non fournis, favoris et reprises encore
   locaux à l'installation. Ne pas annoncer une synchronisation cloud opérationnelle.
5. Recruter des testeurs multilingues et mesurer recherche réussie, démarrage,
   reprise, temps passé en chargement et navigation D-pad ; ajuster les poids.
6. Générer et distribuer de nouveaux binaires après ces validations. Aucun push,
   build signé, soumission aux stores ou partage externe n'est réalisé par ce lot.
