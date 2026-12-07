import { act, render } from '@testing-library/react-native';
import { BackgroundActivityBar } from '../components/BackgroundActivityBar';
import { initializeAppLanguage } from '../i18n';
import { catalogOrganizing } from '../services/catalogOrganizing';
import { importActivity } from '../services/importActivity';

const progress = (stage: 'connecting' | 'live' | 'movies' | 'series' | 'done') => ({ stage, channels: 1200, movies: 300, series: 0 });

beforeAll(() => { initializeAppLanguage('fr'); });
afterEach(() => { importActivity.set(null); catalogOrganizing.set(false); });

describe('the background import line', () => {
  it('stays while the films and series of an import are classified, and goes with the classification', () => {
    importActivity.set(progress('series'));
    catalogOrganizing.set(true);
    importActivity.set(progress('done'));
    expect(importActivity.get()?.stage).toBe('organizing');
    // The add screen lets go of the import: the classification still runs.
    importActivity.end();
    expect(importActivity.get()?.stage).toBe('organizing');
    catalogOrganizing.set(false);
    expect(importActivity.get()).toBeNull();
  });

  it('goes at once when nothing is left to classify', () => {
    importActivity.set(progress('done'));
    expect(importActivity.get()).toBeNull();
  });

  it('goes when an import fails before live TV is in', () => {
    catalogOrganizing.set(true);
    importActivity.set(progress('live'));
    importActivity.end();
    expect(importActivity.get()).toBeNull();
  });

  it('keeps the classification of a source whose films came but whose series failed', () => {
    importActivity.set(progress('series'));
    catalogOrganizing.set(true);
    importActivity.end();
    expect(importActivity.get()?.stage).toBe('organizing');
  });

  it('is shown above the screens, then hidden', async () => {
    const view = await render(<BackgroundActivityBar />);
    expect(view.queryByTestId('background-activity')).toBeNull();
    await act(async () => { importActivity.set(progress('movies')); });
    expect(view.getByText('1 200 chaînes prêtes · films en cours d’ajout…')).toBeTruthy();
    await act(async () => { catalogOrganizing.set(true); importActivity.set(progress('done')); });
    expect(view.getByText('Chaînes prêtes · films et séries en cours de classement…')).toBeTruthy();
    await act(async () => { catalogOrganizing.set(false); });
    expect(view.queryByTestId('background-activity')).toBeNull();
  });
});
