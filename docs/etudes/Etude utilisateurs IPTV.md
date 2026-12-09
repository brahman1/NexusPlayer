# Étude des utilisateurs d'IPTV

*9 décembre 2026. Ce document a servi à définir la master IHM de NexusPlayer.*

**Ce que l'étude a croisé :**
- **Données publiques :** Arcom, EUIPO, IPO UK, FAPAV, VAUNET, Sandvine, Parks, Omdia.
- **Règles d'interface officielles :** Android TV, tvOS, Samsung, LG, Material 3.
- **Avis d'utilisateurs, environ 6 200 :**
  - App Store : IBO (673 avis) et Smarters Lite (5 270 avis), dans 20 pays ;
  - Google Play : TiviMate (240 avis en français).

## Synthèse

**Qui ils sont**
- **Un public large, pas des experts.** En France (Arcom 2024) : 61 % d'hommes, 37 ans en moyenne. 49 % ont plus de 35 ans, dont 20 % plus de 50 ans. 41 % ont commencé il y a moins d'un an.
- **Le sport domine les motivations**, avec le prix. 60 % de ceux qui regardent du sport en IPTV en France ont aussi un abonnement légal.
- **Les diasporas** (Maghreb, Turquie, Portugal, Pologne…) forment un public connu, mais aucune étude ne le chiffre.

**Leurs appareils**
- Fire TV d'abord (l'étude Sandvine date de 2019), puis les boîtiers MAG et Android, puis les TV Samsung et LG.
- **À viser : 1 à 2 Go de RAM** et une télécommande seule.
- **Les nouveaux Fire TV Stick tournent sous Vega OS :** pas d'installation d'APK, Amazon Appstore seulement, et une interface en React Native, comme NexusPlayer. C'est une ouverture que TiviMate (APK Android) n'a pas.

**Les lecteurs concurrents**
- **IBO Player Pro :** jugé clair et fluide, mais critiqué pour :
  - les plantages ;
  - la liste qu'il faut charger depuis un site web ;
  - l'activation payante par appareil ;
  - un support absent.
- **TiviMate :** la référence pour son guide façon décodeur (chaînes, programme en cours, suite). Son point faible : la navigation dans les films et séries.
- **Les boutiques retirent régulièrement des lecteurs IPTV** (36 applications en mars 2026). Être présent légalement en boutique est donc un avantage.

**Ce que ça change dans le plan**
1. **Ajout dans le plan :** une **police plus grande au choix** (Réglages) et des **libellés texte avec chaque icône**, pour un public de plus de 35 ans.
2. **Ajout dans le plan :** la liste se charge **dans l'app** (QR code ou appairage depuis le téléphone). Aucun site web, aucun compte.
3. **Le direct reste en tête :** une touche pour lancer la lecture, un retour visuel immédiat au changement de chaîne. Le sport doit être accessible en un geste (un thème « Sport » parmi les puces du Direct).
4. **Guide :** il garde la logique décodeur, bonne référence pour la TV. Sur téléphone, il reste centré sur « Maintenant ».
5. **TV :** marges de sécurité d'environ 5 %, texte d'au moins 24 px, focus unique et bien visible (contour plus agrandissement). Sur TV, les filtres et les favoris passent avant la recherche, parce que saisir au D-pad coûte environ 4 fois plus de touches.
6. **Langues :** on garde les 11 langues actuelles, plus l'arabe en droite-à-gauche, à vérifier dans la refonte.
7. **La confiance est le premier sujet de plainte** contre IBO (Trustpilot 1,6/5) : activation facturée deux fois, licence bloquée sur un appareil mort, support muet. NexusPlayer doit :
   - afficher **un prix unique et clair** ;
   - permettre de **transférer soi-même sa licence** vers un nouvel appareil.
   Le modèle économique reste à décider : c'est une **phase séparée**, hors de cette refonte graphique.
8. **Les réglages doivent survivre aux mises à jour de la liste.** Groupes masqués, favoris et ordre des chaînes ne doivent jamais revenir tout seuls. C'est la deuxième plainte récurrente sur IBO. À ajouter : **un test qui recharge la liste et vérifie que ces réglages sont conservés.**
9. **Un message clair quand le fournisseur est en cause.** En cas de coupure, l'utilisateur doit voir « La chaîne ne répond pas chez votre fournisseur, nouvelle tentative… » plutôt qu'un écran noir. Les utilisateurs accusent l'app même quand c'est le flux.
10. **Sur iPhone, on attend l'image dans l'image** (déjà ajoutée) **et AirPlay**, à exposer dans le menu « ⋯ » du lecteur. Les plaintes sur les écrans bloqués en paysage et sur les bords coupés confirment la correction d'orientation déjà faite.
11. **Pour battre TiviMate là où il n'existe pas** (Samsung, LG, iPhone, nouveaux Fire TV sous Vega), l'atout est d'apporter son guide façon décodeur, le catch-up et les favoris avec un vrai catalogue en affiches pour les films et séries. C'est exactement l'association prévue par cette refonte.

### Approfondissement sur les avis des stores (lus le 9 déc. 2026)

**Le corpus**
- **App Store, IBO Pro Player et IBO Player Pro :** 673 avis, 20 pays, 2023-2026.
- **App Store, Smarters Player Lite :** 5 270 avis, 14 pays (plafond de 500 par pays atteint en France, au Royaume-Uni, aux États-Unis, en Espagne, au Canada, en Turquie et en Arabie saoudite).
- **Google Play, TiviMate :** 240 avis en français.

Les thèmes sont comptés par mots-clés en plusieurs langues. Ce sont des ordres de grandeur, pas des mesures exactes.

**Constats**
- **Le marché iPhone croît vite.** Avis Smarters par année : 418 en 2023, 840 en 2024, 1 296 en 2025, 2 555 en 2026. La Turquie et l'Arabie saoudite saturent le plafond, comme les grands pays européens.
- **Smarters Lite, plaintes dans l'ordre :**
  1. bugs et plantages (614) ;
  2. **Cast et AirPlay (434, dont 291 négatifs)**, souvent payés en supplément et qui marchent « une fois sur deux » (153 avis mêlent cast et paiement) ;
  3. paiement (345) ;
  4. **publicités** à l'ouverture et à chaque chaîne (276, très négatifs) ;
  5. mise en mémoire tampon (250).
- **IBO, avis sur 5 étoiles :**

  | Étoiles | Avis |
  |---|---|
  | 1 | 285 |
  | 2 | 53 |
  | 3 | 77 |
  | 4 | 68 |
  | 5 | 190 |

  Plaintes dans l'ordre :
  1. activation et paiement (168, dont 114 négatifs) : licence à vie oubliée, paiement en double, renvoi vers un site pour payer, adresse MAC perdue après un changement de téléphone ;
  2. support muet (69) ;
  3. lenteurs (63) ;
  4. plantages (50) ;
  5. écran sur iPad ou Mac et plein écran (50).

  Ce que les utilisateurs réclament : **l'image dans l'image** (23, presque tous positifs), AirPlay, trier ses favoris, des réglages qui restent (« il ne retient pas les chaînes que je masque »), la reprise de lecture.
- **TiviMate, avis Google Play :**
  - Les éloges vont au **guide et à la logique décodeur**, à la **personnalisation de la télécommande** (« idéal pour une personne âgée »), à la **reprise d'une émission en direct depuis le début** et au retour en arrière.
  - Les plaintes portent sur :
    - les mises à jour qui **cassent l'ordre des chaînes et les favoris**, ou les séries (version 5.0) ;
    - le Premium perdu à la réinstallation ;
    - le guide qui ne se met pas à jour ;
    - le **contrôle parental absent sur les films et séries** ;
    - l'enchaînement des épisodes qui ne se fait pas ;
    - **pas d'aperçu en petit pendant qu'on parcourt les chaînes**.
  - Les demandes portent sur :
    - les **profils** ;
    - la **synchronisation entre appareils** ;
    - les **derniers ajouts** ;
    - les **acteurs** ;
    - le **choix de la piste audio**.
- **Sur Google Play, les grands lecteurs ont disparu** : Smarters, OTT Navigator et l'IBO officiel en sont absents, il n'y reste que des clones. Un clone s'appelle même « Nexus Stream », un nom proche du nôtre, à surveiller.

**Ajouts au plan qui en découlent**
12. **Cast et AirPlay fiables et inclus, sans supplément payant.** C'est la 2e plainte sur iPhone, et donc une vraie occasion de se distinguer. Ils vont dans le menu « ⋯ » du lecteur et dans la fiche, avec un test sur un vrai appareil Chromecast ou AirPlay.
13. **Aucune publicité dans le lecteur.** Ces publicités sont ce qui fait fuir de Smarters.
14. **Lecteur :** enchaînement automatique de l'épisode suivant, choix de la piste audio et des sous-titres bien visible dans « ⋯ », et reprise d'une émission en direct depuis le début quand le fournisseur propose le catch-up.
15. **Direct sur TV :** un aperçu vidéo en petit pendant qu'on parcourt la liste des chaînes.
16. **Contrôle parental** qui couvre aussi les films et séries (code PIN), et **tri manuel des favoris**.
17. **À prévoir après la refonte :** profils, synchronisation entre appareils, une rangée « Derniers ajouts » après chaque mise à jour de la liste.

*Limites de l'étude :*
- Reddit est bloqué dans le navigateur intégré. Google Play et l'App Store ont été lus, mais la vitesse de zapping reste peu documentée.
- Aucune étude ne chiffre la part des diasporas.
- Les avis lus sont environ 70, ce qui donne une tendance qualitative, pas une statistique.

