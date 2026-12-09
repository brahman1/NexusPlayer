import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { Image, Platform, StyleSheet, View } from 'react-native';
import { Text } from './NexusText';
import { ActionButton } from './NexusUI';
import { useI18n } from '../i18n';
import { buildCastLoad, castMayFail, type CastMedia } from '../services/castMedia';
import { formatTime } from '../services/playbackTime';
import { WatchProgressRepository } from '../repositories/WatchProgressRepository';
import { castRequest, stopCasting, useCastDeviceName, useCastMediaStatus, useCastSession, useCastStreamPosition } from '../platform/cast';
import { colors, overlays, spacing, typography, radii } from '../theme/tokens';

const textScale = Platform.isTV ? typography.tv : typography.mobile;
const progressRepository = new WatchProgressRepository();

type Props = {
  media: Omit<CastMedia, 'startSeconds'>;
  /** Where the video stands on this device when the TV takes over, read once at that moment. */
  startSeconds?: () => number;
  /** The movie or episode whose position is kept while the TV plays it; none for live TV and replays. */
  progress?: { mediaId: string; mediaKind: 'movie' | 'episode' } | null;
  onEnded?: () => void;
  /** The TV gave the video back: where it stood, to carry on from there on this device. */
  onLeave?: (seconds: number) => void;
};

/**
 * Stands in for the player while a Chromecast plays the video: what plays and where, and the remote
 * controls. The video starts on the TV from where it stood here, and its position is kept as it plays.
 */
export function CastStage({ media, startSeconds, progress, onEnded, onLeave }: Props) {
  const { tx } = useI18n();
  const session = useCastSession();
  const client = session?.client ?? null;
  const device = useCastDeviceName();
  const status = useCastMediaStatus();
  const position = useCastStreamPosition();
  // The address the TV refused to load, if it did.
  const [refused, setRefused] = useState<string | null>(null);
  const load = buildCastLoad({ ...media, startSeconds: 0 });
  const contentUrl = load.contentUrl;
  const ours = status?.mediaInfo?.contentUrl === contentUrl;
  const latest = useRef<number>(0);
  const saved = useRef(0);
  const ended = useRef(false);
  // Seen playing since this screen handed it over: an old « finished » left on the TV does not end it.
  const started = useRef(false);
  const callbacks = useRef({ startSeconds, onEnded, onLeave, media, progress });
  useEffect(() => { callbacks.current = { startSeconds, onEnded, onLeave, media, progress }; });

  // The TV is handed the video once per address; one already playing it (a screen opened again) is left alone.
  useEffect(() => {
    if (!client) return;
    let active = true;
    ended.current = false;
    started.current = false;
    const start = callbacks.current.startSeconds?.() ?? 0;
    latest.current = start;
    saved.current = start;
    void client.getMediaStatus()
      .then((current) => {
        if (!active || (current?.mediaInfo?.contentUrl === contentUrl && current.playerState !== 'idle')) return;
        return client.loadMedia(castRequest(buildCastLoad({ ...callbacks.current.media, startSeconds: start })));
      })
      .catch(() => { if (active) setRefused(contentUrl); });
    return () => { active = false; };
  }, [client, contentUrl]);

  useEffect(() => {
    if (!ours || !status) return;
    if (status.playerState === 'playing' || status.playerState === 'buffering') started.current = true;
    if (status.playerState === 'idle' && status.idleReason === 'finished' && started.current && !ended.current) {
      ended.current = true;
      const { progress: kept, onEnded: ending } = callbacks.current;
      const duration = status.mediaInfo?.streamDuration ?? undefined;
      void (kept ? progressRepository.finish(kept.mediaId, kept.mediaKind, duration).catch(() => undefined) : Promise.resolve()).then(() => ending?.());
    }
  }, [ours, status]);

  useEffect(() => {
    if (!ours || position === null || media.live) return;
    latest.current = position;
    const kept = callbacks.current.progress;
    if (!kept || ended.current || Math.abs(position - saved.current) < 5) return;
    saved.current = position;
    const duration = status?.mediaInfo?.streamDuration ?? 0;
    void progressRepository.save(kept.mediaId, kept.mediaKind, position, duration > 0 ? duration : 0).catch(() => undefined);
  }, [media.live, ours, position, status?.mediaInfo?.streamDuration]);

  // Back on this device: from where the TV stood.
  useEffect(() => () => { if (!ended.current) callbacks.current.onLeave?.(latest.current); }, []);

  const playerState = ours ? status?.playerState ?? null : null;
  const failed = refused === contentUrl || (playerState === 'idle' && status?.idleReason === 'error');
  const playing = playerState === 'playing' || playerState === 'buffering';
  const duration = ours ? status?.mediaInfo?.streamDuration ?? 0 : 0;
  const shown = ours && position !== null ? position : 0;
  const seekBy = (delta: number) => { if (client) void client.seek({ position: Math.max(0, shown + delta) }).catch(() => undefined); };
  const toggle = () => { if (client) void (playing ? client.pause() : client.play()).catch(() => undefined); };
  const poster = media.posterUrl && /^https?:\/\//i.test(media.posterUrl) ? media.posterUrl : null;

  return <View style={styles.stage} testID="cast-stage">
    {poster && <Image source={{ uri: poster }} style={styles.backdrop} blurRadius={12} resizeMode="cover" accessibilityIgnoresInvertColors />}
    <View style={styles.content}>
      <Ionicons name="tv-outline" size={34} color={colors.accent} />
      <Text style={styles.where} accessibilityLiveRegion="polite">{device ? tx(`En lecture sur ${device}`, `Playing on ${device}`) : tx('Connexion au téléviseur…', 'Connecting to the TV…')}</Text>
      <Text style={styles.title} numberOfLines={2}>{media.title}</Text>
      {!!media.subtitle && <Text style={styles.subtitle} numberOfLines={1}>{media.subtitle}</Text>}
      {!media.live && duration > 0 && <View style={styles.timeline}>
        <View style={styles.track}><View style={[styles.fill, { width: `${Math.min(100, (shown / duration) * 100)}%` }]} /></View>
        <Text style={styles.time}>{`${formatTime(shown)} / ${formatTime(duration)}`}</Text>
      </View>}
      {failed && <Text style={styles.error}>{castMayFail(contentUrl)
        ? tx('Le téléviseur ne peut pas lire ce format de vidéo. Regardez-la sur cet appareil.', 'The TV cannot play this video format. Watch it on this device.')
        : tx('Le téléviseur ne peut pas lire cette vidéo : votre fournisseur ne permet peut-être pas la diffusion.', 'The TV cannot play this video: your provider may not allow casting.')}</Text>}
      {!failed && <View style={styles.controls}>
        {!media.live && <ActionButton variant="secondary" icon="play-back" label="10 s" accessibilityLabel={tx('Reculer de 10 secondes', 'Back 10 seconds')} disabled={!ours} onPress={() => seekBy(-10)} />}
        <ActionButton icon={playing ? 'pause' : 'play'} label={playing ? tx('Pause', 'Pause') : tx('Lire', 'Play')} disabled={!ours} onPress={toggle} />
        {!media.live && <ActionButton variant="secondary" icon="play-forward" label="30 s" accessibilityLabel={tx('Avancer de 30 secondes', 'Forward 30 seconds')} disabled={!ours} onPress={() => seekBy(30)} />}
      </View>}
      <ActionButton variant="secondary" icon="phone-portrait-outline" label={tx('Regarder sur cet appareil', 'Watch on this device')} onPress={() => void stopCasting().catch(() => undefined)} />
    </View>
  </View>;
}

const styles = StyleSheet.create({
  stage: { flex: 1, minHeight: 220, backgroundColor: colors.video, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  backdrop: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, opacity: 0.28 },
  content: { alignItems: 'center', gap: spacing.sm, padding: spacing.lg, maxWidth: 560, width: '100%' },
  where: { color: colors.accent, fontSize: textScale.label, fontWeight: '700', textAlign: 'center' },
  title: { color: colors.text, fontSize: textScale.sectionTitle, fontWeight: '800', textAlign: 'center' },
  subtitle: { color: colors.textMuted, fontSize: textScale.body, textAlign: 'center' },
  timeline: { width: '100%', gap: 6, marginTop: spacing.xs },
  track: { height: 4, borderRadius: radii.xs, backgroundColor: overlays.glass, overflow: 'hidden' },
  fill: { height: 4, backgroundColor: colors.accent },
  time: { color: colors.textMuted, fontSize: textScale.label, textAlign: 'center', fontVariant: ['tabular-nums'] },
  error: { color: colors.danger, fontSize: textScale.body, textAlign: 'center' },
  controls: { flexDirection: 'row', gap: spacing.sm, marginVertical: spacing.sm, flexWrap: 'wrap', justifyContent: 'center' },
});
