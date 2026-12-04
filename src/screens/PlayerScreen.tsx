import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import * as ScreenOrientation from 'expo-screen-orientation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Platform, StyleSheet, View } from 'react-native';
import { Text } from '../components/NexusText';
import { NativeLiveSurface, VlcLiveSurface } from '../components/LivePlaybackSurface';
import { LiveWatchLayout } from '../components/LiveWatchLayout';
import { LiveStationSheet } from '../components/LiveCatalogUI';
import { Screen } from '../components/Screen';
import { ActionButton } from '../components/NexusUI';
import { SQLiteChannelRepository } from '../repositories/SQLiteChannelRepository';
import { staleLiveCatalog } from '../repositories/LiveCatalogRepository';
import { EpgRepository } from '../repositories/EpgRepository';
import { MAX_LIVE_RECONNECT_ATTEMPTS } from '../services/liveReconnect';
import { resolveXtreamChannelCandidates } from '../services/xtreamImportService';
import { alternateEngine, engineOrder, playbackPreferenceKey, type PlaybackEngine } from '../services/playbackStrategy';
import { playbackRuntimePlatform } from '../services/runtimeDevice';
import { livePlayerTitle } from '../services/livePlayerPresentation';
import { bestLiveVariant, buildLiveCatalog, classificationEvidence, type LiveStation, type LiveVariant } from '../services/liveCatalog';
import { preferences } from '../storage/preferences';
import { translate, useI18n } from '../i18n';
import { colors } from '../theme/tokens';
import type { Channel, EpgProgramme } from '../types/domain';
import { experience } from '../storage/experience';
import { PlaybackTrackPanel, type PlaybackTrackOptions } from '../components/PlaybackTrackOptions';
import { useViewingConnection } from '../hooks/useViewingConnection';
import { liveCatalogPreferences } from '../storage/liveCatalogPreferences';
import { aggregationRepository } from '../repositories/AggregationRepository';
import { useCatalogPlaybackAccess } from '../hooks/useCatalogPlaybackAccess';
import { LiveChannelPanel, LiveZapBanner } from '../components/LiveZapping';
import { zapNeighbour, zapScope } from '../services/liveSchedule';

const repository = new SQLiteChannelRepository();
const epgRepository = new EpgRepository();
const runtimePlatform = playbackRuntimePlatform();
/** Zapping waits this long after the last key press before tuning, so the remote can skip channels. */
export const ZAP_SETTLE_MS = 700;
/** How long the channel banner stays after a zap. */
export const ZAP_BANNER_MS = 4_000;
type AdjacentChannels = { previous: Channel | null; next: Channel | null };

function stationFromChannel(channel: Channel) {
  return buildLiveCatalog([{ ...channel, sourceName: translate('Votre source', 'Your source'), categoryName: '' }], liveCatalogPreferences.read())[0]!;
}

export function PlayerScreen() {
  const { language, tx } = useI18n();
  const router = useRouter();
  const { channelId } = useLocalSearchParams<{ channelId: string }>();
  const [channel, setChannel] = useState<Channel | null>(null);
  const parentalBlocked=useCatalogPlaybackAccess('channel',channel?.id??channelId);
  const [channelVariants, setChannelVariants] = useState<Channel[]>([]);
  const [variantIndex, setVariantIndex] = useState(0);
  const [liveEngine, setLiveEngine] = useState<PlaybackEngine>('native');
  const [engineFallbackUsed, setEngineFallbackUsed] = useState(false);
  const [adjacent, setAdjacent] = useState<AdjacentChannels>({ previous: null, next: null });
  const [error, setError] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const switchingRef = useRef(false);
  const loadRequest = useRef(0);
  const [retryGeneration, setRetryGeneration] = useState(0);
  const [retryAttempt, setRetryAttempt] = useState(0);
  const [epg, setEpg] = useState<{ id: string; items: EpgProgramme[] }>({ id: '', items: [] });
  const [relatedState, setRelatedState] = useState<{ id: string; items: LiveStation[] }>({ id: '', items: [] });
  // A TV watches full screen at once; a phone opens the player with its information below.
  const [fullscreen, setFullscreen] = useState(Platform.isTV);
  const [behindLive, setBehindLive] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [banner, setBanner] = useState<LiveStation | null>(null);
  const [bannerFor, setBannerFor] = useState('');
  const pendingZap = useRef<LiveStation | null>(null);
  const zapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const zapRequest = useRef(0);
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(false);
  const [showVersions, setShowVersions] = useState(false);
  const [favoriteBusy, setFavoriteBusy] = useState(false);
  const [favoriteOverrides, setFavoriteOverrides] = useState<Map<string, boolean>>(() => new Map());
  const favoriteLock = useRef(false);
  const [playbackProblem, setPlaybackProblem] = useState(false);
  const [trackOptions, setTrackOptions] = useState<PlaybackTrackOptions | null>(null);
  const viewing = useRef({ id: '', last: -1, seconds: 0 });
  const connection = useViewingConnection(experience.get().dataMode);
  const viewingStationId = useMemo(() => channel ? staleLiveCatalog()?.stations.find((station) => station.variants.some((variant) => variant.id === channel.id))?.id ?? stationFromChannel(channel).id : '', [channel]);
  const onViewed = useCallback((seconds: number) => {
    if (!viewingStationId) return;
    const id = viewingStationId;
    if (viewing.current.id !== id) viewing.current = { id, last: seconds, seconds: 0 };
    const delta = seconds - viewing.current.last;
    if (delta > 0 && delta <= 3) viewing.current.seconds += delta;
    viewing.current.last = seconds;
    if (viewing.current.seconds >= 30) { experience.record(id, viewing.current.seconds); viewing.current.seconds = 0; }
  }, [viewingStationId]);

  // Serialize rotation requests and restore the app's original orientation policy.
  const rotation = useRef(Promise.resolve());
  const previousLock = useRef<Promise<ScreenOrientation.OrientationLock> | null>(null);
  useEffect(() => {
    if (Platform.isTV || !fullscreen && !previousLock.current) return;
    previousLock.current ??= Promise.resolve().then(() => ScreenOrientation.getOrientationLockAsync()).catch(() => ScreenOrientation.OrientationLock.DEFAULT);
    const original = previousLock.current;
    rotation.current = rotation.current.catch(() => undefined).then(async () => {
      if (fullscreen) await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE);
      else await ScreenOrientation.lockAsync(await original);
    }).catch(() => undefined);
  }, [fullscreen]);
  useEffect(() => () => {
    const original = previousLock.current;
    if (Platform.isTV || !original) return;
    void rotation.current.catch(() => undefined).then(async () => ScreenOrientation.lockAsync(await original)).catch(() => undefined);
  }, []);
  useEffect(() => {
    // On a phone Back leaves full screen first; on a TV the player is full screen and Back leaves it.
    if (!fullscreen || Platform.isTV) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { setFullscreen(false); return true; });
    return () => subscription.remove();
  }, [fullscreen]);
  useEffect(() => {
    if (!panelOpen) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { setPanelOpen(false); return true; });
    return () => subscription.remove();
  }, [panelOpen]);
  useEffect(() => {
    if (!banner) return;
    const timer = setTimeout(() => setBanner(null), ZAP_BANNER_MS);
    return () => clearTimeout(timer);
  }, [banner]);
  useEffect(() => () => { if (zapTimer.current) clearTimeout(zapTimer.current); }, []);

  const configureVariants = useCallback((variants: Channel[]) => {
    if (!variants.length) throw new Error(translate('Aucun flux disponible.', 'No stream available.'));
    const initial = variants[0]!;
    const key = playbackPreferenceKey(initial.streamUrl, 'live', runtimePlatform);
    const engine = engineOrder(initial.streamUrl, 'live', preferences.getPlaybackEngine(key), runtimePlatform)[0]!;
    const ts = engine === 'vlc' ? variants.find((item) => /\.ts(?:[?#]|$)/i.test(item.streamUrl)) : undefined;
    const ordered = ts ? [ts, ...variants.filter((item) => item !== ts)] : variants;
    setChannelVariants(ordered); setVariantIndex(0); setLiveEngine(engine); setEngineFallbackUsed(false);
    setChannel(ordered[0]!); setPaused(false); setBehindLive(false); setPlaybackProblem(false); setRetryAttempt(0); setRetryGeneration(0);
    setAdjacent({ previous: null, next: null });
  }, []);
  const openChannel = useCallback(async (id: string) => {
    const request = ++loadRequest.current;
    if (!await aggregationRepository.canPlay('channel', id)) throw new Error(translate('Contenu protégé. Déverrouillez le contrôle parental dans les réglages.', 'Protected content. Unlock parental controls in Settings.'));
    const found = await repository.findById(id);
    if (!found) throw new Error(translate('Chaîne introuvable.', 'Channel not found.'));
    const resolved = await resolveXtreamChannelCandidates(found);
    if (request !== loadRequest.current) return;
    configureVariants(resolved);
    preferences.setLastPlayingChannel(found.id);
    void repository.markWatched(found.id).catch(() => undefined);
  }, [configureVariants]);
  const cancelOpen = useCallback(() => { loadRequest.current++; }, []);
  useEffect(() => {
    let active = true;
    if (channelId) void openChannel(channelId).catch(() => { if (active) setError(translate('Lecture impossible. Réessayez depuis le catalogue.', 'Unable to play. Try again from the catalog.')); });
    return () => { active = false; cancelOpen(); };
  }, [cancelOpen, channelId, openChannel]);

  useEffect(() => {
    if (!channel) return;
    let active = true;
    void Promise.all([repository.findAdjacent(channel.id, 'previous'), repository.findAdjacent(channel.id, 'next')])
      .then(([previous, next]) => { if (active) setAdjacent({ previous, next }); }).catch(() => undefined);
    const refreshEpg = () => void epgRepository.nowNext(channel.playlistId, channel.tvgId, channel.tvgName, channel.name)
      .then((items) => { if (active) setEpg({ id: channel.id, items }); }).catch(() => undefined);
    refreshEpg();
    const interval = setInterval(refreshEpg, 30_000);
    const catalog = staleLiveCatalog();
    const station = catalog?.stations.find((item) => item.variants.some((variant) => variant.id === channel.id));
    if (catalog && station) {
      const items = catalog.stations.filter((item) => item.id !== station.id && (station.network ? item.network === station.network : item.theme === station.theme && (!station.country || item.country === station.country))).slice(0, 8);
      void Promise.resolve().then(() => { if (active) setRelatedState({ id: channel.id, items }); });
    } else {
      void repository.listByPlaylist(channel.playlistId, { categoryId: channel.categoryId ?? undefined, limit: 16 }).then((channels) => {
        const items = buildLiveCatalog(channels.filter((item) => item.id !== channel.id).map((item) => ({ ...item, sourceName: '', categoryName: '' }))).slice(0, 8);
        if (active) setRelatedState({ id: channel.id, items });
      }).catch(() => undefined);
    }
    return () => { active = false; clearInterval(interval); };
  }, [channel]);

  const switchTo = useCallback(async (id: string) => {
    if (switchingRef.current) return;
    switchingRef.current = true; setSwitching(true); setError(null); setShowVersions(false);
    try { await openChannel(id); }
    catch { setError(tx('Changement de chaîne impossible. Votre direct reste ouvert.', 'Unable to change channel. Your current stream remains open.')); }
    finally { switchingRef.current = false; setSwitching(false); }
  }, [openChannel, tx]);
  const changeChannel = useCallback(async (direction: 'previous' | 'next') => {
    if (!channel || switchingRef.current) return;
    try { const found = adjacent[direction] ?? await repository.findAdjacent(channel.id, direction); if (found) await switchTo(found.id); }
    catch { setError(tx('Changement de chaîne impossible.', 'Unable to change channel.')); }
  }, [adjacent, channel, switchTo, tx]);
  const retryAutomatically = useCallback(() => {
    const next = variantIndex + 1;
    if (next < channelVariants.length) { setVariantIndex(next); setChannel(channelVariants[next]!); setRetryAttempt(0); }
    else setRetryAttempt((value) => Math.min(value + 1, MAX_LIVE_RECONNECT_ATTEMPTS));
    setRetryGeneration((value) => value + 1);
  }, [channelVariants, variantIndex]);
  const retryManually = useCallback(() => { setRetryAttempt(0); setPlaybackProblem(false); setRetryGeneration((value) => value + 1); }, []);
  const markRecovered = useCallback(() => {
    if (channel) liveCatalogPreferences.recordPlayback(channel.id, true);
    setRetryAttempt((value) => value === 0 ? value : 0);
    if (channel) preferences.setPlaybackEngine(playbackPreferenceKey(channel.streamUrl, 'live', runtimePlatform), liveEngine);
  }, [channel, liveEngine]);
  const handleEngineFailure = useCallback(() => {
    if (channel) liveCatalogPreferences.recordPlayback(channel.id, false);
    const next = variantIndex + 1;
    if (next < channelVariants.length) { setVariantIndex(next); setChannel(channelVariants[next]!); setRetryGeneration((value) => value + 1); return; }
    if (!engineFallbackUsed && channel && engineOrder(channel.streamUrl, 'live', null, runtimePlatform).length > 1) {
      setEngineFallbackUsed(true); setLiveEngine((engine) => alternateEngine(engine)); setRetryGeneration((value) => value + 1);
    }
  }, [channel, channelVariants, engineFallbackUsed, variantIndex]);
  const currentStation = useMemo(() => {
    if (!channel) return null;
    const station = staleLiveCatalog()?.stations.find((item) => item.variants.some((variant) => variant.id === channel.id)) ?? stationFromChannel(channel);
    const variants = station.variants.map((variant) => ({ ...variant, isFavorite: favoriteOverrides.get(variant.id) ?? (variant.id === channel.id ? channel.isFavorite : variant.isFavorite) }));
    const current = station.variants.find(variant => variant.id === channel.id) ?? station.variants[0]!;
    const name = classificationEvidence(current, 'name').origin === 'personal' ? station.name : livePlayerTitle(channel, language);
    return { ...station, name, variants, isFavorite: variants.some((variant) => variant.isFavorite) };
  }, [channel, favoriteOverrides, language]);
  // Show the banner each time the channel changes (and when the player opens).
  if (currentStation && currentStation.id !== bannerFor) { setBannerFor(currentStation.id); setBanner(currentStation); }
  const zapping = useMemo(() => {
    const stations = staleLiveCatalog()?.stations;
    return currentStation && stations?.length ? zapScope(stations, currentStation) : null;
  }, [currentStation]);
  const zapStations = useMemo(() => zapping?.stations ?? [], [zapping]);
  const playStation = useCallback((station: LiveStation) => {
    const id = bestLiveVariant(station, preferences.getPreferredLanguages(), connection.mode, liveCatalogPreferences.health()).id;
    const request = ++zapRequest.current;
    switchingRef.current = true; setSwitching(true); setError(null); setShowVersions(false);
    void openChannel(id)
      .catch(() => { if (request === zapRequest.current) setError(tx('Changement de chaîne impossible. Votre direct reste ouvert.', 'Unable to change channel. Your current stream remains open.')); })
      .finally(() => { if (request === zapRequest.current) { switchingRef.current = false; setSwitching(false); } });
  }, [connection.mode, openChannel, tx]);
  const zap = useCallback((step: number) => {
    if (!currentStation) return;
    if (zapStations.length < 2) { void changeChannel(step > 0 ? 'next' : 'previous'); return; }
    const target = zapNeighbour(zapStations, pendingZap.current?.id ?? currentStation.id, step);
    if (!target) return;
    // The banner names the channel at once; tuning waits until the keys stop.
    pendingZap.current = target; setBanner(target);
    if (zapTimer.current) clearTimeout(zapTimer.current);
    const from = currentStation.id;
    zapTimer.current = setTimeout(() => {
      zapTimer.current = null;
      const station = pendingZap.current; pendingZap.current = null;
      if (station && station.id !== from) playStation(station);
    }, ZAP_SETTLE_MS);
  }, [changeChannel, currentStation, playStation, zapStations]);
  const pickFromPanel = (station: LiveStation) => { setPanelOpen(false); if (station.id !== currentStation?.id) playStation(station); };
  const goLive = () => { setBehindLive(false); setPaused(false); setRetryGeneration((value) => value + 1); };
  const togglePause = () => { if (!paused) setBehindLive(true); setPaused(!paused); };
  const panelTitle = zapping?.kind === 'favorites' ? tx('Mes favoris', 'My favorites') : zapping?.kind === 'folder' ? zapping.folder! : tx('Toutes les chaînes', 'All channels');
  const bannerPosition = banner ? zapStations.findIndex((station) => station.id === banner.id) + 1 : 0;
  const toggleFavorite = useCallback(async () => {
    if (!channel || !currentStation || favoriteLock.current) return;
    favoriteLock.current = true; setFavoriteBusy(true);
    const favorite = !currentStation.isFavorite;
    const ids = currentStation.variants.map((variant) => variant.id);
    try {
      await repository.setFavorites(ids, favorite);
      setFavoriteOverrides((value) => { const next = new Map(value); for (const id of ids) next.set(id, favorite); return next; });
      setChannel((value) => value?.id === channel.id ? { ...value, isFavorite: favorite } : value);
    } catch { setError(tx('Impossible de modifier les favoris.', 'Unable to update favorites.')); }
    finally { favoriteLock.current = false; setFavoriteBusy(false); }
  }, [channel, currentStation, tx]);
  const goBack = () => { if (router.canGoBack()) router.back(); else router.replace('/(tabs)/live'); };
  const playRelated = (station: LiveStation) => void switchTo(bestLiveVariant(station, preferences.getPreferredLanguages(), connection.mode, liveCatalogPreferences.health()).id);
  const playVersion = (variant: LiveVariant) => void switchTo(variant.id);

  if (!channel) return <Screen><Stack.Screen options={{ headerShown: false }} /><View style={styles.loading}>{!error && <ActivityIndicator color={colors.accent} size="large" />}<Text style={styles.loadingText}>{error ?? tx('Préparation de votre direct…', 'Preparing your live TV…')}</Text><ActionButton label={tx('Retour au catalogue', 'Back to catalog')} variant="secondary" onPress={goBack} /></View></Screen>;
  if(parentalBlocked)return <Screen><Text style={styles.loadingText}>{tx('Contenu protégé. Déverrouillez le contrôle parental dans les réglages.','Protected content. Unlock parental controls in Settings.')}</Text><ActionButton label={tx('Retour au catalogue','Back to catalog')} onPress={goBack}/></Screen>;
  const surfaceProps = { channel, paused, muted, retryAttempt, onAutomaticRetry: retryAutomatically, onRetry: retryManually, onEngineFailure: handleEngineFailure, onEngineReady: markRecovered, onProblem: setPlaybackProblem, onTracks: setTrackOptions, onViewed };
  return <>
    <LiveWatchLayout displayTitle={currentStation?.name} channel={{ ...channel, isFavorite: currentStation?.isFavorite ?? channel.isFavorite }} fullscreen={fullscreen} paused={paused} muted={muted} switching={switching} favoriteBusy={favoriteBusy} error={error} playbackProblem={playbackProblem}
      programmes={epg.id === channel.id ? epg.items : []} related={relatedState.id === channel.id ? relatedState.items : []}
      onBack={goBack} onFullscreen={() => { setShowVersions(false); setFullscreen((value) => !value); }} onPause={togglePause} onMute={() => setMuted((value) => !value)} onFavorite={() => void toggleFavorite()} onVersions={() => setShowVersions(true)} onRelated={playRelated} onPrevious={() => zap(-1)} onNext={() => zap(1)}
      behindLive={behindLive} onLive={goLive} onZap={zap} onChannels={zapStations.length > 1 ? () => setPanelOpen(true) : undefined} chromeSuppressed={panelOpen}
      overlay={fullscreen ? <>
        {banner && !panelOpen && <LiveZapBanner position={bannerPosition} station={banner} total={zapStations.length} />}
        {panelOpen && currentStation && <LiveChannelPanel currentId={currentStation.id} onPlay={pickFromPanel} stations={zapStations} title={panelTitle} />}
      </> : null}>
      {liveEngine === 'native' ? <NativeLiveSurface key={`native:${channel.id}:${retryGeneration}`} {...surfaceProps} /> : <VlcLiveSurface key={`vlc:${channel.id}:${retryGeneration}`} {...surfaceProps} />}
    </LiveWatchLayout>
    {showVersions && currentStation && <LiveStationSheet station={currentStation} preferredLanguages={preferences.getPreferredLanguages()} qualityMode={connection.mode} onClose={() => setShowVersions(false)} onPlay={playVersion} onFavorite={toggleFavorite} trackOptions={<PlaybackTrackPanel options={trackOptions} />} />}
  </>;
}

const styles = StyleSheet.create({ loading: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 18 }, loadingText: { color: colors.textMuted, fontSize: 16, textAlign: 'center' } });
