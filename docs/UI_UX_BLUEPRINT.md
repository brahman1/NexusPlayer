# Référentiel IHM NexusPlayer

Ce document est la source de vérité pour la future interface de NexusPlayer sur
téléphone, tablette, Android TV et Apple TV. Toute implémentation visuelle doit
rester compatible avec l'architecture fonctionnelle et les règles ci-dessous.

## Direction retenue : Ambre cinéma (décembre 2026)

Ambre cinéma remplace Obsidian. Le direct passe d'abord, le cinéma ensuite :
l'interface est sombre et calme, les visuels des programmes et des films portent la
couleur, et un seul accent, l'ambre, signale le focus, la progression et l'action
principale. Le rouge est réservé à ce qui est en direct. Les jetons sont dans
`src/theme/tokens.ts` ; le test `visualSystem.test.tsx` vérifie leurs contrastes.

### Palette

| Jeton | Valeur | Usage |
| --- | --- | --- |
| `background` | `#0B0D12` | Fond graphite, jamais noir pur (le lecteur reste noir) |
| `surface` | `#151922` | Cartes, champs, navigation |
| `surfaceRaised` | `#1E2330` | Carte au focus : plus claire, sans ombre |
| `border` | `#2A3040` | Séparateurs et pistes de progression |
| `text` | `#EEF0F4` | Texte principal, jamais blanc pur (17:1 sur le fond) |
| `textMuted` | `#9AA3B5` | Métadonnées (7,7:1 sur le fond) |
| `accent` | `#FFB23E` | Focus (halo), progression, action principale, sélection |
| `accentStrong` | `#FFC56B` | Accent renforcé |
| `accentSurface` | `#3A2A12` | Fond d'un élément sélectionné |
| `onAccent` | `#0B0D12` | Texte et icônes posés sur l'ambre |
| `live` | `#FF4D5E` | Uniquement « EN DIRECT » et la ligne « maintenant » du guide |
| `success` / `warning` / `danger` | `#3DD68C` / `#FFB454` / `#FF647C` | États |
| `focus` | `#EEF0F4` | Contour de focus universel |

Pas de dégradé décoratif : seulement des voiles (`gradients.veilLeft`,
`veilBottom`) derrière le texte posé sur un visuel.

## Principes d'interface

1. Le direct en un clic : ce qui passe maintenant est visible dès l'accueil.
2. Une seule chose mise en avant à la fois ; le héros suit l'élément au focus,
   sans défilement automatique.
3. Une action principale évidente par écran.
4. Aucun cul-de-sac : Retour mène toujours à un état prévisible.
5. Le focus, la sélection et la lecture sont trois états visuellement distincts.
6. Rien n'est vide ni lent : squelettes, « Programme non communiqué » plutôt
   qu'une carte vide, une réponse visible en moins de 100 ms à chaque appui.
7. Le même système sert la TV, la tablette et le téléphone ; seule la disposition
   change.

## Grille et dimensions

- TV : grille Google TV de 960 × 540 dp ; marges sûres de 48 dp sur les côtés et
  27 dp en haut et en bas (`layout.tvSafeArea`, `tvSafeAreaVertical`).
- Cartes TV : 268 dp (3 par rangée), 196 dp (4) ou 124 dp (5)
  (`layout.tvCard`). La dernière carte dépasse du bord.
- Unité 8 ; espacements 4, 8, 16, 24, 32 et 48.
- Téléphone : marge de 16 dp ; tablette : 24 à 32 dp.
- Cible tactile minimale : 48 × 48 dp ; cible D-pad : 56 dp de haut au minimum.
- Rayons : 6, 12 et 20 ; pilule 999.

## Typographie

Inter (licence OFL), graisses 400, 500, 600 et 700, embarquée dans l'app par le
plugin `expo-font` (`app.json`). Tout `Text` de l'app passe par
`src/components/NexusText.tsx`, qui applique Inter à la graisse demandée (au-delà
de 700, Bold). Les noms en arabe utilisent la police arabe du système.

`NexusText` offre six variantes (en dp, TV / téléphone) :

| Variante | TV | Téléphone | Graisse |
| --- | --- | --- | --- |
| `display` | 40 | 32 | 700 |
| `title` | 28 | 24 | 700 |
| `heading` | 20 | 18 | 600 |
| `body` | 16 | 16 | 400 |
| `label` | 14 | 14 | 500 |
| `caption` | 13 | 12 | 400 |

Plus petit texte TV : 12 dp (24 px en 1080p). Les tailles écrites en dur dans les
écrans disparaissent au fil de leur refonte.

## Focus TV et interaction

- `FocusableCard` (alias `Focusable`) : au focus, contour clair de 3 px, halo
  ambre de 16 dp et agrandissement 1,06 ; la bordure existe toujours
  (transparente au repos), le contenu ne bouge donc pas.
- Avec « Réduire les animations » (réglage de l'app ou du système), pas
  d'agrandissement ; le contour reste.
- Sélectionné : fond `accentSurface` et texte ambre. En lecture : barre ambre.
- Le premier focus est déterministe sur chaque écran ; le dernier focus est
  restauré au retour.
- Le D-pad ne doit jamais envoyer le focus derrière une modale ou hors écran.
- Retour ferme successivement : panneau, commandes, lecteur, puis écran.
- Appui long ouvre les actions contextuelles ; il ne remplace jamais l'action OK.

## Mouvement

- Focus : 160 ms, courbe `cubic-bezier(0.2, 0, 0, 1)` (`motion`).
- Changement de panneau : 200 ms ; ouverture d'un écran : 240 ms au plus.
- Aucun mouvement décoratif continu, aucun défilement automatique.
- `useReducedMotion()` réunit le réglage de l'app et celui du système.
- Pendant le zapping, conserver la dernière image ou afficher un fond neutre avec
  un indicateur discret ; éviter un flash noir complet.

## Navigation

### TV

Navigation latérale rétractable : Accueil, Live, Guide, Films, Séries, Recherche,
Ma liste, Sources et Réglages. Elle affiche d'abord des icônes, puis les libellés
lorsqu'elle reçoit le focus.

### Mobile et tablette

Barre inférieure : Accueil, Live, Explorer, Ma liste et Profil. Les écrans
secondaires utilisent une pile standard. Sur tablette paysage, la barre peut
devenir une navigation latérale compacte.

## Écrans de référence

### Accueil

- Salutation et profil actif.
- Hero contextuel limité à un seul programme.
- Reprendre, En direct maintenant, Favoris et Prochainement.
- Chaque rail conserve sa position indépendamment.
- Aucun carrousel automatique.

### Live TV

Sur TV : catégories à gauche, chaînes au centre, aperçu et EPG à droite. Sur
mobile : catégories en onglets, liste des chaînes puis lecteur plein écran.
L'aperçu ne démarre qu'après une courte stabilisation du focus pour éviter les
requêtes inutiles pendant un déplacement rapide.

### Lecteur

La première pression affiche une barre compacte : chaîne, programme, progression,
lecture/pause et programme suivant. Une seconde action ouvre le mini-guide. Audio,
sous-titres, qualité, format et diagnostic sont regroupés dans un panneau unique.

### Guide TV

Trois vues : Maintenant, Grille et Programme. La ligne temporelle, l'heure courante
et la chaîne sélectionnée restent visibles. La grille n'utilise pas la couleur
seule pour distinguer passé, direct et futur.

### Films et séries

Affiche, titre et action Reprendre dominent. Les métadonnées secondaires restent
compactes. Les saisons utilisent un sélecteur simple ; les épisodes affichent
durée, progression et état vu/non vu.

### Recherche

Une recherche universelle avec résultats groupés par Chaînes, Programmes, Films et
Séries. Sur TV, proposer la dictée lorsque la plateforme la fournit. Conserver les
recherches récentes localement par profil.

### Sources

Une carte par source : nom, type, état, dernière synchronisation et volume. Les
actions Renommer, Actualiser, Diagnostiquer et Supprimer sont dans un menu
contextuel. La suppression requiert une confirmation explicite.

## Composants obligatoires

- `NexusScreen` : zones sûres et arrière-plan.
- `NexusSidebar` / `NexusBottomNav` : navigation adaptative.
- `NexusFocusCard` : focus, pression et appui long unifiés.
- `ContentRail` : liste virtualisée et restauration de position.
- `ChannelRow` : logo, nom, EPG, état Live et favori.
- `MediaPoster` : progression, disponibilité et métadonnées.
- `PrimaryButton`, `SecondaryButton`, `IconButton`.
- `FilterChip` : sélection persistante, distincte du focus.
- `StatusBanner` : succès, avertissement et erreur actionnable.
- `EmptyState` : explication et action principale.
- `LoadingSkeleton` : géométrie stable, sans spinner plein écran prolongé.
- `ConfirmDialog` et `BottomSheet`/panneau TV.

## États à concevoir pour chaque écran

Chaque composant et écran doit avoir : chargement initial, contenu, contenu vide,
hors ligne, erreur récupérable, erreur bloquante, focus, sélection, désactivation et
contenu très long. Aucun écran n'est considéré terminé si seul l'état nominal a
été implémenté.

## Accessibilité

- Lecteur d'écran et libellé accessible pour chaque commande.
- Ordre de lecture identique à l'ordre visuel.
- Sous-titres personnalisables : taille, fond, couleur et opacité.
- Mode contraste renforcé.
- Taille de texte ajustable sans chevauchement.
- Information jamais portée uniquement par la couleur.
- Retour haptique léger sur mobile, désactivable.

## Critères de validation IHM

- Accéder au Live en deux actions maximum depuis l'accueil.
- Reprendre le dernier contenu en une action.
- Aucune perte de focus durant dix minutes de navigation au D-pad.
- Action principale identifiable en moins de deux secondes.
- Interface utilisable à trois mètres sur un téléviseur 1080p.
- Aucun secret ni URL complète visible dans un message ou diagnostic.
- Navigation fluide avec 50 000 contenus virtualisés.
- État visible dans les 100 ms après toute action utilisateur.

## Décision enregistrée

Décembre 2026 : la direction Ambre cinéma, validée sur maquette, remplace Obsidian
et ses variantes Aurora et Pulse. Un seul thème, sans fragmenter le produit.
Avant de développer un nouvel écran, vérifier ce document, les états nécessaires,
la navigation D-pad et l'équivalent mobile/tablette.
