import { programmeTitle } from '../services/programmeTitle';

it('shows a guide title without the provider’s « Live: » mark', () => {
  expect(programmeTitle('Live: Le journal de 13h')).toBe('Le journal de 13h');
  expect(programmeTitle('LIVE - Bayern Munich / Paderborn')).toBe('Bayern Munich / Paderborn');
  expect(programmeTitle('En direct : Téléfoot')).toBe('Téléfoot');
  expect(programmeTitle('Live is Life')).toBe('Live is Life');
  expect(programmeTitle('Live:')).toBe('Live:');
});
