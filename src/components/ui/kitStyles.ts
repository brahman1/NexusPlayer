import { Platform } from 'react-native';
import { typography } from '../../theme/tokens';

/** The type scale of this device: TV sizes read at three metres, phone sizes kept tight. */
export const textScale = Platform.isTV ? typography.tv : typography.mobile;

/** Icon size inside round buttons and rows. */
export const iconSize = Platform.isTV ? 24 : 22;
