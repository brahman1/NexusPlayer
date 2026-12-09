// eslint-disable-next-line @typescript-eslint/no-require-imports
const { pinCastFramework } = require('../../plugins/withNexusPlayback') as { pinCastFramework: (contents: string) => string };

describe('the Cast release in the root build.gradle', () => {
  it('fixes the version react-native-google-cast reads, once however many times prebuild runs', () => {
    const root = 'apply plugin: "expo-root-project"\napply plugin: "com.facebook.react.rootproject"\n\n';
    const out = pinCastFramework(root);
    expect(out.startsWith('apply plugin: "expo-root-project"\napply plugin: "com.facebook.react.rootproject"\n')).toBe(true);
    expect(out).toContain("\next.castFrameworkVersion = '22.1.0'\n");
    expect(pinCastFramework(out)).toBe(out);
  });
});
