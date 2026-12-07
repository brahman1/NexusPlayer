// eslint-disable-next-line @typescript-eslint/no-require-imports
const { addRemoteFocusNet } = require('../../plugins/withNexusPlayback') as { addRemoteFocusNet: (contents: string) => string };

const activity = `package com.nexusplayer.app

class MainActivity : ReactActivity() {
  override fun getMainComponentName(): String = "main"
}
`;

describe('the remote focus net in MainActivity', () => {
  it('gives the focus back before a key, when no view holds it', () => {
    const out = addRemoteFocusNet(activity);
    expect(out).toContain('override fun dispatchKeyEvent(event: android.view.KeyEvent): Boolean');
    expect(out).toContain('currentFocus == null) window.decorView.requestFocus()');
    expect(out).toContain('return super.dispatchKeyEvent(event)');
    // Inside the class, once, however many times prebuild runs.
    expect(out.trimEnd().endsWith('}')).toBe(true);
    expect(out.indexOf('getMainComponentName')).toBeLessThan(out.indexOf('dispatchKeyEvent'));
    expect(addRemoteFocusNet(out)).toBe(out);
  });
});
