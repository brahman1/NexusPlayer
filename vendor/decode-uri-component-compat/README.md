# Decoder interoperability adapter

Expo Router 57 uses query-string 7, whose CommonJS consumer calls the decoder
directly. decode-uri-component 0.5.1 is the upstream fix for
[GHSA-qr28-fpjm-wq7f](https://github.com/advisories/GHSA-qr28-fpjm-wq7f), but exposes
an ESM default export. This adapter changes only that export shape. No decoder
implementation, version number, advisory suppression or crypto code is vendored.

`upstream-uri-decoder` is an npm alias of the original decode-uri-component
0.5.1 distribution, with its own MIT license retained in node_modules. The alias
avoids a recursive override. Node 22.14+ is used for CommonJS/ESM interop during
CLI operations; Metro transforms the ESM dependency for Hermes.

Validate with `npm run verify:routing`, Jest and the mobile/TV Hermes exports.
