import { useFocusEffect, useRouter } from 'expo-router';
import { useScreenSize } from '../theme/screen';
import { useCallback, useRef, useState } from 'react';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';
import { RevealProvider, useFocusReveal } from '../hooks/useFocusReveal';
import { LiveLogo } from '../components/LiveCatalogUI';
import { ChannelTile, MediaPoster } from '../components/MediaCards';
import { ActionButton, ContentRail, EmptyState, LoadingSkeleton, PageHeader } from '../components/NexusUI';
import { Screen } from '../components/Screen';
import { AppBar, ListRow, Segmented } from '../components/ui';
import { DiscoveryRepository } from '../repositories/DiscoveryRepository';
import { layout, spacing } from '../theme/tokens';
import { useI18n } from '../i18n';
import type { Channel, Movie, Series } from '../types/domain';
import { subscribeCatalogInvalidation } from '../services/catalogInvalidation';

const repository = new DiscoveryRepository();
type Shelf = 'channels' | 'movies' | 'series';

/**
 * Favourite channels, movies and series. A phone shows one kind at a time (Chaînes / Films / Séries):
 * channels as a list, posters as a grid. TVs and tablets keep the three rows.
 */
export function MyListScreen() {
  const { tx } = useI18n();
  const router = useRouter();
  const [channels, setChannels] = useState<Channel[]>([]);
  const [movies, setMovies] = useState<Movie[]>([]);
  const [series, setSeries] = useState<Series[]>([]);
  const [loading, setLoading] = useState(true);
  const [shelf, setShelf] = useState<Shelf | null>(null);
  useFocusEffect(useCallback(() => {
    let active = true;
    let request = 0;
    const refresh = () => {
      const current = ++request;
      void Promise.all([repository.favoriteChannels(200), repository.favoriteMovies(), repository.favoriteSeries()])
        .then(([live, films, shows]) => { if (active && current === request) { setChannels(live); setMovies(films); setSeries(shows); } })
        .catch(() => undefined)
        .finally(() => { if (active && current === request) setLoading(false); });
    };
    refresh();
    const unsubscribe = subscribeCatalogInvalidation(refresh);
    return () => { active = false; unsubscribe(); };
  }, []));
  const empty = channels.length + movies.length + series.length === 0;
  const { compact, gutter, width } = useScreenSize();
  const posterWidth = Platform.isTV ? layout.tvCard.small : compact ? 132 : 168;
  const scroll = useRef<ScrollView>(null);
  const { anchor, reveal } = useFocusReveal(scroll);
  const play = (channel: Channel) => router.push({ pathname: '/player/[channelId]', params: { channelId: channel.id } });
  const open = (kind: 'movie' | 'series', id: string) => router.push({ pathname: '/media/[kind]/[id]', params: { kind, id } });
  // The first kind that has something, until the viewer picks one.
  const shown: Shelf = shelf ?? (channels.length ? 'channels' : movies.length ? 'movies' : series.length ? 'series' : 'channels');
  const columns = Math.max(2, Math.floor((width - 2 * gutter + spacing.md) / (posterWidth + spacing.md)));
  const gridWidth = Math.floor((width - 2 * gutter - spacing.md * (columns - 1)) / columns);
  const emptyState = <EmptyState action={<ActionButton autoFocus icon="film-outline" label={tx('Découvrir les films', 'Browse movies')} onPress={() => router.navigate({ pathname: '/(tabs)/explore', params: { kind: 'movie' } })} />} icon="bookmark-outline" title={tx('Votre liste est vide', 'Your list is empty')} detail={tx('Ajoutez un film ou une série avec « Ma liste », une chaîne avec ♥ dans le lecteur ou un appui long dans la liste.', 'Add a movie or series with “My list”, a channel with ♥ in the player or a long press in the list.')} />;

  if (compact) {
    const posters = shown === 'movies' ? movies : shown === 'series' ? series : [];
    return <Screen navigation>
      <AppBar title={tx('Ma liste', 'My list')} />
      {!loading && !empty && <View style={{ paddingHorizontal: gutter }}><Segmented onChange={setShelf} options={[
        { key: 'channels', label: tx(`Chaînes · ${channels.length}`, `Channels · ${channels.length}`) },
        { key: 'movies', label: tx(`Films · ${movies.length}`, `Movies · ${movies.length}`) },
        { key: 'series', label: tx(`Séries · ${series.length}`, `Series · ${series.length}`) },
      ]} testID="mylist-shelf" value={shown} /></View>}
      <ScrollView contentContainerStyle={[styles.phone, { paddingHorizontal: gutter }]}>
        {loading ? <LoadingSkeleton /> : empty ? emptyState
          : shown === 'channels' ? (channels.length ? channels.map((channel) => <ListRow key={channel.id} leading={<LiveLogo compact name={channel.name} uri={channel.logoUrl} />} onPress={() => play(channel)} subtitle={channel.quality ? channel.quality.toUpperCase() : null} title={channel.displayName || channel.name} />)
            : <EmptyState icon="heart-outline" title={tx('Aucune chaîne favorite', 'No favorite channels')} detail={tx('Un appui long sur une chaîne du Direct l’ajoute ici.', 'Long-press a channel in Live to add it here.')} />)
            : posters.length ? <View style={styles.grid}>{posters.map((item) => <MediaPoster focusKey={`mylist:${shown}:${item.id}`} imageUrl={item.posterUrl} key={item.id} meta={item.releaseYear ? String(item.releaseYear) : null} onPress={() => open(shown === 'movies' ? 'movie' : 'series', item.id)} title={item.name} width={gridWidth} />)}</View>
              : <EmptyState icon="bookmark-outline" title={shown === 'movies' ? tx('Aucun film dans votre liste', 'No movies in your list') : tx('Aucune série dans votre liste', 'No series in your list')} detail={tx('« Ma liste » sur une fiche l’ajoute ici.', '“My list” on a title page adds it here.')} />}
      </ScrollView>
    </Screen>;
  }

  return <Screen navigation><RevealProvider value={reveal}><ScrollView contentContainerStyle={[styles.container, { paddingHorizontal: gutter }]} ref={scroll}><View ref={anchor} />
    <PageHeader title={tx('Ma liste', 'My list')} subtitle={tx('Toutes vos chaînes, vos films et vos séries favoris.', 'All your favorite channels, movies and series.')} />
    {loading ? <LoadingSkeleton /> : empty ? emptyState : <>
      {channels.length > 0 && <ContentRail data={channels} keyExtractor={(x) => x.id} renderItem={({ item }) => <ChannelTile channel={item} onPress={() => play(item)} />} title={tx(`Chaînes · ${channels.length}`, `Channels · ${channels.length}`)} />}
      {movies.length > 0 && <ContentRail data={movies} keyExtractor={(x) => x.id} renderItem={({ item }) => <MediaPoster focusKey={`mylist:movie:${item.id}`} imageUrl={item.posterUrl} meta={item.releaseYear ? String(item.releaseYear) : null} onPress={() => open('movie', item.id)} title={item.name} width={posterWidth} />} title={tx(`Films · ${movies.length}`, `Movies · ${movies.length}`)} />}
      {series.length > 0 && <ContentRail data={series} keyExtractor={(x) => x.id} renderItem={({ item }) => <MediaPoster focusKey={`mylist:series:${item.id}`} imageUrl={item.posterUrl} meta={item.releaseYear ? String(item.releaseYear) : null} onPress={() => open('series', item.id)} title={item.name} width={posterWidth} />} title={tx(`Séries · ${series.length}`, `Series · ${series.length}`)} />}
    </>}
  </ScrollView></RevealProvider></Screen>;
}

const styles = StyleSheet.create({
  container: { gap: spacing.xl, paddingBottom: 96, paddingTop: Platform.isTV ? layout.tvSafeAreaVertical : spacing.md },
  phone: { gap: spacing.xs, paddingBottom: 96, paddingTop: spacing.md },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
});
