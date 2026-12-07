import { refreshStepText } from '../services/importActivity';

const fr = (text: string) => text;

it('says which step a refresh is at', () => {
  expect(refreshStepText('Mon abonnement', { stage: 'download' }, fr)).toBe('Actualisation de « Mon abonnement » : téléchargement des listes…');
  expect(refreshStepText('Mon abonnement', { stage: 'episodes', done: 12, total: 40 }, fr)).toBe('Actualisation de « Mon abonnement » : séries relues 12 / 40…');
  expect(refreshStepText('Mon abonnement', { stage: 'saving' }, fr)).toBe('Actualisation de « Mon abonnement » : enregistrement du catalogue…');
});
