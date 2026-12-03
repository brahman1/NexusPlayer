import { translate } from '../i18n';
import { safeErrorMessage } from './safeError';

export function describeSourceError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error ?? '');
  if (/App Transport Security|secure connection/i.test(message)) {
    return translate('iOS bloque les serveurs HTTP pour cette source. Utilisez une adresse HTTPS fournie par votre service ou mettez NexusPlayer à jour.', 'iOS blocks HTTP servers for this source. Use an HTTPS address provided by your service or update NexusPlayer.');
  }
  if (/Network request failed|fetch failed|could not connect|offline/i.test(message)) {
    return translate('Connexion au serveur impossible. Vérifiez l’adresse, le réseau et la disponibilité de la source.', 'Unable to connect to the server. Check the address, network and source availability.');
  }
  if (/abort/i.test(message)) return translate('Import annulé.', 'Import canceled.');
  return safeErrorMessage(error);
}
