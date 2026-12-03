const { getDefaultConfig } = require('expo/metro-config');
const config = getDefaultConfig(__dirname);
const existing = config.resolver.blockList;
config.resolver.blockList = [
  ...(Array.isArray(existing) ? existing : existing ? [existing] : []),
  /[/\\](?:\.tmp-tests|release)[/\\]/,
  /[/\\]vendor[/\\]decode-uri-component-compat[/\\]/,
];
module.exports = config;
