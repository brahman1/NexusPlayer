// Offline packaging guard; it does NOT certify signing, native playback or
// store acceptance. Run before creating a new production candidate.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const root = resolve(__dirname, '..');
const read = (file) => readFileSync(resolve(root, file), 'utf8');
const app = JSON.parse(read('app.json')).expo;
const eas = JSON.parse(read('eas.json'));
assert.equal(app.ios.bundleIdentifier, 'com.brahman1.nexusplayer');
assert.equal(app.android.package, 'com.nexusplayer.app');
assert.equal(eas.cli.appVersionSource, 'remote');
for (const [name, tv] of [['production', '0'], ['production-tv', '1']]) {
  const profile = eas.build[name];
  assert.equal(profile.distribution, 'store');
  assert.equal(profile.developmentClient, false);
  assert.equal(profile.android.buildType, 'app-bundle');
  assert.equal(profile.ios.buildConfiguration, 'Release');
  assert.equal(profile.autoIncrement, true);
  assert.equal(profile.env.EXPO_TV, tv);
  assert.equal(profile.env.EXPO_PUBLIC_RELEASE_EDITION, 'local');
}
assert.equal(eas.build['production-tv'].ios.credentialsSource, 'local', 'tvOS must not reuse and overwrite the remote iOS provisioning profile');
for (const pattern of ['node_modules/', '.env*', '*.p8', '*.jks', '*.db', '/android', '/ios', '.tmp-tests/', 'credentials.json', '.credentials/', 'core/target/']) {
  assert.ok(read('.easignore').split(/\r?\n/).includes(pattern), `EAS must exclude ${pattern}`);
}
for (const tv of ['0', '1']) {
  process.env.EXPO_TV = tv;
  const marker = Symbol('normalized-config');
  const config = require(resolve(root, 'app.config.js'))({ config: { ...app, [marker]: true } });
  assert.equal(config[marker], true, 'Normalized Expo config fields must survive');
  const plugin = config.plugins.find((entry) => Array.isArray(entry) && entry[0] === '@react-native-tvos/config-tv');
  assert.equal(plugin[1].androidTVRequired, tv === '1');
  assert.equal(app.plugins.find((entry) => Array.isArray(entry) && entry[0] === '@react-native-tvos/config-tv')[1].androidTVRequired, false, 'Config evaluation must not mutate static options');
}
for (const file of [app.icon, app.ios.icon, app.android.adaptiveIcon.foregroundImage].filter((value) => typeof value === 'string')) {
  const png = readFileSync(resolve(root, file));
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.equal(png.readUInt32BE(16), png.readUInt32BE(20), `${file} must be square`);
  assert.ok(png.readUInt32BE(16) >= 432, `${file} must have sufficient resolution`);
}
console.log('Release config OK: store profiles, identifiers, local edition, mobile/TV separation, archive exclusions and icons. Signing and physical-device acceptance remain separate gates.');
