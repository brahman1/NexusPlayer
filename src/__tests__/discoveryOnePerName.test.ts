import { onePerName } from '../repositories/DiscoveryRepository';

it('names each favorite channel once, whatever its case and spaces', () => {
  const channels = [{ id: 'a', name: 'beIN Sports 1' }, { id: 'b', name: ' bein  sports 1' }, { id: 'c', name: 'TF1' }];
  expect(onePerName(channels).map((item) => item.id)).toEqual(['a', 'c']);
});
