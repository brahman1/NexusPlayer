import { Platform, Image, Linking, ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../components/NexusText';
import type { PropsWithChildren } from 'react';
import { useEffect, useState } from 'react';
import { metadataAttribution } from '../storage/metadataAccess';

import { ActionButton, PageHeader, Panel, StatusBanner } from '../components/NexusUI';
import { Screen } from '../components/Screen';
import { useI18n } from '../i18n';
import { LEGAL_URLS, OPEN_MEDIA_CREDITS, PUBLISHER } from '../services/legal';
import { colors, spacing, typography } from '../theme/tokens';
const textScale = Platform.isTV ? typography.tv : typography.mobile;

function Section({ title, children }: PropsWithChildren<{ title: string }>) {
  return <Panel style={styles.section}><Text style={styles.sectionTitle}>{title}</Text>{children}</Panel>;
}

export function LegalScreen() {
  const { tx } = useI18n();
  const [linkError, setLinkError] = useState(false);
  const [metadataLogo,setMetadataLogo]=useState<string|null>(null);
  useEffect(()=>{let active=true;void metadataAttribution().then(value=>{if(active)setMetadataLogo(value);}).catch(()=>undefined);return()=>{active=false;};},[]);
  const open = async (url: string) => {
    setLinkError(false);
    try { await Linking.openURL(url); }
    catch { setLinkError(true); }
  };
  return <Screen navigation><ScrollView contentContainerStyle={styles.container}>
    <PageHeader eyebrow={tx('TRANSPARENCE', 'TRANSPARENCY')} title={tx('Confidentialité et informations légales', 'Privacy and legal information')} subtitle={tx('Ce que NexusPlayer enregistre, ce que l’application ne fournit pas et les licences du mode démonstration.', 'What NexusPlayer stores, what the app does not provide, and the demo-mode licenses.')} />
    {linkError && <StatusBanner kind="warning" title={tx('Lien indisponible sur cet appareil', 'Link unavailable on this device')} detail={tx(`Contactez-nous à ${PUBLISHER.supportEmail}.`, `Contact us at ${PUBLISHER.supportEmail}.`)} />}
    <Section title={tx('Éditeur et contact', 'Publisher and contact')}><Text style={styles.body}>{PUBLISHER.name} · {PUBLISHER.country}</Text><Text selectable style={styles.body}>{PUBLISHER.supportEmail}</Text></Section>

    <Section title={tx('Confidentialité', 'Privacy')}>
      <Text style={styles.body}>{tx(
        'NexusPlayer est un lecteur : l’application ne vend ni ne fournit de service IPTV. Hors des quelques œuvres libres clairement identifiées du mode démonstration, les sources sont ajoutées volontairement par l’utilisateur.',
        'NexusPlayer is a media player: the app does not sell or provide an IPTV service. Apart from the few clearly identified open works in demo mode, sources are added voluntarily by the user.',
      )}</Text>
      <Text style={styles.body}>{tx(
        'Les catalogues, favoris, préférences et progressions sont conservés localement. Les identifiants Xtream saisis séparément sont stockés dans le coffre sécurisé du système. Attention : les liens M3U, de médias ou d’images fournis par une source peuvent eux-mêmes contenir des identifiants ; ces liens restent dans la base locale pour permettre la lecture et la synchronisation.',
        'Catalogs, favorites, preferences, and playback progress are stored locally. Xtream credentials entered separately are stored in the system secure vault. Note: M3U, media or artwork URLs supplied by a source may themselves contain credentials; those URLs remain in the local database for playback and synchronization.',
      )}</Text>
      <Text style={styles.body}>{tx(
        'La version locale actuelle ne crée pas de compte Nexus et n’envoie pas de catalogue, d’identifiant IPTV ou d’historique à NexusPlayer. Supprimer une source retire ses flux et données fournisseur. Les identités des titres, corrections, favoris et reprises canoniques peuvent rester sur l’appareil pour préserver la continuité entre sources et réimportations. La désinstallation efface les données locales selon le fonctionnement du système.',
        'The current local version does not create a Nexus account and does not send IPTV catalogs, credentials, or viewing history to NexusPlayer. Removing a source removes its streams and provider data. Canonical title identities, corrections, favorites and resume positions may remain on the device to preserve continuity across sources and reimports. Uninstalling removes local data according to operating system behavior.',
      )}</Text>
      <Text style={styles.body}>{tx('Les fournisseurs de flux, d’EPG, d’images et de médias de démonstration reçoivent votre adresse IP et les informations réseau nécessaires aux requêtes. Une source HTTP ne chiffre pas les échanges : préférez HTTPS quand le fournisseur le permet. Aucune publicité, mesure d’audience Nexus ni synchronisation cloud n’est activée dans cette édition.', 'Stream, EPG, artwork and demo-media providers receive your IP address and network information needed to handle requests. HTTP sources do not encrypt traffic: prefer HTTPS when supported by the provider. No advertising, Nexus analytics or cloud synchronization is enabled in this edition.')}</Text>
      <Text style={styles.body}>{tx('Les données restent sur l’appareil tant que vous les conservez. Vous pouvez supprimer une source et son catalogue depuis la bibliothèque, et effacer l’apprentissage local depuis Mon univers. Pour toute question ou demande concernant vos données : contact@brainfor.net.', 'Data stays on the device for as long as you retain it. You can remove a source and its catalog from the library and clear local learning in My universe. For any question or request concerning your data: contact@brainfor.net.')}</Text>
      {LEGAL_URLS.privacy && <ActionButton icon="open-outline" label={tx('Politique complète en ligne', 'Full online privacy policy')} onPress={() => void open(LEGAL_URLS.privacy!)} variant="secondary" />}
    </Section>

    <Section title={tx('Conditions d’utilisation', 'Terms of use')}>
      <Text style={styles.body}>{tx(
        'L’utilisateur doit disposer des droits nécessaires pour chaque playlist, abonnement, fichier et flux ajouté. NexusPlayer ne contourne aucune protection et ne garantit pas la disponibilité, la légalité ni la qualité des services tiers.',
        'The user must hold the necessary rights for every playlist, subscription, file, and stream added. NexusPlayer does not bypass protections and does not guarantee the availability, legality, or quality of third-party services.',
      )}</Text>
      <Text style={styles.body}>{tx(
        'Les noms, logos et marques éventuellement fournis par une source tierce restent la propriété de leurs détenteurs respectifs.',
        'Names, logos, and trademarks supplied by a third-party source remain the property of their respective owners.',
      )}</Text>
      {LEGAL_URLS.terms && <ActionButton icon="document-text-outline" label={tx('Conditions complètes en ligne', 'Full online terms')} onPress={() => void open(LEGAL_URLS.terms!)} variant="secondary" />}
    </Section>

    <Section title={tx('Crédits du mode démonstration', 'Demo mode credits')}>
      <Text style={styles.body}>{tx('Le mode démonstration utilise exclusivement les œuvres ouvertes suivantes. Elles servent uniquement à vérifier le lecteur.', 'Demo mode exclusively uses the following open works. They are included only to verify the player.')}</Text>
      {OPEN_MEDIA_CREDITS.map((credit) => <View key={credit.title} style={styles.credit}><Text style={styles.creditTitle}>{credit.title}</Text><Text style={styles.body}>{credit.author}</Text><Text style={styles.license}>{credit.license}</Text><ActionButton label={tx('Voir la licence et les crédits', 'View license and credits')} onPress={() => void open(credit.url)} variant="secondary" /></View>)}
    </Section>

    {metadataLogo&&<Section title={tx('Métadonnées et crédits','Metadata and credits')}><Image accessibilityLabel="TMDB" resizeMode="contain" source={{uri:metadataLogo}} style={{width:160,height:60}}/><Text style={styles.body}>This product uses the TMDB API but is not endorsed or certified by TMDB.</Text><Text style={styles.body}>{tx('Lorsque l’enrichissement est activé, le titre, l’année et les indices publics du contenu sont transmis à TMDB pour identification. Les identifiants IPTV et les URL de lecture ne sont pas transmis.','When enrichment is enabled, the title, year and public content hints are sent to TMDB for identification. IPTV credentials and playback URLs are not sent.')}</Text></Section>}
    <Section title={tx('Assistance', 'Support')}>
      <Text style={styles.body}>{tx(`Pour une question de confidentialité, un problème technique ou une demande légale : ${PUBLISHER.supportEmail}.`, `For a privacy question, technical issue, or legal request: ${PUBLISHER.supportEmail}.`)}</Text>
      <ActionButton icon="mail-outline" label={tx('Contacter l’assistance', 'Contact support')} onPress={() => void open(`mailto:${PUBLISHER.supportEmail}`)} />
    </Section>
  </ScrollView></Screen>;
}

const styles = StyleSheet.create({
  container: { gap: spacing.lg, padding: spacing.xl, paddingBottom: 112 },
  section: { gap: spacing.md },
  sectionTitle: { color: colors.text, fontSize: textScale.sectionTitle, fontWeight: '700' },
  body: { color: colors.textMuted, fontSize: textScale.label, lineHeight: 23 },
  credit: { borderTopColor: colors.border, borderTopWidth: 1, gap: spacing.sm, paddingTop: spacing.md },
  creditTitle: { color: colors.text, fontSize: textScale.body, fontWeight: '700' },
  license: { color: colors.accent, fontSize: textScale.label, fontWeight: '700' },
});
