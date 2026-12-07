const { getDefaultConfig } = require('expo/metro-config');
const config = getDefaultConfig(__dirname);
const existing = config.resolver.blockList;
config.resolver.blockList = [
  ...(Array.isArray(existing) ? existing : existing ? [existing] : []),
  /[/\\](?:\.tmp-tests|\.tmp-web|release)[/\\]/,
  /[/\\]vendor[/\\]decode-uri-component-compat[/\\]/,
];
// The TV web app (Samsung, LG): SQLite runs there as WebAssembly.
if (!config.resolver.assetExts.includes('wasm')) config.resolver.assetExts.push('wasm');
module.exports = config;
