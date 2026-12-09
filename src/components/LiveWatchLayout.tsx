import Ionicons from '@expo/vector-icons/Ionicons';
import { useScreenSize, touchTarget } from '../theme/screen';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState, type ReactNode } from 'react';
import { Platform, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from './NexusText';
import { useI18n, localeOf, directionalIconStyle } from '../i18n';
import { livePlayerTitle, liveProgrammeState } from '../services/livePlayerPresentation';
import { localizedCountryName, localizedLanguageName } from '../services/channelPresentation';
import type { LiveStation } from '../services/liveCatalog';
import type { Channel, EpgProgramme } from '../types/domain';
import { colors, overlays, radii, typography } from '../theme/tokens';
import { Screen } from './Screen';
import { FocusableCard } from './FocusableCard';
import { LiveLogo } from './LiveCatalogUI';
import { ActionButton } from './NexusUI';
import { LiveDot, Segmented } from './ui';
import { LivePlayerChrome } from './LivePlayerChrome';

const textScale = Platform.isTV ? typography.tv : typography.mobile;

type Props = {
  displayTitle?: string;
  channel: Channel; programmes: EpgProgramme[]; related: LiveStation[]; fullscreen: boolean;
  paused: boolean; muted: boolean; switching: boolean; error: string | null; playbackProblem: boolean;
  children: ReactNode; /** Beside the LIVE badge, outside full screen: the Cast button on phones. */ headerAccessory?: ReactNode; onBack: () => void; onFullscreen: () => void; onPause: () => void; onMute: () => void;
  onFavorite: () => void; onVersions: () => void; onRelated: (station: LiveStation) => void;
  /** The language watched (`AR`): a visible button to the other versions of the channel and of the match. */
  languages?: { label: string; onPress: () => void };
  onPrevious: () => void; onNext: () => void;
  /** Drawn over the picture, above the controls: the zap banner and the channel list. */
  overlay?: ReactNode; chromeSuppressed?: boolean;
  behindLive?: boolean; onLive?: () => void; onZap?: (step: number) => void; onChannels?: () => void; onRecall?: () => void; onDigit?: (digit: string) => void;
};

export function LiveWatchLayout(props: Props) {
  const { language, tx } = useI18n();
  const { width, height, windowClass, shortHeight } = useScreenSize();
  const wide = (windowClass === 'expanded' || windowClass === 'medium' && shortHeight) && !props.fullscreen;
  const sideWidth = Math.min(340, Math.round(width * 0.36));
  const [stageWidth, setStageWidth] = useState(width);
  const { channel, fullscreen } = props;
  const title = props.displayTitle ?? livePlayerTitle(channel, language);
  const [clock, setClock] = useState(Date.now);
  const [tab, setTab] = useState<'programme' | 'channels'>('programme');
  const [informationHeight, setInformationHeight] = useState(400);
  useEffect(() => { const timer = setInterval(() => setClock(Date.now()), 30_000); return () => clearInterval(timer); }, []);
  const { current, next, progress } = liveProgrammeState(props.programmes, clock);
  const time = (value: string) => new Date(value).toLocaleTimeString(localeOf(language), { hour: '2-digit', minute: '2-digit' });
  const facts = [channel.language ? localizedLanguageName(channel.language, language) : null, channel.country ? localizedCountryName(channel.country, language) : null, channel.quality?.toUpperCase()].filter(Boolean);
  return <Screen fullscreen={fullscreen}>
    <Stack.Screen options={{ headerShown: false, title }} /><StatusBar hidden={fullscreen} style="light" />
    {!fullscreen && <View style={styles.header}><FocusableCard accessibilityRole="button" accessibilityLabel={tx('Retour au catalogue', 'Back to catalog')} onPress={props.onBack} style={styles.icon}><Ionicons name="chevron-back" color={colors.text} size={23} style={directionalIconStyle('chevron-back')} /></FocusableCard><View style={styles.headerTitle}><LiveDot label={tx('Direct', 'Live')} /></View>{props.headerAccessory}</View>}
    <View testID="live-watch-body" style={[styles.body, wide && styles.wideBody, fullscreen && styles.fullBody]}>
      <View style={[styles.watchColumn, (wide || fullscreen) && styles.wideWatch]}>
        <View testID="live-watch-stage" onLayout={(event) => setStageWidth(event.nativeEvent.layout.width)} style={[styles.stage, !fullscreen && { height: Math.min(stageWidth * 9 / 16, height * (wide ? 0.7 : 0.48)) }, fullscreen && styles.fullStage]}>
          {props.children}
          <LivePlayerChrome title={title} channelId={channel.id} fullscreen={fullscreen} paused={props.paused} muted={props.muted} blocked={props.playbackProblem} disabled={props.switching} onBack={Platform.isTV ? props.onBack : props.onFullscreen} onFullscreen={props.onFullscreen} onPause={props.onPause} onMute={props.onMute} onVersions={props.onVersions} onPrevious={props.onPrevious} onNext={props.onNext} isFavorite={channel.isFavorite} onFavorite={props.onFavorite}
            suppressed={props.chromeSuppressed} behindLive={props.behindLive} onLive={props.onLive} onZap={props.onZap} onChannels={props.onChannels} onRecall={props.onRecall} onDigit={props.onDigit} languages={props.languages} />
          {props.overlay}
        </View>
      </View>
      {!fullscreen && <View style={[styles.informationViewport, wide && { width: sideWidth, flexBasis: sideWidth, flexGrow: 0 }]} onLayout={(event) => setInformationHeight(event.nativeEvent.layout.height)}>
        <ScrollView testID="live-watch-information" style={{ height: informationHeight, width: '100%' }} contentContainerStyle={[styles.informationContent, wide && styles.wideInformation]}>
          <View style={styles.identity}><LiveLogo compact name={title} uri={channel.logoUrl} /><View style={styles.identityCopy}><Text style={styles.stationTitle}>{title}</Text>{facts.length > 0 && <Text style={styles.metadata}>{facts.join(' · ')}</Text>}</View>
            <FocusableCard accessibilityRole="button" accessibilityState={{ selected: channel.isFavorite }} accessibilityLabel={channel.isFavorite ? tx('Retirer des favoris', 'Remove favorite') : tx('Ajouter aux favoris', 'Add favorite')} onPress={props.onFavorite} style={styles.icon}><Ionicons name={channel.isFavorite ? 'heart' : 'heart-outline'} color={channel.isFavorite ? colors.accent : colors.text} size={22} /></FocusableCard>
            {props.languages && <FocusableCard accessibilityRole="button" accessibilityLabel={tx(`Langue : ${props.languages.label}. Autres versions`, `Language: ${props.languages.label}. Other versions`)} onPress={props.languages.onPress} style={styles.language} testID="live-watch-languages"><Ionicons name="language-outline" color={colors.text} size={20} /><Text style={styles.languageText}>{props.languages.label}</Text></FocusableCard>}
            <FocusableCard accessibilityRole="button" accessibilityLabel={tx('Langues et qualités', 'Languages and qualities')} onPress={props.onVersions} style={styles.icon}><Ionicons name="options-outline" color={colors.text} size={22} /></FocusableCard>
          </View>
          {props.switching && <Text accessibilityLiveRegion="polite" style={styles.notice}>{tx('Changement de chaîne…', 'Changing channel…')}</Text>}
          {props.error && <Text accessibilityRole="alert" style={styles.error}>{props.error}</Text>}
          {!wide && <Segmented onChange={setTab} options={[{ key: 'programme', label: tx('Programme', 'Programme') }, { key: 'channels', label: tx('Chaînes', 'Channels') }]} testID="live-watch-tabs" value={tab} />}
          {(wide || tab === 'programme') && <View testID="live-programme-panel" style={[styles.programme, !current && styles.emptyProgramme]}>
            {current ? <><Text style={styles.eyebrow}>{tx('En ce moment', 'On now')}</Text><Text style={styles.programmeTitle}>{current.title}</Text><View style={styles.timeRow}><Text style={styles.metadata}>{time(current.startsAt)}</Text><Text style={styles.metadata}>{time(current.endsAt)}</Text></View><View accessibilityRole="progressbar" accessibilityLabel={tx('Avancement du programme', 'Programme progress')} accessibilityValue={{ min: 0, max: 100, now: Math.round(progress * 100) }} style={styles.progressTrack}><View style={[styles.progressFill, { width: `${progress * 100}%` }]} /></View>{current.description && <Text style={styles.description}>{current.description}</Text>}</> : <Text style={styles.metadata}>{tx('Votre source ne fournit pas de programme TV pour le moment.', 'Your source does not currently provide programme information.')}</Text>}
            {next && <View style={styles.next}><Text style={styles.nextTime}>{time(next.startsAt)}</Text><View style={styles.identityCopy}><Text style={styles.metadata}>{tx('À suivre', 'Up next')}</Text><Text style={styles.nextTitle}>{next.title}</Text></View></View>}
          </View>}
          {(wide || tab === 'channels') && <View testID="live-channels-panel" style={styles.related}>
            <View style={styles.zapRow}><ActionButton icon="play-skip-back" disabled={props.switching} label={tx('Précédente', 'Previous')} variant="secondary" onPress={props.onPrevious} /><ActionButton icon="play-skip-forward" disabled={props.switching} label={tx('Suivante', 'Next')} variant="secondary" onPress={props.onNext} /></View>
            <Text style={styles.sectionTitle}>{tx('Chaînes proches', 'Related channels')}</Text>
            {props.related.length === 0 && <Text style={styles.metadata}>{tx('Utilisez le zapping pour parcourir votre source.', 'Use channel switching to browse your source.')}</Text>}
            {props.related.map((station) => <FocusableCard key={station.id} accessibilityRole="button" accessibilityLabel={`${tx('Regarder', 'Watch')} ${station.name}`} onPress={() => props.onRelated(station)} style={styles.relatedRow}><LiveLogo name={station.name} uri={station.logoUrl} /><View style={styles.identityCopy}><Text numberOfLines={2} style={styles.relatedTitle}>{station.name}</Text><Text style={styles.metadata}>{station.network ?? tx('Votre sélection TV', 'Your TV selection')}</Text></View><Ionicons name="play-circle-outline" size={27} color={colors.accent} /></FocusableCard>)}
          </View>}
        </ScrollView>
      </View>}
    </View>
  </Screen>;
}
const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingVertical: 6 },
  icon: { padding: 8, width: touchTarget(44), minHeight: touchTarget(44), alignItems: 'center', justifyContent: 'center', borderRadius: touchTarget(44) / 2, backgroundColor: overlays.glassFaint },
  language: { alignItems: 'center', backgroundColor: overlays.glassFaint, borderRadius: touchTarget(44) / 2, flexDirection: 'row', gap: 6, justifyContent: 'center', minHeight: touchTarget(44), paddingHorizontal: 14 },
  languageText: { color: colors.text, fontSize: textScale.label, fontWeight: '700' },
  eyebrow: { color: colors.textMuted, fontSize: textScale.label, fontWeight: '600' },
  headerTitle: { flex: 1 },
  body: { flex: 1, minHeight: 0 }, wideBody: { flexDirection: 'row', paddingHorizontal: 24, gap: 24 }, fullBody: { backgroundColor: colors.video },
  watchColumn: { flexShrink: 0 }, wideWatch: { flex: 1, minWidth: 0 }, stage: { width: '100%', backgroundColor: colors.video, overflow: 'hidden', position: 'relative' }, fullStage: { flex: 1 },
  informationViewport: { flex: 1, minHeight: 0, minWidth: 0 }, informationContent: { padding: 16, paddingBottom: 48, gap: 16 }, wideInformation: { padding: 0, paddingBottom: 32 },
  identity: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }, identityCopy: { flex: 1, minWidth: 100, gap: 4 }, stationTitle: { color: colors.text, fontSize: textScale.sectionTitle, fontWeight: '800' }, metadata: { color: colors.textMuted, fontSize: textScale.badge, lineHeight: 18 },
  programme: { backgroundColor: overlays.scrimSoft, borderRadius: radii.lg, borderColor: colors.border, borderWidth: 1, padding: 16, gap: 10 }, emptyProgramme: { padding: 10, borderWidth: 0, backgroundColor: 'transparent' },
  programmeTitle: { color: colors.text, fontSize: textScale.sectionTitle, lineHeight: 29, fontWeight: '800' }, timeRow: { flexDirection: 'row', justifyContent: 'space-between' },
  progressTrack: { height: 3, backgroundColor: colors.border, borderRadius: radii.xs, overflow: 'hidden' }, progressFill: { height: 3, backgroundColor: colors.accent }, description: { color: colors.textMuted, fontSize: textScale.label, lineHeight: 21 },
  next: { marginTop: 6, paddingTop: 14, borderTopWidth: 1, borderTopColor: colors.border, flexDirection: 'row', gap: 14 }, nextTime: { color: colors.accentStrong, fontSize: textScale.label, fontWeight: '800' }, nextTitle: { color: colors.text, fontSize: textScale.label, fontWeight: '700' },
  zapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 }, related: { gap: 12 }, sectionTitle: { color: colors.text, fontSize: textScale.sectionTitle, fontWeight: '800' }, relatedRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12 }, relatedTitle: { color: colors.text, fontSize: textScale.body, fontWeight: '800' }, notice: { color: colors.accent, fontSize: textScale.label }, error: { color: colors.danger, fontSize: textScale.label },
});
