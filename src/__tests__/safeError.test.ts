import { safeErrorMessage } from '../services/safeError';
import { setAppLanguage } from '../i18n';

afterEach(() => setAppLanguage('fr'));
it.each(['fr','en'] as const)('identifies a nested SQLite error without exposing private bindings in %s', language => {
  setAppLanguage(language);
  const error = new Error("Call to function NativeStatement.finalizeAsync rejected\nCaused by: UNIQUE constraint failed: movies.id\npassword=supersecret");
  const message = safeErrorMessage(error);
  expect(message).not.toMatch(/NativeStatement|supersecret|movies\.id/);
  expect(message).toMatch(language==='fr' ? /Conflit/ : /Conflicting/);
  expect(safeErrorMessage(new Error('Native error',{cause:new Error('database is locked')}))).toMatch(language==='fr' ? /occupée/ : /busy/);
});
it.each(['fr', 'en'] as const)('does not expose secrets in %s', (language) => {
  setAppLanguage(language);
  for (const message of ['HTTP 500 http://example.test/live/user/supersecret/42.ts', 'password=supersecret', 'Authorization: Bearer supersecret', 'xtream://user:supersecret', '{"password":"supersecret"}', "{'access_token':'supersecret'}", 'rtsp://user:supersecret@example.test/live']) {
    expect(safeErrorMessage(new Error(message))).not.toMatch(/supersecret|example\.test/);
  }
  expect(safeErrorMessage(new Error('Failure\nprivate stack trace'))).toBe('Failure');
  expect(safeErrorMessage(new Error('x'.repeat(400)))).toHaveLength(240);
});

it('shows the app’s own fixed errors in the user’s language', () => {
  setAppLanguage('fr');
  expect(safeErrorMessage(new Error('Playlist exceeds 25 MB'))).toBe('La playlist dépasse 25 Mo.');
  expect(safeErrorMessage(new Error('PIN must contain 4–8 digits'))).toBe('Le code PIN doit contenir 4 à 8 chiffres.');
  setAppLanguage('en');
  expect(safeErrorMessage(new Error('Invalid UTF-8 playlist'))).toBe('The playlist file is badly encoded or incomplete.');
});
