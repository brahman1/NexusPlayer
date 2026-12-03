import { fireEvent, render } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { EmptyState, StatusBanner } from '../components/NexusUI';
import { FocusableCard } from '../components/FocusableCard';
import { colors } from '../theme/tokens';

jest.mock('@expo/vector-icons/Ionicons', () => ({ __esModule: true, default: () => null }));

describe('Nexus UI states', () => {
  it('keeps D-pad focus visible even on a custom transparent card', async () => {
    const view = await render(<FocusableCard accessibilityLabel="Action" style={{ borderColor: 'transparent', backgroundColor: 'transparent' }} />);
    await fireEvent(view.getByLabelText('Action'), 'focus', {});
    expect(StyleSheet.flatten(view.getByLabelText('Action').props.style).borderColor).toBe(colors.focus);
    await fireEvent(view.getByLabelText('Action'), 'blur', {});
    expect(StyleSheet.flatten(view.getByLabelText('Action').props.style).borderColor).toBe('transparent');
    await view.unmount();
  });
  it('rend un état vide explicite', async () => {
    const view = await render(<EmptyState detail="Ajoutez une source autorisée." title="Aucun contenu" />);
    expect(view.getByText('Aucun contenu')).toBeTruthy();
    expect(view.getByText('Ajoutez une source autorisée.')).toBeTruthy();
  });

  it('annonce les erreurs de façon accessible', async () => {
    const view = await render(<StatusBanner kind="error" title="Connexion impossible" />);
    expect(view.getByText('Connexion impossible')).toBeTruthy();
  });
});
