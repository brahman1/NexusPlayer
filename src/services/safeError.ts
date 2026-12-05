import { translate } from '../i18n';

// The app's own fixed errors, written in English in the code: shown in the user's language.
const KNOWN_ERRORS: readonly (readonly [RegExp, string, string])[] = [
  [/^Unsupported playlist encoding/, 'Encodage de la playlist non pris en charge. Enregistrez-la en UTF-8.', 'Unsupported playlist encoding. Save it as UTF-8.'],
  [/^(Invalid UTF-(8|16) playlist|Truncated playlist encoding)/, 'Le fichier de playlist est mal encodé ou incomplet.', 'The playlist file is badly encoded or incomplete.'],
  [/^Playlist exceeds 25 MB/, 'La playlist dépasse 25 Mo.', 'The playlist exceeds 25 MB.'],
  [/^Invalid PIN/, 'Code PIN incorrect.', 'Incorrect PIN.'],
  [/^PIN must contain/, 'Le code PIN doit contenir 4 à 8 chiffres.', 'The PIN must contain 4 to 8 digits.'],
  [/^Parental PIN already configured/, 'Un code PIN parental est déjà configuré.', 'A parental PIN is already set.'],
  [/^Unlock parental controls first/, 'Déverrouillez d’abord le contrôle parental.', 'Unlock parental controls first.'],
  [/^Catalog changed during aggregation/, 'Le catalogue a changé pendant l’opération. Réessayez.', 'The catalog changed during the operation. Try again.'],
];

export function safeErrorMessage(error: unknown) {
  const message = error instanceof Error ? error.message : '';
  if (!message) return translate('Une erreur inattendue est survenue.', 'An unexpected error occurred.');
  // Native wrappers put the actionable SQLite reason on a later line. Only
  // recognize fixed reasons; never echo SQL, bindings, paths or account data.
  const reasons = [message];
  let cause: unknown = error;
  for (let depth = 0; depth < 4; depth += 1) {
    if (!cause || typeof cause !== 'object' || !('cause' in cause)) break;
    cause = cause.cause;
    if (cause instanceof Error) reasons.push(cause.message);
  }
  const detail = reasons.join('\n');
  if (/database is locked|database table is locked|SQLITE_BUSY/i.test(detail)) return translate('La base locale est occupée. Attendez la fin de la synchronisation puis réessayez.', 'The local database is busy. Wait for synchronization to finish, then try again.');
  if (/database or disk is full|SQLITE_FULL/i.test(detail)) return translate('Espace de stockage insuffisant pour enregistrer le catalogue.', 'Not enough storage space to save the catalog.');
  if (/UNIQUE constraint failed/i.test(detail)) return translate('Conflit d’identifiants dans le catalogue. L’import a été annulé sans remplacer les données existantes.', 'Conflicting catalog identifiers. The import was canceled without replacing existing data.');
  if (/FOREIGN KEY constraint failed|NOT NULL constraint failed/i.test(detail)) return translate('Le catalogue contient une référence ou une donnée obligatoire invalide. L’import a été annulé.', 'The catalog contains an invalid reference or required field. The import was canceled.');
  // Native HTTP errors can contain credentials in paths, query strings, JSON,
  // user-info and stack traces. Never display or persist their raw payload.
  if (/\b[a-z][a-z\d+.-]*:\/\/|(?:username|password|passwd|authorization|access[_-]?token|api[_-]?key|secret|token)["']?\s*[=:]/i.test(message)) {
    return translate('La source a renvoyé une erreur. Vérifiez la connexion ou les identifiants, puis réessayez.', 'The source returned an error. Check the connection or credentials, then try again.');
  }
  const known = KNOWN_ERRORS.find(([pattern]) => pattern.test(message));
  if (known) return translate(known[1], known[2]);
  return message.split(/\r?\n/)[0]!.slice(0, 240);
}
