# Publication Google Play — NexusPlayer

État préparé le 8 octobre 2026. Ce document couvre la version gratuite locale,
sans compte Nexus, achat intégré ni publicité activés.

## 1. Validation obligatoire avant production

- Installer le mode démonstration depuis **Ajouter une source > Mode démonstration**.
- Sur téléphone, tablette et Android TV physiques, vérifier Live, film, série,
  reprise, seek, épisode suivant, audio, sous-titres, plein écran et PiP.
- Couper puis rétablir le réseau pendant chaque type de lecture.
- Effectuer 30 minutes de lecture et 10 minutes de navigation D-pad.
- Exécuter `npm run typecheck`, `npm run lint`, `npm test` et `npm run doctor`.
- Contrôler le rapport de pré-lancement Play Console et corriger tout crash ou ANR.

## 2. Build

```powershell
eas build --platform android --profile production
```

Le profil `production` génère un Android App Bundle signé et incrémente le code
de version à distance. Télécharger le `.aab`, puis le déposer d'abord dans le
test interne. Vérifier dans l'artefact final la cible API 36 exigée pour une
nouvelle application mobile à partir du 31 août 2026.

## 3. Accès fourni au contrôleur

NexusPlayer n'exige aucun compte. Instructions à saisir dans **Accès à
l'application** :

> Open NexusPlayer, select Add a source, then choose Demo mode. The bundled demo
> catalog contains one HLS stream, two movies and one three-episode series made
> from openly licensed Blender Foundation films. No credentials are required.

Ne jamais transmettre un abonnement IPTV personnel au contrôleur.

## 4. Déclarations Play Console

- **Publicités** : Non pour cette version.
- **Application d'actualités** : Non.
- **Accès restreint** : Non ; fournir néanmoins les instructions du mode démo.
- **Audience** : adultes et adolescents selon la classification obtenue ; ne pas
  déclarer une application destinée aux enfants.
- **Contenu** : lecteur multimédia sans contenu commercial fourni.
- **Sécurité des données** : aucune donnée envoyée à NexusPlayer dans la version
  locale ; déclarer exactement les données réellement traitées par chaque SDK du
  bundle final.
- **Politique de confidentialité** :
  `https://nexusplayer-official-app.brahimarab-pro.chatgpt.site/#privacy`
- **Page d'assistance** :
  `https://nexusplayer-official-app.brahimarab-pro.chatgpt.site/#contact`

Attention : au 8 octobre 2026, ce site est encore en accès privé (`custom`) et
renvoie une authentification aux visiteurs anonymes. Le passer explicitement en
accès public avant de renseigner ces URL dans Google Play Console, puis vérifier
les deux liens depuis une fenêtre privée non connectée.

Si un SDK publicitaire, Supabase, RevenueCat ou un service d'analyse est ajouté,
recalculer immédiatement la fiche Sécurité des données et la politique.

## 5. Éléments de fiche

- Icône 512 × 512, bannière Android TV et captures sans identifiant ni URL IPTV.
- Au minimum : captures téléphone, tablette 7/10 pouces et Android TV.
- Description courte et longue en français et en anglais : voir
  `STORE_LISTING_FR_EN.md`.
- Courriel d'assistance et identité légale du développeur à compléter dans Play
  Console par le titulaire du compte.

## 6. Tests et production

Commencer par **Test interne**, puis **Test fermé**. Pour un compte personnel créé
après le 13 novembre 2023, Google demande au moins 12 testeurs inscrits sans
interruption pendant 14 jours avant la demande d'accès à la production. Conserver
les retours et les corrections apportées : ils sont demandés dans le formulaire.

## Blocages qui nécessitent le titulaire du compte

- accepter les contrats et compléter l'identité du développeur ;
- renseigner le courriel/adresse de contact réels ;
- répondre au questionnaire de classification ;
- recruter les testeurs et valider la mise en production ;
- confirmer juridiquement la politique et les conditions publiées.
