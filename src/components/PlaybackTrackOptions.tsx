import { ScrollView, StyleSheet, View } from 'react-native';
import { Text } from './NexusText';
import { useI18n } from '../i18n';
import { colors } from '../theme/tokens';
import { FilterChip } from './NexusUI';

export type PlaybackTrack = { id: string; label: string };
export type PlaybackTrackOptions = { audio: PlaybackTrack[]; subtitles: PlaybackTrack[]; audioId: string | null; subtitleId: string | null; selectAudio: (id: string) => void; selectSubtitle: (id: string | null) => void };

export function PlaybackTrackPanel({ options }: { options: PlaybackTrackOptions | null }) {
  const { tx } = useI18n();
  return <View style={styles.panel}><Text style={styles.title}>{tx('Pistes intégrées à la vidéo', 'Tracks inside the video')}</Text>
    <Text style={styles.caption}>{tx('Audio', 'Audio')}</Text>
    {options?.audio.length ? <ScrollView horizontal contentContainerStyle={styles.chips}>{options.audio.map((track) => <FilterChip key={track.id} active={options.audioId === track.id} label={track.label} onPress={() => options.selectAudio(track.id)} />)}</ScrollView> : <Text style={styles.caption}>{tx('Aucune autre piste audio détectée.', 'No alternative audio track detected.')}</Text>}
    <Text style={styles.caption}>{tx('Sous-titres', 'Subtitles')}</Text>
    {options ? <ScrollView horizontal contentContainerStyle={styles.chips}><FilterChip active={options.subtitleId === null} label={tx('Désactivés', 'Off')} onPress={() => options.selectSubtitle(null)} />{options.subtitles.map((track) => <FilterChip key={track.id} active={options.subtitleId === track.id} label={track.label} onPress={() => options.selectSubtitle(track.id)} />)}</ScrollView> : null}
    {!options?.subtitles.length && <Text style={styles.caption}>{tx('Aucun sous-titre intégré détecté. Les versions de chaîne ci-dessous ne sont pas des pistes de sous-titres.', 'No embedded subtitles detected. Channel versions below are not subtitle tracks.')}</Text>}
  </View>;
}
const styles = StyleSheet.create({ panel: { gap: 8, paddingVertical: 12, borderBottomWidth: 1, borderColor: colors.border }, title: { color: colors.text, fontSize: 17, fontWeight: '800' }, caption: { color: colors.textMuted, fontSize: 13, lineHeight: 19 }, chips: { gap: 8, padding: 3 } });
