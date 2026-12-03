const { AndroidConfig, withAndroidManifest } = require('expo/config-plugins');

module.exports = (config) => withAndroidManifest(config, (result) => {
  const manifest = result.modResults.manifest;
  const application = AndroidConfig.Manifest.getMainApplicationOrThrow(result.modResults);
  // Sources are supplied by the user and can be HTTP-only. Keep TLS certificate
  // validation intact for HTTPS; this does not trust self-signed certificates.
  application.$['android:usesCleartextTraffic'] = 'true';
  application.$['android:allowBackup'] = 'false';
  const tv = process.env.EXPO_TV === '1';
  const features = manifest['uses-feature'] ??= [];
  let leanback = features.find((item) => item.$['android:name'] === 'android.software.leanback');
  if (!leanback && tv) { leanback = { $: { 'android:name': 'android.software.leanback' } }; features.push(leanback); }
  // The upstream TV plugin only sets this flag when all TV features are absent.
  // Re-applying it makes clean and incremental CNG builds behave identically.
  if (leanback) leanback.$['android:required'] = String(tv);
  if (!tv) {
    const activity = AndroidConfig.Manifest.getMainActivityOrThrow(result.modResults);
    for (const filter of activity['intent-filter'] ?? []) {
      filter.category = (filter.category ?? []).filter((item) => item.$['android:name'] !== 'android.intent.category.LEANBACK_LAUNCHER');
    }
  }
  return result;
});
