// query-string 7 expects a callable CommonJS export, not an ESM namespace.
// Keep its public API and use the unmodified, security-patched upstream decoder.
module.exports = require('upstream-uri-decoder').default;
