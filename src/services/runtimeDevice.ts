import { Platform } from 'react-native';

type AndroidRuntimeConstants = {
  Brand?: string;
  Fingerprint?: string;
  Manufacturer?: string;
  Model?: string;
};

export function isAndroidEmulatorSignature(values: (string | undefined)[]) {
  const signature = values.filter(Boolean).join(' ').toLowerCase();
  return /(generic|emulator|sdk_gphone|goldfish|ranchu)/.test(signature);
}

export function vlcDecoderOptions() {
  if (Platform.OS !== 'android') return [];
  const constants = Platform.constants as unknown as AndroidRuntimeConstants;
  const emulator = isAndroidEmulatorSignature([
    constants.Brand,
    constants.Fingerprint,
    constants.Manufacturer,
    constants.Model,
  ]);

  // Android emulators often expose a MediaCodec decoder that accepts the
  // stream but never renders frames. Real devices keep hardware decoding.
  return emulator ? ['--avcodec-hw=none'] : [];
}

export function playbackRuntimePlatform() {
  if (Platform.OS !== 'android') return Platform.OS;
  const constants = Platform.constants as unknown as AndroidRuntimeConstants;
  return isAndroidEmulatorSignature([
    constants.Brand,
    constants.Fingerprint,
    constants.Manufacturer,
    constants.Model,
  ]) ? 'android-emulator' : Platform.OS;
}
