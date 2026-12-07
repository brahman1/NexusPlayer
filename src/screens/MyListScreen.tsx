import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Platform, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { RevealProvider, useFocusReveal } from '../hooks/useFocusReveal';
import { ChannelTile, MediaPoster } from '../components/MediaCards';
import { ActionButton, ContentRail, EmptyState, LoadingSkeleton, PageHeader } from '../components/NexusUI';
import { Screen } from '../components/Screen';
import { SearchShortcut } from '../components/SearchShortcut';
import { DiscoveryRepository } from '../repositories/DiscoveryRepository';
import { layout, spacing } from '../theme/tokens';
import { useI18n } from '../i18n';
import type { Channel, Movie, Series } from '../types/domain';
import { subscribeCatalogInvalidation } from '../services/catalogInvalidation';
const repository = new DiscoveryRepository();
export function MyListScreen() {
  const { tx } = useI18n();
  const router = useRouter(); const [channels, setChannels] = useState<Channel[]>([]); const [movies, setMovies] = useState<Movie[]>([]); const [series, setSeries] = useState<Series[]>([]); const [loading, setLoading] = useState(true);
  useFocusEffect(useCallback(() => {let active=true;let request=0;const refresh=()=>{const current=++request;void Promise.all([repository.favoriteChannels(200),repository.favoriteMovies(),repository.favoriteSeries()]).then(([live,films,shows])=>{if(active&&current===request){setChannels(live);setMovies(films);setSeries(shows);}}).catch(()=>undefined).finally(()=>{if(active&&current===request)setLoading(false);});};refresh();const unsubscribe=subscribeCatalogInvalidation(refresh);return()=>{active=false;unsubscribe();};}, []));
  const empty = channels.length + movies.length + series.length === 0;
  const { width } = useWindowDimensions();
  const compact = !Platform.isTV && width < 600;
  const posterWidth = Platform.isTV ? layout.tvCard.small : compact ? 132 : 168;
  const scroll = useRef<ScrollView>(null);
  const { anchor, reveal } = useFocusReveal(scroll);
  return <Screen navigation><RevealProvider value={reveal}><ScrollView contentContainerStyle={[styles.container, { paddingHorizontal: compact ? layout.phoneGutter : spacing.xl }]} ref={scroll}><View ref={anchor} /><PageHeader eyebrow={tx('VOTRE SÉLECTION', 'YOUR SELECTION')} title={tx('Ma liste', 'My list')} subtitle={tx('Toutes vos chaînes, vos films et vos séries favoris.', 'All your favorite channels, movies and series.')} action={<SearchShortcut />} />{loading ? <LoadingSkeleton /> : empty ? <EmptyState action={<ActionButton autoFocus icon="film-outline" label={tx('Découvrir les films', 'Browse movies')} onPress={() => router.navigate('/(tabs)/movies')} />} icon="bookmark-outline" title={tx('Votre liste est vide', 'Your list is empty')} detail={tx('Ajoutez un film ou une série avec « Ma liste », une chaîne avec ♥ dans le lecteur ou un appui long dans la liste.', 'Add a movie or series with “My list”, a channel with ♥ in the player or a long press in the list.')} /> : <>{channels.length > 0 && <ContentRail data={channels} keyExtractor={(x) => x.id} renderItem={({ item }) => <ChannelTile channel={item} onPress={() => router.push({ pathname: '/player/[channelId]', params: { channelId: item.id } })} />} title={tx(`Chaînes · ${channels.length}`, `Channels · ${channels.length}`)} />}{movies.length > 0 && <ContentRail data={movies} keyExtractor={(x) => x.id} renderItem={({ item }) => <MediaPoster focusKey={`mylist:movie:${item.id}`} imageUrl={item.posterUrl} meta={item.releaseYear ? String(item.releaseYear) : null} onPress={() => router.push({ pathname: '/media/[kind]/[id]', params: { kind: 'movie', id: item.id } })} title={item.name} width={posterWidth} />} title={tx(`Films · ${movies.length}`, `Movies · ${movies.length}`)} />}{series.length > 0 && <ContentRail data={series} keyExtractor={(x) => x.id} renderItem={({ item }) => <MediaPoster focusKey={`mylist:series:${item.id}`} imageUrl={item.posterUrl} meta={item.releaseYear ? String(item.releaseYear) : null} onPress={() => router.push({ pathname: '/media/[kind]/[id]', params: { kind: 'series', id: item.id } })} title={item.name} width={posterWidth} />} title={tx(`Séries · ${series.length}`, `Series · ${series.length}`)} />}</>}</ScrollView></RevealProvider></Screen>;
}
const styles = StyleSheet.create({ container: { gap: spacing.xl, paddingBottom: 96, paddingTop: Platform.isTV ? layout.tvSafeAreaVertical : spacing.md } });
