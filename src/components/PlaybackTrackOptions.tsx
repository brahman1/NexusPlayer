import { Platform, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from './NexusText';
import { useI18n } from '../i18n';
import { colors, typography } from '../theme/tokens';
import { FilterChip } from './NexusUI';

const textScale = Platform.isTV ? typography.tv : typography.mobile;

export type PictureFit = 'contain' | 'cover' | 'fill';

/** How the picture fills the screen, like a TV's picture-format key: kept for every channel and film. */
export function PictureFitPanel({ value, onChange }: { value: PictureFit; onChange: (value: PictureFit) => void }) {
  const { tx } = useI18n();
  const choices: { value: PictureFit; label: string }[] = [
    { value: 'contain', label: tx('Image entière', 'Whole picture') },
    { value: 'cover', label: tx('Zoom', 'Zoom') },
    { value: 'fill', label: tx('Étirée', 'Stretched') },
  ];
  return <View style={styles.panel}><Text style={styles.title}>{tx('Format d’image', 'Picture format')}</Text>
    <ScrollView horizontal contentContainerStyle={styles.chips}>{choices.map((choice) => <FilterChip key={choice.value} active={value === choice.value} label={choice.label} onPress={() => onChange(choice.value)} />)}</ScrollView>
    <Text style={styles.caption}>{value === 'contain' ? tx('Toute l’image, avec des bandes noires si son format diffère de l’écran.', 'The whole picture, with black bars when its shape differs from the screen.') : value === 'cover' ? tx('Remplit l’écran en coupant les bords.', 'Fills the screen, cropping the edges.') : tx('Remplit l’écran en déformant l’image.', 'Fills the screen, distorting the picture.')}</Text>
  </View>;
}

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
const styles = StyleSheet.create({ panel: { gap: 8, paddingVertical: 12, borderBottomWidth: 1, borderColor: colors.border }, title: { color: colors.text, fontSize: textScale.body, fontWeight: '800' }, caption: { color: colors.textMuted, fontSize: textScale.meta, lineHeight: 19 }, chips: { gap: 8, padding: 3 } });
