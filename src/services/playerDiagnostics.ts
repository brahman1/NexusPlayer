import { getAppLanguage, translate } from '../i18n';
import { describeSubscription, type SubscriptionStatus } from './subscriptionStatus';

export type PlaybackProblem = {
  title: string;
  detail: string;
};

export function explainPlaybackError(message?: string | null): PlaybackProblem {
  const normalized = message?.toLowerCase() ?? '';

  if (/\b(401|403)\b|unauthori[sz]ed|forbidden|access denied/.test(normalized)) {
    return {
      title: translate('Accès au flux refusé', 'Stream access denied'),
      detail: translate('La source a refusé cette chaîne. Actualisez la playlist ou vérifiez votre abonnement autorisé.', 'The source denied this channel. Refresh the playlist or check your authorized subscription.'),
    };
  }
  if (/\b404\b|not found|introuvable/.test(normalized)) {
    return {
      title: translate('Flux introuvable', 'Stream not found'),
      detail: translate('Cette adresse n’est plus disponible. Essayez une autre chaîne ou actualisez la source.', 'This address is no longer available. Try another channel or refresh the source.'),
    };
  }
  if (/timeout|timed out|délai|temps d’attente/.test(normalized)) {
    return {
      title: translate('Le serveur met trop de temps à répondre', 'The server is taking too long to respond'),
      detail: translate('Vérifiez la connexion, puis réessayez. Le catalogue local reste disponible.', 'Check your connection, then try again. The local catalog remains available.'),
    };
  }
  if (/codec|decoder|format|unsupported|not supported/.test(normalized)) {
    return {
      title: translate('Format vidéo non compatible', 'Unsupported video format'),
      detail: translate('Ce flux utilise un format que cet appareil ne sait pas décoder.', 'This stream uses a format this device cannot decode.'),
    };
  }
  if (/network|connection|dns|host|socket|offline|internet/.test(normalized)) {
    return {
      title: translate('Connexion au flux impossible', 'Unable to connect to stream'),
      detail: translate('Vérifiez le réseau de l’appareil et la disponibilité du serveur, puis réessayez.', 'Check the device network and server availability, then try again.'),
    };
  }
  return {
    title: translate('Lecture impossible', 'Playback failed'),
    detail: translate('Le flux n’a pas pu démarrer. Réessayez ou passez à une autre chaîne.', 'The stream could not start. Try again or switch to another channel.'),
  };
}

/**
 * The account itself stops every channel: expired or blocked. Screens all taken is not enough right
 * after a cut: the provider may still count the connection that just dropped, so other versions are tried.
 */
export function accountBlocksPlayback(account: SubscriptionStatus | null) {
  return Boolean(account && account.state !== 'active');
}

/**
 * Why a live channel did not start once every version was tried, in the viewer's words. `account` is
 * the provider's answer read just after the failure; null when the provider could not be reached.
 */
export function liveFailureReason(station: string, account: SubscriptionStatus | null, reachable: boolean, versionsTried: number, now = Date.now()): PlaybackProblem {
  if (!reachable) return {
    title: translate('Votre fournisseur ne répond pas', 'Your provider is not answering'),
    detail: translate('Vérifiez la connexion internet de l’appareil, puis réessayez. Si elle fonctionne, le serveur de votre fournisseur est peut-être en panne.', 'Check the device’s internet connection, then try again. If it works, your provider’s server may be down.'),
  };
  if (account && account.state === 'expired') return {
    title: translate('Votre abonnement a expiré', 'Your subscription has expired'),
    detail: describeSubscription(account, getAppLanguage(), now).text + translate('. Renouvelez-le auprès de votre fournisseur pour retrouver vos chaînes.', '. Renew it with your provider to get your channels back.'),
  };
  if (account && (account.state === 'suspended' || account.state === 'refused')) return {
    title: translate('Votre abonnement est bloqué', 'Your subscription is blocked'),
    detail: translate('Votre fournisseur refuse l’accès à cet abonnement. Contactez-le pour savoir pourquoi.', 'Your provider refuses access to this subscription. Contact them to find out why.'),
  };
  if (account?.maxConnections && account.activeConnections !== null && account.activeConnections >= account.maxConnections) {
    const screens = account.maxConnections;
    return {
      title: translate('Abonnement déjà utilisé sur un autre appareil', 'Subscription already in use on another device'),
      detail: screens > 1
        ? translate(`Il autorise ${screens} écrans à la fois. Arrêtez la lecture sur l’autre appareil, puis réessayez.`, `It allows ${screens} screens at a time. Stop playback on the other device, then try again.`)
        : translate(`Il autorise ${screens} écran à la fois. Arrêtez la lecture sur l’autre appareil, puis réessayez.`, `It allows ${screens} screen at a time. Stop playback on the other device, then try again.`),
    };
  }
  return {
    title: translate(`${station} ne répond pas`, `${station} is not responding`),
    detail: versionsTried > 1
      ? translate(`Ses ${versionsTried} versions sont en panne chez votre fournisseur. Essayez une autre chaîne : celle-ci revient souvent d’elle-même.`, `Its ${versionsTried} versions are down at your provider. Try another channel: this one often comes back on its own.`)
      : translate('Elle est en panne chez votre fournisseur. Essayez une autre chaîne : celle-ci revient souvent d’elle-même.', 'It is down at your provider. Try another channel: this one often comes back on its own.'),
  };
}
