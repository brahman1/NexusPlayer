# Appli web TV (Samsung Tizen, LG webOS)

La même base de code que l'app Android/iOS, exportée en web avec react-native-web. Le cœur (import, classement, guide, recherche) tourne tel quel ; seuls les services propres à chaque plateforme ont une version web, dans `src/platform/*.web.ts`.

| Service | Natif | Web TV |
|---|---|---|
| Réglages | MMKV | stockage local, valeurs typées |
| Secrets (identifiants, code parental) | trousseau / keystore | AES-GCM, clé non exportable gardée dans IndexedDB |
| Fichiers de cache (catalogue Live) | dossier cache | IndexedDB |
| Base | SQLite natif | SQLite en WebAssembly (expo-sqlite) |
| Lecteur | ExoPlayer / AVPlayer, puis LibVLC | vidéo HTML5 seule |
| Télécommande | React Native TV | touches Tizen/webOS lues au clavier (`tv.web.ts`) et navigation spatiale (`spatialNavigation.web.ts`) |

**Règle de nommage :** une variante web garde l'extension de son fichier natif (`vlc.ts` → `vlc.web.ts`). Metro essaie les extensions dans l'ordre : `.ts` avant `.tsx`, donc un `vlc.web.tsx` serait ignoré au profit de `vlc.ts`.

`index.js` charge `src/platform/startup` avant les écrans. Sur une TV (Tizen ou Web0S dans l'agent utilisateur), ou avec `?tv=1` :
- `Platform.isTV` passe à vrai ;
- les touches média de Tizen sont enregistrées ;
- les flèches déplacent la sélection ;
- Retour revient à l'écran précédent.

## Essayer dans un navigateur

```powershell
npx expo export -p web --output-dir .tmp-web/dist
```

SQLite web demande l'isolation entre origines (en-têtes COOP/COEP), et le faux serveur doit répondre aux requêtes d'une autre origine :

```powershell
$env:FAKE_CORS='1'; node scripts/fake-xtream-server.cjs .tmp-tests/real-catalog.json 8099
```

Il faut ensuite servir `.tmp-web/dist` avec `Cross-Origin-Opener-Policy: same-origin` et `Cross-Origin-Embedder-Policy: require-corp`, puis ouvrir `http://127.0.0.1:<port>/?tv=1`.

**Vérifié le 2026-12-08 dans le navigateur intégré (Chromium) :**
- ajout de la source du faux serveur : 44 920 chaînes enregistrées en moins de 20 s ;
- écrans de bienvenue, accueil en mise en page TV et guide ;
- lecture d'une chaîne en vidéo HTML5 ;
- flèches et Entrée.

## Reste à faire, sur la vraie TV

- **Ta participation :**
  - activer le mode développeur sur la TV Samsung (Apps, puis 12345 et l'IP du PC) ;
  - créer un certificat Samsung dans Tizen Studio (compte Samsung).
- **Empaquetage :** `config.xml` de Tizen, avec `<access origin="*">` et le privilège `tv.inputdevice` ; `appinfo.json` de webOS.
- **Risque principal : SQLite web a besoin de `SharedArrayBuffer`.**
  - Il faut vérifier sur la TV que l'app empaquetée y a accès (Tizen 5.5 de 2020 : Chromium 69).
  - Sinon, il faudra un SQLite WebAssembly sans `SharedArrayBuffer`, stocké dans IndexedDB.
- **Flux MPEG-TS (`.ts`, la plupart des chaînes Xtream) :**
  - lecteur AVPlay chez Samsung ;
  - chez LG, vidéo HTML5 avec le type MIME adéquat.
  - Le lecteur HTML5 seul ne lit que HLS et MP4.
- **Touche Retour dans les panneaux :** elle remonte aujourd'hui l'historique. Les panneaux qui gèrent Retour eux-mêmes (pistes, menus du lecteur) passent par `BackHandler`, sans effet sur le web.
- **Images des fournisseurs :** avec `require-corp`, une image d'une autre origine sans en-tête CORP est bloquée. C'est sans objet dans une app empaquetée sans ces en-têtes, à vérifier avec le point SQLite ci-dessus.
