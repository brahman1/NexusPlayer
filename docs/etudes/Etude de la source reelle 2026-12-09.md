# Étude de la source réelle : ce que le fournisseur envoie vraiment

Mesures faites le 9 décembre 2026 à 15 h 54 (UTC) sur la source Xtream du propriétaire. Elles reposent sur les listes complètes, un échantillon de fiches détaillées (60 films, 40 séries) et le guide XMLTV complet.

Méthode :
- Téléchargement : `.tmp-tests/study-download.cjs`. Les identifiants venaient de l'environnement et ont été retirés de tout ce qui est enregistré.
- Analyse : `.tmp-tests/study-analyse.cjs`, sans réseau.
- Seuls des nombres, des noms de champs et des codes de langue figurent ici, aucun nom de chaîne, de film ou de programme.
- La détection du sport, des langues et des matchs se fait par motifs. Les chiffres sont des ordres de grandeur fiables, pas des comptes exacts.

## 1. Le volume

| Contenu | Éléments | Groupes | Taille reçue |
|---|---|---|---|
| Chaînes | 44 899 | 693 | 15,8 Mo |
| Films | 133 002 | 279 | 51,2 Mo |
| Séries | 28 787 | 209 | 29,8 Mo |
| Guide XMLTV | 205 529 programmes | 8 374 chaînes déclarées | 66,9 Mo |

**Les films et séries représentent 84 % du poids des listes.** Le guide pèse plus que la liste des chaînes, mais moins que les films.

## 2. Les chaînes

**Langue.** Le fournisseur ne donne aucun champ langue ou pays. On les déduit :

| Source de la langue | Chaînes | Part |
|---|---|---|
| Préfixe du groupe (`FR \| SPORT`) | 26 933 | 60 % |
| Préfixe du nom (`FR\| …`) | 17 165 | 38 % |
| Préfixe sans valeur de langue | 747 | 1,7 % |
| Rien | 54 | 0,1 % |

- **La langue est retrouvée pour 98 % des chaînes**, à condition de lire le groupe **avant** le nom. Le groupe est la source principale.
- Les langues les plus présentes : US 13 157, UK 3 170, ES 2 571, DE 2 424, NL 2 245, SE 2 243, FR 2 213, AR 1 536, CA 1 527, IT 1 302, ASIA 1 229, AL 1 121.
- **Les faux préfixes** sont des noms de bouquet ou de plateforme, pas des langues : VIP 768, TV 700, NEXT 682, RK 652, GOLD 530, VO 309, MEO 223, JOYN 217, SAT 177, TUBI 152… Il faut une liste d'exclusion.

**Qualité indiquée dans le nom.** 75 % des chaînes n'en indiquent aucune. Les autres : HD 3 789, ᴴᴰ en exposant 2 714, 4K 2 664, SD 507, ᵁᴴᴰ 418, HEVC 318, UHD 193… Les lettres en exposant (ᴴᴰ, ᵁᴴᴰ) sont fréquentes et doivent être reconnues comme HD et UHD.

**Familles.** Une famille, c'est un même nom une fois retirés le préfixe et la qualité (« beIN SPORTS 1 »).

| Mesure | Nombre |
|---|---|
| Familles distinctes | 21 339 (hors chaînes événement) |
| Chaînes qui sont des copies d'une même famille | 9 570 |
| Familles présentes en plusieurs langues | 1 110 |
| Familles de 2 à 4 chaînes | 2 832 |
| Familles de 5 à 9 chaînes | 290 |
| Familles de 10 chaînes ou plus | 70 |

**Ancienneté** (champ `added`) : 378 chaînes ajoutées depuis 7 jours, 759 depuis 30 jours, 29 894 depuis plus d'un an.

**Catch-up** : seulement 661 chaînes (1,5 %).

## 3. Le sport et les chaînes « événement »

| Mesure | Nombre |
|---|---|
| Chaînes sport, au sens large | 22 071, dans 355 groupes |
| … dont chaînes « événement / PPV » | 17 182, dans 246 groupes (médiane 41 chaînes par groupe, jusqu'à 1 001) |
| … dont chaînes sport classiques | environ 4 500 |
| Événements vides (« No event », « Off air »…) | **7 332**, soit 16 % de toutes les chaînes |
| Événements dont le nom contient un match clair (« A vs B », « A x B ») | **2 673** |
| Événements dont le nom contient une heure | 4 663 |
| Matchs distincts lus dans ces noms | **1 839** |
| … diffusés sur plusieurs chaînes | 330 |
| … diffusés en plusieurs langues | 147 |

À la date de la mesure, **les noms des chaînes événement contiennent environ 1 800 matchs identifiables**, sans aucun guide.

## 4. Le guide

| Mesure | Nombre |
|---|---|
| Programmes | 205 529 |
| Fenêtre couverte | **hier, aujourd'hui et demain seulement** (25 447 / 106 185 / 73 897) |
| Description (`<desc>`) présente | 100 % |
| Catégorie (« Football »…) | **0** |
| Langue du titre (`lang=`) | **0** |
| Image, sous-titre, numéro d'épisode | 0 |
| Titres en écriture arabe | 674 |

**Couverture.** Seule une minorité de chaînes a un guide :

| Chaînes | Avec des programmes | Part |
|---|---|---|
| Toutes | 5 207 sur 44 899 | 11,6 % |
| Sport, au sens large | 1 251 sur 21 649 | 5,8 % |
| Sport, hors événements | 1 173 sur 4 467 | 26,3 % |

Par langue :

| Langue | Avec guide | Part |
|---|---|---|
| PL | 358 sur 828 | 43,2 % |
| PT | 97 sur 264 | 36,7 % |
| IT | 273 sur 1 203 | 22,7 % |
| UK | 449 sur 2 800 | 16 % |
| ES | 274 sur 1 825 | 15 % |
| AR | 143 sur 1 106 | 12,9 % |
| DE | 223 sur 2 180 | 10,2 % |
| FR | 109 sur 1 746 | 6,2 % |
| NL | 123 sur 2 210 | 5,6 % |
| US | 411 sur 11 447 | 3,6 % |
| AL | 5 sur 579 | 0,9 % |

Autres constats :
- 3 268 identifiants de guide distincts dans la liste ; 1 470 sont partagés par plusieurs chaînes (les copies d'une même famille).
- 2 647 de ces identifiants ont des programmes.
- 919 chaînes du guide n'ont aucune chaîne correspondante dans la liste.

**Les matchs dans le guide** :

| Mesure | Nombre |
|---|---|
| Programmes des chaînes sport | 18 539, dont 9 709 aujourd'hui |
| Titres en forme de match | 2 801, dont 672 avec « vs » ou « x » |
| Titres vides ou génériques | 714 |
| Matchs du jour distincts | 1 244 |
| … sur plusieurs chaînes | 148 |
| … en plusieurs langues | **12** |

Le guide ne sait presque pas rapprocher un même match entre langues : chaque langue écrit les noms d'équipes à sa façon.

## 5. Les films et séries

**Champs remplis dans les listes** :

| Champ | Films | Séries |
|---|---|---|
| Image | 100 % | 100 % |
| Note | 88,5 % | 90,8 % |
| Identifiant TMDB (`tmdb`) | **94,7 %** | 95,1 % |
| Résumé | **0 %** | 92,9 % |
| Genre | **0 %** | 96,7 % |
| Date de sortie | **0 %** | 96,4 % |
| Bande-annonce | 36,7 % | 63 % |
| Distribution | — | 81,2 % |
| Arrière-plan | — | 78,7 % |

- **La liste des films est pauvre.** Ni résumé, ni genre, ni date. En revanche, l'année figure dans le nom pour 108 496 films (82 %), et la fiche détaillée est riche : résumé 56/60, genre 55/60, durée 60/60, arrière-plan 56/60, identifiant TMDB 57/60.
- **La liste des séries est déjà riche.** Une fiche série donne en moyenne 1,7 saison et 18 épisodes, tous avec leur durée, mais peu avec un résumé (18 sur 734).

**Langues** (préfixe surtout) :
- Films : EN 20 201, DE 14 945, FR 14 063, IN 11 079, ES 9 922, AL 9 211, PT 6 238…
- Séries : EN 3 921, ES 3 734, FR 2 621, DE 2 323, IN 2 160…
- Faux préfixes : 18 569 films et 5 075 séries.

**Doublons.** 133 002 films ne font que 96 272 titres distincts (même nom et même année) : **36 730 copies, soit 28 %**. Côté séries : 28 787 entrées pour 22 184 titres distincts.

**Regroupement en fiches (mesuré le 9 décembre 2026, liste retéléchargée).** Règles actuelles : même identifiant TMDB du fournisseur, et même titre nettoyé ou même année.

| | Films | Séries |
|---|---|---|
| Entrées | 133 002 | 28 787 |
| Avec un identifiant TMDB | 125 264 | 27 368 |
| Fiches après regroupement | **64 134** | **16 143** |
| Copies rangées en versions d'une fiche | 68 868 (52 %) | 12 644 (44 %) |
| Titres identiques (nom et année) restés en plusieurs fiches | 414 (447 fiches en trop) | 25 |
| … dont une copie sans identifiant | 228 | 11 |
| … dont des identifiants différents | 186 | 14 |

- Le regroupement va plus loin que le nom : 96 272 titres distincts par le nom donnent 64 134 fiches, parce que les titres traduits se rejoignent par l'identifiant.
- Les copies restées à part pèsent 0,7 % des fiches. Des identifiants différents désignent souvent un remake ou une erreur du fournisseur : les garder séparés est voulu. Fusionner les copies sans identifiant sur le seul titre ferait courir ce risque pour 228 titres. Les règles ne changent pas.

**Nouveautés.** 424 films et 427 séries ajoutés depuis 7 jours ; 1 220 films et 603 séries depuis 30 jours.

## 6. Ce que ça implique pour l'organisation

1. **Direct d'abord.** Les chaînes ne pèsent que 16 % du téléchargement. Les films et séries peuvent attendre sans rien enlever au Direct.
2. **Le guide est petit et peut passer juste après les chaînes.** Il ne couvre que trois jours et pèse 67 Mo. Pour cette source, la fenêtre de -1 à +7 jours de `feature/db-lean` ne coupe rien.
3. **Pour le foot, les noms des chaînes événement d'abord, le guide ensuite.**
   - Les noms des événements donnent environ 1 800 matchs, dont 147 trouvés en plusieurs langues.
   - Le guide ne couvre que 5,8 % des chaînes sport, ne donne aucune catégorie, et ne rapproche que 12 matchs entre langues.
   - Une carte de match doit donc partir des événements, puis compléter par les chaînes sport classiques qui ont un guide.
4. **Masquer les 7 332 événements vides** tant qu'ils n'annoncent rien. C'est 16 % de la liste en moins, sans rien perdre.
5. **Regrouper les familles.** Les 9 570 copies passent derrière 21 339 entrées. Chaque famille montre ses versions par langue et par qualité, et 1 110 familles proposent plusieurs langues.
6. **La langue d'une chaîne se lit dans le groupe, puis dans le nom**, avec une liste d'exclusion des faux préfixes (VIP, TV, NEXT, GOLD, RK, VO, MEO…). Ainsi, 98 % des chaînes ont une langue.
7. **Les films se regroupent par identifiant TMDB fourni par le fournisseur (95 %).** C'est une donnée de la source elle-même, utilisée comme simple clé, sans jamais appeler TMDB. Les 28 % de copies deviennent des versions (langue, qualité) d'un même film.
8. **Les détails des films ne viennent qu'à l'ouverture de la fiche**, ou plus tard en arrière-plan. La liste ne les contient pas.
9. **Une rangée « Nouveautés » est réaliste** : environ 400 films et 400 séries par semaine.
10. **Le catch-up est rare (1,5 % des chaînes).** Il ne doit pas occuper de place dans l'interface quand il n'existe pas.
