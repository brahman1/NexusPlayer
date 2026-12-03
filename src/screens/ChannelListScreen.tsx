import { useLocalSearchParams } from 'expo-router';
import { LiveCatalogScreen } from './LiveCatalogScreen';

export function ChannelListScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <LiveCatalogScreen playlistId={id} />;
}
