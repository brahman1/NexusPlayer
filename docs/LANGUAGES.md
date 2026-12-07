# Langues de l'application

Le français et l'anglais sont écrits dans le code : `tx('Accueil', 'Home')` dans un écran, `translate(…)` ailleurs et `localize(langue, fr, en)` quand la langue est passée en paramètre.

Les autres langues sont des catalogues indexés par le texte anglais, dans `src/i18n/<code>.ts` : espagnol, portugais (Brésil), allemand, italien, turc, arabe, néerlandais, polonais, roumain, grec et albanais.

- **Choix des langues :** elles suivent le marché IPTV. Ce sont les langues des lecteurs concurrents (IBO Pro) et celles des pays où ces lecteurs sont le plus utilisés : Europe, Turquie, Brésil, monde arabe, Balkans.
- **Premier lancement :** l'app prend la langue de l'appareil (`deviceLanguage`), et l'anglais si elle ne l'a pas.
- **Changer de langue :** Réglages > Langue ouvre la liste des langues, chacune écrite dans sa propre langue.
- **Textes construits avec des valeurs :** `` `Saving ${count} channels…` `` devient la clé `Saving {0} channels…`. La traduction peut déplacer `{0}`, `{1}`.
- **Tables de libellés :** elles sont lues avec `pickLabel(langue, [fr, en])`. Il s'agit des thèmes, des sujets, des langues, des pays, des catégories et des raisons de recommandation. Le script les relève aussi (voir `PAIR_TABLES` dans `scripts/i18n-extract.cjs`).
- **Texte absent du catalogue :** il s'affiche en anglais.
- **Pluriels :** jamais de « s » ajouté par le code (`` `${n} result${n > 1 ? 's' : ''}` ``). On écrit deux textes, un au singulier et un au pluriel : chaque langue accorde le sien.

## Vérifier et compléter

```powershell
node scripts/i18n-extract.cjs
```

Le script liste les textes qui manquent dans chaque catalogue, et ce contrôle échoue s'il en manque un. Le test `i18nCatalog.test.ts` le lance aussi.

`node scripts/i18n-extract.cjs --json` donne tous les textes avec leur version française, à traduire.

## Ajouter une langue

1. Créer `src/i18n/<code>.ts` sur le modèle de `ar.ts`.
2. Ajouter le code à `AppLanguage`, `APP_LANGUAGES`, `LANGUAGE_NAMES`, `LOCALES` et `sources` dans `src/i18n/index.ts`.
3. Si elle s'écrit de droite à gauche, l'ajouter à `isRightToLeft`.
4. Compléter `WEEKDAYS` dans `src/services/airingTime.ts`.

## Droite à gauche

- **Sur téléphone, boîtier ou Apple TV :** `applyLanguageDirection` (`src/platform/direction.ts`) active le sens de droite à gauche puis recharge l'app. React Native ne lit ce sens qu'au démarrage.
  - Une seule tentative de rechargement par sens : une plateforme qui ignore la demande ne boucle pas.
- **Sur l'app web TV :** la page change de sens sans rechargement (`direction.web.ts`).
- **Icônes :** les flèches et chevrons se retournent avec `directionalIconStyle`. Les touches média (piste précédente, suivante) ne se retournent pas.

Les traductions ont été faites sans relecteur natif. Il faudra les faire relire avant la publication sur les stores.

Vu sur l'émulateur Android TV : les réglages, l'accueil et la TV en direct sont en miroir, avec des barres de progression qui partent de la droite et des chiffres occidentaux.
