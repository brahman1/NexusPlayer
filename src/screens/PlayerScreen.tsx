import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { CastStage } from '../components/CastStage';
import { castHeaderRight } from '../components/CastHeaderButton';
import { useCastSession } from '../platform/cast';
import { enterPlayerLandscape, restoreAppOrientation } from '../services/orientation';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Platform, StyleSheet, View } from 'react-native';
import { Text } from '../components/NexusText';
import { NativeLiveSurface, VlcLiveSurface } from '../components/LivePlaybackSurface';
import { LiveWatchLayout } from '../components/LiveWatchLayout';
import { LiveFamilySheet, LiveStationSheet } from '../components/LiveCatalogUI';
import { matchVersionText } from '../components/MatchCard';
import { familyKey, groupLiveFamilies, versionLabel, type LiveFamily } from '../services/liveFamilies';
import { matchShowing } from '../services/matchContext';
import { Screen } from '../components/Screen';
import { ActionButton } from '../components/NexusUI';
import { showToast } from '../components/Toast';
import { SQLiteChannelRepository } from '../repositories/SQLiteChannelRepository';
import { LiveCatalogRepository, staleLiveCatalog } from '../repositories/LiveCatalogRepository';
import { EpgRepository } from '../repositories/EpgRepository';
import { diagnoseXtreamAccount, resolveXtreamChannelCandidates } from '../services/xtreamImportService';
import { engineOrder, liveFormatOf, playbackPreferenceKey } from '../services/playbackStrategy';
import { initialLiveTuner, liveTuner, liveVersionLabel, nextLiveVersion, tunedChannel } from '../services/liveTuner';
import { playbackRuntimePlatform } from '../services/runtimeDevice';
import { livePlayerTitle } from '../services/livePlayerPresentation';
import { bestLiveVariant, buildLiveCatalog, classificationEvidence, type LiveStation, type LiveVariant } from '../services/liveCatalog';
import { preferences } from '../storage/preferences';
import { translate, useI18n } from '../i18n';
import { colors, typography } from '../theme/tokens';
import type { Channel, EpgProgramme } from '../types/domain';
import { experience } from '../storage/experience';
import { PictureFitPanel, PlaybackTrackPanel, type PictureFit, type PlaybackTrackOptions } from '../components/PlaybackTrackOptions';
import { useViewingConnection } from '../hooks/useViewingConnection';
import { liveCatalogPreferences } from '../storage/liveCatalogPreferences';
import { aggregationRepository } from '../repositories/AggregationRepository';
import { useCatalogPlaybackAccess } from '../hooks/useCatalogPlaybackAccess';
import { ChannelNumberEntry, LiveChannelPanel, LiveZapBanner } from '../components/LiveZapping';
import { CHANNEL_NUMBER_SETTLE_MS, typeChannelDigit } from '../services/channelNumberEntry';
import { emptyWatchTrail, followWatchTrail, type WatchTrail } from '../services/channelRecall';
import { keptZapScope, zapNeighbour, type ZapOrigin } from '../services/liveSchedule';
import { withoutDeadEvents } from '../services/sportEvents';
import { ZapBurst } from '../services/zapBurst';
import { CopyNotice } from '../components/CopyNotice';
import { LiveFailurePanel } from '../components/LiveFailurePanel';
import { accountBlocksPlayback, liveFailureReason, type PlaybackProblem } from '../services/playerDiagnostics';
import { perfMark } from '../services/perfMarkers';
import { LIVE_STALL_WINDOW_MS, recordLiveStall } from '../services/liveReconnect';
import { playbackPresence } from '../services/playbackPresence';

const textScale = Platform.isTV ? typography.tv : typography.mobile;

const repository = new SQLiteChannelRepository();
const epgRepository = new EpgRepository();
const runtimePlatform = playbackRuntimePlatform();
/** A run of channel presses ends this long after the last one; its last channel is tuned then. */
export const ZAP_SETTLE_MS = 700;
/** How long the channel banner stays after a zap. */
export const ZAP_BANNER_MS = 4_000;
/** Pause before a dead version hands over to the next one, so a flapping stream does not race through them. */
const LIVE_FAILOVER_DELAY_MS = 1_000;
const LIVE_CATALOG_DELAY_MS = 2_500;
type AdjacentChannels = { previous: Channel | null; next: Channel | null };

function stationFromChannel(channel: Channel) {
  return buildLiveCatalog([{ ...channel, sourceName: translate('Votre source', 'Your source'), categoryName: '' }], liveCatalogPreferences.read())[0]!;
}

export function PlayerScreen() {
  const { language, tx } = useI18n();
  // Background reads of movie details wait while a channel plays.
  useEffect(() => playbackPresence.begin(), []);
  const router = useRouter();
  const { channelId } = useLocalSearchParams<{ channelId: string }>();
  // The addresses of the channel being watched, the one playing and how far recovery went.
  const [tuner, tune] = useReducer(liveTuner, initialLiveTuner);
  const channel = tunedChannel(tuner);
  const parentalBlocked=useCatalogPlaybackAccess('channel',channel?.id??channelId);
  const [adjacent, setAdjacent] = useState<AdjacentChannels>({ previous: null, next: null });
  const [error, setError] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const switchingRef = useRef(false);
  const loadRequest = useRef(0);
  const [epg, setEpg] = useState<{ id: string; items: EpgProgramme[] }>({ id: '', items: [] });
  const [relatedState, setRelatedState] = useState<{ id: string; items: LiveStation[] }>({ id: '', items: [] });
  // A TV watches full screen at once; a phone opens the player with its information below.
  const [fullscreen, setFullscreen] = useState(Platform.isTV);
  const [behindLive, setBehindLive] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [banner, setBanner] = useState<LiveStation | null>(null);
  const [bannerFor, setBannerFor] = useState('');
  const [trail, setTrail] = useState<WatchTrail>(emptyWatchTrail);
  const [typedNumber, setTypedNumber] = useState('');
  const zapRequest = useRef(0);
  // From asking for a channel to its first picture: `pressedAt` is the remote key that started a zap.
  const tuning = useRef<{ at: number; attempts: number; pressedAt: number } | null>(null);
  const zapPressedAt = useRef(0);
  // Versions of the channel tried since one last played for a while: a dead version hands over to the
  // next one. `failoverTo`: the version a failover is opening (any other open starts the count again).
  const triedVersions = useRef<{ station: string; ids: Set<string> } | null>(null);
  const failoverTo = useRef<string | null>(null);
  // Freezes of the version playing (to give it up when it keeps freezing), when its picture last started,
  // and when the live first froze since it last played (to time the way back).
  const stalls = useRef<{ channel: string; at: number[] } | null>(null);
  const playingSince = useRef(0);
  const frozenSince = useRef<number | null>(null);
  const [reconnecting, setReconnecting] = useState(false);
  const [failover, setFailover] = useState<string | null>(null);
  // Every version failed: why, once the provider was asked (null meanwhile), for this version.
  const [gaveUp, setGaveUp] = useState<{ channel: string; problem: PlaybackProblem | null } | null>(null);
  const [paused, setPaused] = useState(false);
  const castSession = useCastSession();
  const [muted, setMuted] = useState(false);
  const [showVersions, setShowVersions] = useState(false);
  const [favoriteOverrides, setFavoriteOverrides] = useState<Map<string, boolean>>(() => new Map());
  const favoriteLock = useRef(false);
  const [playbackProblem, setPlaybackProblem] = useState(false);
  const [trackOptions, setTrackOptions] = useState<PlaybackTrackOptions | null>(null);
  const [pictureFit, setPictureFit] = useState<PictureFit>(() => preferences.getVideoContentFit());
  const choosePictureFit = useCallback((value: PictureFit) => { setPictureFit(value); preferences.setVideoContentFit(value); }, []);
  const viewing = useRef({ id: '', last: -1, seconds: 0 });
  const connection = useViewingConnection(experience.get().dataMode);
  // The live catalog groups the versions of each channel and orders zapping. Opened from search or the
  // home screen, the player may not have it yet: it is read once the picture had time to start.
  const [liveStations, setLiveStations] = useState(() => staleLiveCatalog()?.stations ?? null);
  useEffect(() => {
    if (liveStations) return;
    let active = true;
    const timer = setTimeout(() => {
      void new LiveCatalogRepository().load().then((catalog) => { if (active) setLiveStations(catalog.stations); }).catch(() => undefined);
    }, LIVE_CATALOG_DELAY_MS);
    return () => { active = false; clearTimeout(timer); };
  }, [liveStations]);
  const viewingStationId = useMemo(() => channel ? liveStations?.find((station) => station.variants.some((variant) => variant.id === channel.id))?.id ?? stationFromChannel(channel).id : '', [channel, liveStations]);
  const onViewed = useCallback((seconds: number) => {
    if (!viewingStationId) return;
    const id = viewingStationId;
    if (viewing.current.id !== id) viewing.current = { id, last: seconds, seconds: 0 };
    const delta = seconds - viewing.current.last;
    if (delta > 0 && delta <= 3) viewing.current.seconds += delta;
    viewing.current.last = seconds;
    if (viewing.current.seconds >= 30) { experience.record(id, viewing.current.seconds); viewing.current.seconds = 0; }
  }, [viewingStationId]);

  // Landscape in full screen; leaving it, or the player, puts a phone upright again.
  const turned = useRef(false);
  useEffect(() => {
    if (Platform.isTV || !fullscreen && !turned.current) return;
    turned.current = fullscreen;
    void (fullscreen ? enterPlayerLandscape() : restoreAppOrientation());
  }, [fullscreen]);
  useEffect(() => () => { if (!Platform.isTV) void restoreAppOrientation(); }, []);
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

  const configureVariants = useCallback((variants: Channel[], remembered: boolean) => {
    if (!variants.length) throw new Error(translate('Aucun flux disponible.', 'No stream available.'));
    const initial = variants[0]!;
    const key = playbackPreferenceKey(initial.streamUrl, 'live', runtimePlatform);
    const engine = engineOrder(initial.streamUrl, 'live', preferences.getPlaybackEngine(key), runtimePlatform)[0]!;
    tune({ type: 'open', candidates: variants, engine, ordered: remembered });
    frozenSince.current = null; playingSince.current = 0;
    setPaused(false); setBehindLive(false); setPlaybackProblem(false); setReconnecting(false);
    setAdjacent({ previous: null, next: null });
  }, []);
  const openChannel = useCallback(async (id: string) => {
    const request = ++loadRequest.current;
    if (failoverTo.current !== id) triedVersions.current = null;
    failoverTo.current = null;
    tuning.current = { at: Date.now(), attempts: 0, pressedAt: zapPressedAt.current };
    zapPressedAt.current = 0;
    if (!await aggregationRepository.canPlay('channel', id)) throw new Error(translate('Contenu protégé. Déverrouillez le contrôle parental dans les réglages.', 'Protected content. Unlock parental controls in Settings.'));
    const found = await repository.findById(id);
    if (!found) throw new Error(translate('Chaîne introuvable.', 'Channel not found.'));
    const resolved = await resolveXtreamChannelCandidates(found);
    if (request !== loadRequest.current) return;
    configureVariants(resolved, preferences.getLiveFormat(found.playlistId) !== null);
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
  const retryAutomatically = useCallback(() => tune({ type: 'reconnect' }), []);
  const retryManually = useCallback(() => { triedVersions.current = null; frozenSince.current = null; setGaveUp(null); setPlaybackProblem(false); setReconnecting(false); tune({ type: 'retry' }); }, []);
  const markRecovered = useCallback(() => {
    const tuned = tuning.current;
    if (tuned) {
      tuning.current = null;
      perfMark('first-frame', tuned.at, { attempts: tuned.attempts, ...(tuned.pressedAt ? { sincePress: Date.now() - tuned.pressedAt } : {}) }, 'live');
    }
    if (frozenSince.current !== null) { perfMark('stall-recovered', frozenSince.current, undefined, 'live'); frozenSince.current = null; }
    playingSince.current = Date.now();
    setReconnecting(false);
    if (channel) liveCatalogPreferences.recordPlayback(channel.id, true);
    tune({ type: 'ready' });
    if (channel) preferences.setPlaybackEngine(playbackPreferenceKey(channel.streamUrl, 'live', runtimePlatform), tuner.engine);
    // The format that played goes first next time with this provider: a wrong one costs up to ten seconds.
    const format = channel ? liveFormatOf(channel.streamUrl) : null;
    if (channel && format) preferences.setLiveFormat(channel.playlistId, format);
  }, [channel, tuner.engine]);
  const handleEngineFailure = useCallback(() => {
    if (tuning.current) tuning.current.attempts++;
    if (channel) liveCatalogPreferences.recordPlayback(channel.id, false);
    tune({ type: 'failure', canAlternate: Boolean(channel && engineOrder(channel.streamUrl, 'live', null, runtimePlatform).length > 1) });
  }, [channel]);
  const currentStation = useMemo(() => {
    if (!channel) return null;
    const station = liveStations?.find((item) => item.variants.some((variant) => variant.id === channel.id)) ?? stationFromChannel(channel);
    const variants = station.variants.map((variant) => ({ ...variant, isFavorite: favoriteOverrides.get(variant.id) ?? (variant.id === channel.id ? channel.isFavorite : variant.isFavorite) }));
    const current = station.variants.find(variant => variant.id === channel.id) ?? station.variants[0]!;
    const name = classificationEvidence(current, 'name').origin === 'personal' ? station.name : livePlayerTitle(channel, language);
    return { ...station, name, variants, isFavorite: variants.some((variant) => variant.isFavorite) };
  }, [channel, favoriteOverrides, language, liveStations]);
  // The channel's versions in other languages (beIN Sports 1 AR · FR · EN), then the other channels of the match
  // opened from « Matchs du jour »: one visible button, and the change stays in the player.
  const family = useMemo((): LiveFamily | null => {
    if (!currentStation || !liveStations) return null;
    const key = familyKey(currentStation);
    return groupLiveFamilies(liveStations.filter((station) => familyKey(station) === key)).find((item) => item.members.some((member) => member.id === currentStation.id)) ?? null;
  }, [currentStation, liveStations]);
  const match = currentStation ? matchShowing(currentStation.id) : null;
  const otherChannels = useMemo(() => !match ? [] : match.versions.filter((version) => version.station.id !== currentStation?.id && !family?.members.some((member) => member.id === version.station.id))
    .map((version) => ({ station: version.station, label: matchVersionText(version) })), [currentStation?.id, family, match]);
  const [showLanguages, setShowLanguages] = useState(false);
  const playingVariant = currentStation?.variants.find((variant) => variant.id === channel?.id);
  const languageLabel = currentStation && ((family?.members.length ?? 0) > 1 || otherChannels.length > 0)
    ? (playingVariant?.language ?? match?.versions.find((version) => version.station.id === currentStation.id)?.language ?? null)?.toUpperCase() ?? versionLabel(currentStation) : null;
  const pickVersion = useCallback((station: LiveStation) => bestLiveVariant(station, preferences.getPreferredLanguages(), connection.mode, liveCatalogPreferences.health()), [connection.mode]);
  // The versions of the station tried, the one playing included. A version that played for a while
  // before it failed starts the count again: the others may play by now. One that froze over and over
  // still counts, so two freezing versions never take turns for ever.
  const versionsTried = useCallback((station: string, current: string) => {
    const kept = triedVersions.current?.station === station ? triedVersions.current.ids : null;
    // Already counted: the same failure seen again (the screen changed while it shows), as it was.
    if (kept?.has(current)) return new Set(kept);
    const durable = playingSince.current > 0 && Date.now() - playingSince.current >= LIVE_STALL_WINDOW_MS;
    const ids = new Set(!durable && kept ? kept : []);
    ids.add(current);
    return ids;
  }, []);
  // The picture froze while it played: the same address opens again. A version that keeps freezing counts
  // as failed when the channel has something else to try (another address, the other engine, another
  // version), as for an error. With nothing else, the same address keeps opening: it played before.
  const handleStall = useCallback((frozenAt: number) => {
    if (!channel) return;
    const now = Date.now();
    const { history, failover } = recordLiveStall(stalls.current?.channel === channel.id ? stalls.current.at : [], now);
    const elsewhere = tuner.index + 1 < tuner.candidates.length
      || (!tuner.engineFallbackUsed && engineOrder(channel.streamUrl, 'live', null, runtimePlatform).length > 1)
      || Boolean(currentStation && nextLiveVersion(currentStation, versionsTried(currentStation.id, channel.id), pickVersion));
    const handOver = failover && elsewhere;
    stalls.current = handOver ? null : { channel: channel.id, at: history };
    if (frozenSince.current === null) frozenSince.current = frozenAt;
    // How long the picture played, since it last opened, before it froze.
    const played = frozenAt - (playingSince.current || frozenAt);
    perfMark('stall', now - played, { stalls: history.length, failover: handOver ? 1 : 0 }, 'live');
    setReconnecting(true);
    if (handOver) handleEngineFailure(); else tune({ type: 'retry' });
  }, [channel, currentStation, handleEngineFailure, pickVersion, tuner, versionsTried]);
  // The system paused the picture while the app is in front (another app took the sound): it stays
  // paused, behind live, as if the viewer had paused it.
  const pauseBySystem = useCallback(() => { setBehindLive(true); setPaused(true); }, []);
  // Back after a long time away: the same address opens again, at the live edge (not a freeze).
  const reopenLive = useCallback(() => tune({ type: 'retry' }), []);
  // Every address and engine of this version failed. The provider's account is read at once: expired,
  // blocked or every screen taken, no other version would play, so the reason shows without insisting.
  // Otherwise, after a second, the next version of the channel opens; with none left, the reason shows.
  useEffect(() => {
    if (!tuner.exhausted || !channel || !currentStation) return;
    const tried = versionsTried(currentStation.id, channel.id);
    triedVersions.current = { station: currentStation.id, ids: tried };
    const next = nextLiveVersion(currentStation, tried, pickVersion);
    let active = true;
    const giveUp = (problem: PlaybackProblem | null) => { if (active) setGaveUp({ channel: channel.id, problem }); };
    const diagnosis = diagnoseXtreamAccount(channel.playlistId);
    const delay = new Promise((resolve) => setTimeout(resolve, next ? LIVE_FAILOVER_DELAY_MS : 0));
    void delay.then(() => { if (!next) giveUp(null); });
    void Promise.all([diagnosis, delay]).then(([{ reachable, account }]) => {
      if (!active) return;
      const reason = liveFailureReason(currentStation.name, account, reachable, tried.size);
      if (!next || accountBlocksPlayback(account)) { giveUp(reason); return; }
      const failed = currentStation.variants.find((variant) => variant.id === channel.id);
      const from = [currentStation.name, failed ? liveVersionLabel(currentStation, failed) : null].filter(Boolean).join(' ');
      const to = liveVersionLabel(currentStation, next);
      setFailover(tx(`${from} indisponible, passage en ${to}`, `${from} unavailable, switching to ${to}`));
      failoverTo.current = next.id;
      void openChannel(next.id).catch(() => undefined);
    });
    return () => { active = false; };
  }, [channel, currentStation, openChannel, pickVersion, tuner.exhausted, tx, versionsTried]);
  useEffect(() => {
    if (!failover) return;
    const timer = setTimeout(() => setFailover(null), 6000);
    return () => clearTimeout(timer);
  }, [failover]);
  // Show the banner each time the channel changes (and when the player opens).
  // Keyed on the version, not the station: the catalog arriving late regroups the station without a new banner.
  if (currentStation && channel && channel.id !== bannerFor) { setBannerFor(channel.id); setBanner(currentStation); }
  // The channel watched before, for the recall gesture: the exact version that played comes back.
  const followed = currentStation && channel ? followWatchTrail(trail, { channelId: channel.id, versions: currentStation.variants.map((variant) => variant.id), name: currentStation.name }) : trail;
  if (followed !== trail) setTrail(followed);
  // The list zapping started from stays the list for the whole run: TFX stays after TF1 as the provider
  // lists them, wherever else TFX is filed. A channel outside it (a related one, a search) starts a new one.
  const [zapOrigin, setZapOrigin] = useState<ZapOrigin | null>(null);
  const kept = useMemo(() => currentStation && channel && liveStations?.length ? keptZapScope(liveStations, zapOrigin, currentStation, channel.id) : null, [channel, currentStation, liveStations, zapOrigin]);
  if (kept && (kept.origin.station !== zapOrigin?.station || kept.origin.channel !== zapOrigin.channel)) setZapOrigin(kept.origin);
  const zapping = kept?.scope ?? null;
  // Event channels whose match is over or not announced are skipped, as in the Live lists (read at opening).
  const [openedAt] = useState(Date.now);
  const playingStationId = currentStation?.id ?? null;
  const zapStations = useMemo(() => withoutDeadEvents(zapping?.stations ?? [], playingStationId, openedAt), [zapping, playingStationId, openedAt]);
  const tuneTo = useCallback((id: string) => {
    const request = ++zapRequest.current;
    switchingRef.current = true; setSwitching(true); setError(null); setShowVersions(false);
    void openChannel(id)
      .catch(() => { if (request === zapRequest.current) setError(tx('Changement de chaîne impossible. Votre direct reste ouvert.', 'Unable to change channel. Your current stream remains open.')); })
      .finally(() => { if (request === zapRequest.current) { switchingRef.current = false; setSwitching(false); } });
  }, [openChannel, tx]);
  const playStation = useCallback((station: LiveStation) => tuneTo(bestLiveVariant(station, preferences.getPreferredLanguages(), connection.mode, liveCatalogPreferences.health()).id), [connection.mode, tuneTo]);
  // A single press tunes at once; a run of presses tunes its first channel, then the one the keys stop on.
  const [burst] = useState(() => new ZapBurst<LiveStation>(ZAP_SETTLE_MS));
  useEffect(() => () => burst.cancel(), [burst]);
  const zap = useCallback((step: number) => {
    if (!currentStation) return;
    if (zapStations.length < 2) { void changeChannel(step > 0 ? 'next' : 'previous'); return; }
    const target = zapNeighbour(zapStations, burst.target?.id ?? currentStation.id, step);
    if (!target) return;
    setBanner(target);
    zapPressedAt.current ||= Date.now();
    burst.press(target, playStation);
  }, [burst, changeChannel, currentStation, playStation, zapStations]);
  const recall = useCallback(() => {
    if (!trail.previous) return;
    burst.cancel();
    zapPressedAt.current ||= Date.now();
    tuneTo(trail.previous.channelId);
  }, [burst, trail.previous, tuneTo]);
  // The numbers the banner shows: TNT numbers in a list of French channels, else places in the list.
  const zapNumbers = useMemo(() => zapping?.numbers ?? [], [zapping]);
  const stationAt = useCallback((number: number) => zapStations[zapNumbers.indexOf(number)], [zapNumbers, zapStations]);
  const lastNumber = zapNumbers.at(-1) ?? 0;
  const goToNumber = useCallback((typed: string) => {
    const station = stationAt(Number(typed));
    if (!station || station.id === currentStation?.id) return;
    burst.cancel();
    setBanner(station);
    zapPressedAt.current ||= Date.now();
    playStation(station);
  }, [burst, currentStation?.id, playStation, stationAt]);
  const typeDigit = useCallback((digit: string) => {
    if (zapStations.length < 2) return;
    const { typed, complete } = typeChannelDigit(typedNumber, digit, lastNumber);
    setTypedNumber(complete ? '' : typed);
    if (complete) goToNumber(typed);
  }, [goToNumber, lastNumber, typedNumber, zapStations.length]);
  useEffect(() => {
    if (!typedNumber) return;
    const timer = setTimeout(() => { setTypedNumber(''); goToNumber(typedNumber); }, CHANNEL_NUMBER_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [goToNumber, typedNumber]);
  const pickFromPanel = (station: LiveStation) => { setPanelOpen(false); if (station.id !== currentStation?.id) playStation(station); };
  const goLive = () => { setBehindLive(false); setPaused(false); tune({ type: 'retry' }); };
  const togglePause = () => { if (!paused) setBehindLive(true); setPaused(!paused); };
  const panelTitle = zapping?.kind === 'favorites' ? tx('Mes favoris', 'My favorites') : zapping?.kind === 'folder' ? zapping.folder! : tx('Toutes les chaînes', 'All channels');
  const bannerPosition = banner ? zapNumbers[zapStations.findIndex((station) => station.id === banner.id)] ?? 0 : 0;
  const toggleFavorite = useCallback(async () => {
    if (!channel || !currentStation || favoriteLock.current) return;
    favoriteLock.current = true;
    const favorite = !currentStation.isFavorite;
    const ids = currentStation.variants.map((variant) => variant.id);
    const mark = (value: boolean) => setFavoriteOverrides((current) => { const next = new Map(current); for (const id of ids) next.set(id, value); return next; });
    // Shown at once: during an import the write waits its turn behind the catalog's, seconds at times.
    mark(favorite);
    showToast(favorite ? tx('Ajouté à Mes favoris', 'Added to My favorites') : tx('Retiré de Mes favoris', 'Removed from My favorites'));
    try {
      await repository.setFavorites(ids, favorite);
      tune({ type: 'favorite', ids, favorite });
    } catch { mark(!favorite); setError(tx('Impossible de modifier les favoris.', 'Unable to update favorites.')); }
    finally { favoriteLock.current = false; }
  }, [channel, currentStation, tx]);
  const goBack = () => { if (router.canGoBack()) router.back(); else router.replace('/(tabs)/live'); };
  const playRelated = (station: LiveStation) => void switchTo(bestLiveVariant(station, preferences.getPreferredLanguages(), connection.mode, liveCatalogPreferences.health()).id);
  const playVersion = (variant: LiveVariant) => void switchTo(variant.id);

  if (!channel) return <Screen><Stack.Screen options={{ headerShown: false }} /><View style={styles.loading}>{!error && <ActivityIndicator color={colors.accent} size="large" />}<Text style={styles.loadingText}>{error ?? tx('Préparation de votre direct…', 'Preparing your live TV…')}</Text><ActionButton label={tx('Retour au catalogue', 'Back to catalog')} variant="secondary" onPress={goBack} /></View></Screen>;
  if(parentalBlocked)return <Screen><Text style={styles.loadingText}>{tx('Contenu protégé. Déverrouillez le contrôle parental dans les réglages.','Protected content. Unlock parental controls in Settings.')}</Text><ActionButton label={tx('Retour au catalogue','Back to catalog')} onPress={goBack}/></Screen>;
  // A version given up after it froze stays still behind the failure or the switch to the next version.
  const surfaceProps = { channel, paused: paused || (tuner.exhausted && reconnecting), muted, retryAttempt: tuner.attempt, onAutomaticRetry: retryAutomatically, onRetry: retryManually, onEngineFailure: handleEngineFailure, onEngineReady: markRecovered, onStall: handleStall, onSystemPause: pauseBySystem, onReopen: reopenLive, reconnecting, onProblem: setPlaybackProblem, onTracks: setTrackOptions, onViewed, contentFit: pictureFit };
  return <>
    <LiveWatchLayout displayTitle={currentStation && languageLabel ? `${currentStation.name} · ${languageLabel}` : currentStation?.name} languages={languageLabel ? { label: languageLabel, onPress: () => setShowLanguages(true) } : undefined} channel={{ ...channel, isFavorite: currentStation?.isFavorite ?? channel.isFavorite }} fullscreen={fullscreen} paused={paused} muted={muted} switching={switching} error={error} playbackProblem={playbackProblem}
      programmes={epg.id === channel.id ? epg.items : []} related={relatedState.id === channel.id ? relatedState.items : []}
      onBack={goBack} onFullscreen={() => { setShowVersions(false); setFullscreen((value) => !value); }} onPause={togglePause} onMute={() => setMuted((value) => !value)} onFavorite={() => void toggleFavorite()} onVersions={() => setShowVersions(true)} onRelated={playRelated} onPrevious={() => zap(-1)} onNext={() => zap(1)}
      headerAccessory={castHeaderRight?.()} behindLive={behindLive} onLive={goLive} onZap={zap} onChannels={zapStations.length > 1 ? () => setPanelOpen(true) : undefined} onRecall={trail.previous ? recall : undefined} onDigit={typeDigit} chromeSuppressed={panelOpen}
      overlay={<>
        {failover && <CopyNotice text={failover} />}
        {tuner.exhausted && gaveUp?.channel === channel.id && <LiveFailurePanel problem={gaveUp.problem} onRetry={retryManually} onNext={zapStations.length > 1 ? () => zap(1) : undefined} onBack={goBack} />}
        {fullscreen && <>
          {typedNumber && !panelOpen && <ChannelNumberEntry typed={typedNumber} station={stationAt(Number(typedNumber))} />}
          {banner && !panelOpen && <LiveZapBanner position={bannerPosition} station={banner} total={zapping?.tnt ? 0 : zapStations.length} recall={trail.previous?.name} />}
          {panelOpen && currentStation && <LiveChannelPanel currentId={currentStation.id} numbers={zapNumbers} onPlay={pickFromPanel} stations={zapStations} title={panelTitle} />}
        </>}
      </>}>
      {/* On a Chromecast, the channel plays there; zapping here changes the channel on the TV. */}
      {castSession ? <CastStage media={{ uri: channel.streamUrl, title: currentStation?.name ?? channel.name, posterUrl: channel.logoUrl, live: true }} />
        : tuner.engine === 'native' ? <NativeLiveSurface key={`native:${channel.id}:${tuner.generation}`} {...surfaceProps} /> : <VlcLiveSurface key={`vlc:${channel.id}:${tuner.generation}`} {...surfaceProps} />}
    </LiveWatchLayout>
    {showLanguages && currentStation && <LiveFamilySheet family={family ?? { key: currentStation.id, members: [currentStation] }} chosen={currentStation} others={otherChannels}
      onClose={() => setShowLanguages(false)} onPlay={(station) => { setShowLanguages(false); if (station.id !== currentStation.id) playRelated(station); }} />}
    {showVersions && currentStation && <LiveStationSheet station={currentStation} preferredLanguages={preferences.getPreferredLanguages()} qualityMode={connection.mode} onClose={() => setShowVersions(false)} onPlay={playVersion} onFavorite={toggleFavorite} trackOptions={<><PictureFitPanel value={pictureFit} onChange={choosePictureFit} /><PlaybackTrackPanel options={trackOptions} /></>} />}
  </>;
}

const styles = StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 18 }, loadingText: { color: colors.textMuted, fontSize: textScale.body, textAlign: 'center' } });
