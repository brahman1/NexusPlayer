import { isAndroidEmulatorSignature } from '../services/runtimeDevice';

describe('runtimeDevice', () => {
  it('detects the common Android emulator signatures', () => {
    expect(isAndroidEmulatorSignature(['google', 'google/sdk_gphone64_x86_64/generic', 'sdk_gphone64_x86_64'])).toBe(true);
    expect(isAndroidEmulatorSignature(['Android', 'goldfish', 'Emulator'])).toBe(true);
  });

  it('does not classify a physical TV as an emulator', () => {
    expect(isAndroidEmulatorSignature(['Sony', 'BRAVIA 4K GB', 'Sony/BRAVIA/BRAVIA'])).toBe(false);
  });
});
