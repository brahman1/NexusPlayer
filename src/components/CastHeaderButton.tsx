import { CastButton, castSupported } from '../platform/cast';
import { useI18n } from '../i18n';
import { colors, layout } from '../theme/tokens';

function CastHeaderButton() {
  const { tx } = useI18n();
  // The system button: it shows itself only when a Chromecast is on the network, and opens the list of them.
  return <CastButton style={{ width: layout.touchTarget, height: layout.touchTarget }} tintColor={colors.text} accessibilityLabel={tx('Diffuser sur un téléviseur', 'Cast to a TV')} />;
}

/** For a player screen's header: the Cast button on phones and tablets, nothing where casting is unavailable. */
export const castHeaderRight = castSupported ? () => <CastHeaderButton /> : undefined;

export { CastHeaderButton };
