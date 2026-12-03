// Inspect generated mods without editing ios/ or android/ or creating a build.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { dirname, resolve } = require('node:path');
const root = resolve(__dirname, '..');
const expoRoot = dirname(require.resolve('expo/package.json'));
const cli = resolve(expoRoot, require('expo/package.json').bin.expo);
for (const tv of ['0', '1']) {
  const result = spawnSync(process.execPath, [cli, 'config', '--type', 'introspect', '--json'], {
    cwd: root, env: { ...process.env, EXPO_TV: tv, EXPO_PUBLIC_RELEASE_EDITION: 'local' }, encoding: 'utf8', maxBuffer: 5 * 1024 * 1024,
  });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  const config = JSON.parse(result.stdout);
  const manifest = config._internal.modResults.android.manifest.manifest;
  const app = manifest.application[0];
  assert.equal(app.$['android:usesCleartextTraffic'], 'true', 'User-supplied HTTP sources must work outside debug builds');
  assert.equal(app.$['android:allowBackup'], 'false', 'Local catalogs must not enter Android automatic backups');
  const leanback = manifest['uses-feature']?.find((item) => item.$['android:name'] === 'android.software.leanback');
  assert.equal(leanback?.$['android:required'] ?? 'false', String(tv === '1'));
  const main = app.activity.find((activity) => activity.$['android:name'] === '.MainActivity');
  const categories = main['intent-filter'].flatMap((filter) => filter.category?.map((item) => item.$['android:name']) ?? []);
  assert.equal(categories.includes('android.intent.category.LEANBACK_LAUNCHER'), tv === '1');
  assert.equal(main.$['android:supportsPictureInPicture'], 'true');
  assert.ok(config.ios.infoPlist.UIBackgroundModes.includes('audio'));
  assert.equal(config.ios.infoPlist.NSAppTransportSecurity.NSAllowsArbitraryLoads, true);
  console.log(`Native config OK (${tv === '1' ? 'TV' : 'mobile'}): transport, local backup policy, launcher targeting, PiP and background audio. Not a signed native build.`);
}
