import NetInfo from '@react-native-community/netinfo';
import { guideAllowedOn, guideNetworkAllowed } from '../services/guideNetwork';
import { experience } from '../storage/experience';

const wifi = { type: 'wifi', isConnected: true, details: { isConnectionExpensive: false } } as never;
const cellular = { type: 'cellular', isConnected: true, details: { isConnectionExpensive: true } } as never;
const hotspot = { type: 'wifi', isConnected: true, details: { isConnectionExpensive: true } } as never;

describe('the TV guide on a phone', () => {
  it('waits for Wi-Fi unless mobile data is allowed; a TV never waits', () => {
    expect(guideAllowedOn(wifi, false, false)).toBe(true);
    expect(guideAllowedOn(cellular, false, false)).toBe(false);
    // A phone's shared connection is metered too.
    expect(guideAllowedOn(hotspot, false, false)).toBe(false);
    expect(guideAllowedOn(cellular, false, true)).toBe(true);
    expect(guideAllowedOn(cellular, true, false)).toBe(true);
    expect(guideAllowedOn({ type: 'none', isConnected: false, details: null } as never, false, false)).toBe(false);
  });

  it('reads the connection and the viewer choice, Wi-Fi only by default', async () => {
    expect(experience.get().guideOnMobileData).toBe(false);
    (NetInfo.fetch as jest.Mock).mockResolvedValueOnce(cellular);
    await expect(guideNetworkAllowed()).resolves.toBe(false);
    experience.set({ guideOnMobileData: true });
    (NetInfo.fetch as jest.Mock).mockResolvedValueOnce(cellular);
    await expect(guideNetworkAllowed()).resolves.toBe(true);
  });
});
