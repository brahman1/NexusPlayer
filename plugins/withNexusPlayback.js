const { AndroidConfig, withAndroidManifest, withMainActivity, withProjectBuildGradle } = require('expo/config-plugins');

const FOCUS_NET = 'nexus-remote-focus';
const CAST_VERSION = 'nexus-cast-version';
/**
 * react-native-google-cast asks for `play-services-cast-framework:+`: the newest release came to require
 * an unreleased mediarouter (1.9.0-beta01, compile SDK 37 and Android Gradle plugin 9.1), and every build
 * failed the day it was published. The version is fixed, raised on purpose.
 */
function pinCastFramework(contents) {
  if (contents.includes(CAST_VERSION)) return contents;
  return `${contents.replace(/\s*$/, '\n')}\n// @generated ${CAST_VERSION}: a known Cast release rather than the newest one.\next.castFrameworkVersion = '22.1.0'\n`;
}

/**
 * A remote key pressed while no view holds the focus reaches no view: Android TV hands it to nobody and
 * the app never sees CH+ or the arrows until OK is pressed. MainActivity gives the focus back first.
 */
function addRemoteFocusNet(contents) {
  if (contents.includes(FOCUS_NET)) return contents;
  const method = `
  // @generated ${FOCUS_NET}: a remote key with nothing focused would reach no view.
  override fun dispatchKeyEvent(event: android.view.KeyEvent): Boolean {
    if (event.action == android.view.KeyEvent.ACTION_DOWN && currentFocus == null) window.decorView.requestFocus()
    return super.dispatchKeyEvent(event)
  }
`;
  const at = contents.lastIndexOf('}');
  if (at < 0) throw new Error('MainActivity: class body not found');
  return `${contents.slice(0, at).replace(/\s*$/, '\n')}${method}}\n`;
}

const withManifest = (config) => withAndroidManifest(config, (result) => {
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

const withRemoteFocusNet = (config) => withMainActivity(config, (result) => {
  if (result.modResults.language !== 'kt') throw new Error('MainActivity: Kotlin expected');
  result.modResults.contents = addRemoteFocusNet(result.modResults.contents);
  return result;
});

const withCastVersion = (config) => withProjectBuildGradle(config, (result) => {
  if (result.modResults.language !== 'groovy') throw new Error('build.gradle: Groovy expected');
  result.modResults.contents = pinCastFramework(result.modResults.contents);
  return result;
});

module.exports = (config) => withCastVersion(withRemoteFocusNet(withManifest(config)));
module.exports.addRemoteFocusNet = addRemoteFocusNet;
module.exports.pinCastFramework = pinCastFramework;
