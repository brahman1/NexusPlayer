import { useEffect, useState } from 'react';
import { Platform, ScrollView, Share, StyleSheet, TextInput, View } from 'react-native';
import { Text } from './NexusText';
import { useI18n } from '../i18n';
import { aggregationRepository } from '../repositories/AggregationRepository';
import type { CatalogFilter } from '../repositories/CatalogRepository';
import { catalogParental } from '../storage/catalogParental';
import { localizedCountryName, localizedLanguageName } from '../services/channelPresentation';
import { colors, typography } from '../theme/tokens';
import { ActionButton, FilterChip, useConfirm } from './NexusUI';
import { LiveModal } from './LiveCatalogUI';
import { showToast } from './Toast';

const textScale = Platform.isTV ? typography.tv : typography.mobile;

type Data = Awaited<ReturnType<typeof aggregationRepository.toolsData>>;
export function CatalogTools({ kind, filter = {}, onApply, onClose }: { kind: 'movie' | 'series'; filter?: CatalogFilter; onApply: (value: CatalogFilter) => void; onClose: () => void }) {
  const { language, tx } = useI18n();
  const [data, setData] = useState<Data | null>(null);
  const [draft, setDraft] = useState(filter);
  const [tab, setTab] = useState<'filters' | 'categories' | 'privacy'>('filters');
  const [selected, setSelected] = useState('other');
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');
  const [pin, setPin] = useState('');
  const [configured, setConfigured] = useState(false);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const reload = () => aggregationRepository.toolsData(kind, language).then(setData);
  useEffect(() => { let active = true; void Promise.all([aggregationRepository.toolsData(kind, language), catalogParental.configured()]).then(([value, ready]) => { if (active) { setData(value); setConfigured(ready); } }).catch(() => { if (active) setError(true); }); return () => { active = false; }; }, [kind, language]);
  const run = async (action: () => Promise<unknown>, done?: string) => { if (busy) return; setBusy(true); setError(false); try { await action(); await reload(); if (done) showToast(done); } catch { setError(true); } finally { setBusy(false); } };
  const category = data?.categories.find(c => c.id === selected);
  const { confirm, dialog } = useConfirm();
  return <LiveModal title={tx('Organiser le catalogue', 'Organize the catalog')} onClose={onClose}>
    {dialog}
    <View style={styles.row}>{(['filters','categories','privacy'] as const).map(value => <FilterChip key={value} active={tab === value} label={value === 'filters' ? tx('Filtres', 'Filters') : value === 'categories' ? tx('Catégories', 'Categories') : tx('Protection et diagnostic', 'Protection and diagnostics')} onPress={() => setTab(value)} />)}</View>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
      {error && <Text accessibilityRole="alert" style={styles.error}>{tx('Opération impossible. Vérifiez les informations et réessayez.', 'Unable to complete. Check the information and retry.')}</Text>}
      {data && data.status !== 'ready' && <Text style={styles.caption}>{tx('Le classement se prépare en arrière-plan. Les contenus déjà importés restent accessibles.', 'Organization is running in the background. Imported content remains accessible.')}</Text>}
      {tab === 'filters' && <>
        <Text style={styles.label}>{tx('Genre', 'Genre')}</Text><View style={styles.row}><FilterChip label={tx('Tous', 'All')} active={!draft.categoryId} onPress={() => setDraft(d => ({...d,categoryId:undefined,categoryIds:undefined}))} />{data?.categories.filter(c => !c.hidden && !c.mergedInto).map(c => <FilterChip key={c.id} active={draft.categoryId === c.id} label={c.name} onPress={() => setDraft(d => ({...d,categoryId:c.id,categoryIds:undefined}))} />)}</View>
        <Text style={styles.label}>{tx('Année', 'Year')}</Text><View style={styles.row}><FilterChip label={tx('Toutes', 'All')} active={!draft.year} onPress={() => setDraft(d => ({...d,year:undefined}))} />{data?.years.map(y => <FilterChip key={y.value} label={String(y.value)} active={draft.year === y.value} onPress={() => setDraft(d => ({...d,year:y.value}))} />)}</View>
        <Text style={styles.label}>{tx('Pays ou édition indiqués par la source', 'Source-declared country or edition')}</Text><View style={styles.row}><FilterChip label={tx('Tous', 'All')} active={!draft.country} onPress={() => setDraft(d => ({...d,country:undefined}))} />{data?.countries.map(c => <FilterChip key={c.value} label={localizedCountryName(c.value,language)} active={draft.country === c.value} onPress={() => setDraft(d => ({...d,country:c.value}))} />)}</View>
        <Text style={styles.label}>{tx('Langue indiquée', 'Declared language')}</Text><View style={styles.row}><FilterChip label={tx('Toutes', 'All')} active={!draft.language} onPress={() => setDraft(d => ({...d,language:undefined}))} />{data?.languages.map(l => <FilterChip key={l.value} label={localizedLanguageName(l.value,language)} active={draft.language === l.value} onPress={() => setDraft(d => ({...d,language:l.value}))} />)}</View>
        <Text style={styles.label}>{tx('Qualité annoncée', 'Declared quality')}</Text><View style={styles.row}><FilterChip label={tx('Toutes', 'All')} active={!draft.quality} onPress={() => setDraft(d => ({...d,quality:undefined}))} />{data?.qualities.map(q => <FilterChip key={q.value} label={q.value.toUpperCase()} active={draft.quality === q.value} onPress={() => setDraft(d => ({...d,quality:q.value}))} />)}</View>
        <Text style={styles.label}>{tx('Source', 'Source')}</Text><View style={styles.row}><FilterChip label={tx('Toutes', 'All')} active={!draft.sourceId} onPress={() => setDraft(d => ({...d,sourceId:undefined}))} />{data?.sources.map(s => <FilterChip key={s.id} label={s.name} active={draft.sourceId === s.id} onPress={() => setDraft(d => ({...d,sourceId:s.id}))} />)}</View>
        <Text style={styles.label}>{tx('Disponibilité dans les catalogues', 'Catalog availability')}</Text><View style={styles.row}>{(['available','unavailable','all'] as const).map(value => <FilterChip key={value} active={(draft.availability ?? 'available') === value} label={value === 'available' ? tx('Présents', 'Present') : value === 'unavailable' ? tx('Retirés des sources', 'Removed from sources') : tx('Tous', 'All')} onPress={() => setDraft(d => ({...d,availability:value}))} />)}</View>
        <FilterChip label={tx('Non classés uniquement', 'Unclassified only')} active={Boolean(draft.unclassified)} onPress={() => setDraft(d => ({...d,unclassified:!d.unclassified}))} />
        <FilterChip label={tx('Titres masqués uniquement','Hidden titles only')} active={Boolean(draft.hidden)} onPress={()=>setDraft(d=>({...d,hidden:!d.hidden}))}/>
      </>}
      {tab === 'categories' && <>
        <Text style={styles.caption}>{tx('Les dossiers d’origine sont conservés. Ces changements concernent votre classement personnel.', 'Original folders are preserved. These changes affect your personal organization.')}</Text>
        <View style={styles.row}>{data?.categories.map(c => <FilterChip key={c.id} active={selected===c.id} label={`${c.name}${c.hidden ? tx(' · masquée',' · hidden') : ''}`} onPress={() => {setSelected(c.id);setName(c.name);}} />)}</View>
        <TextInput accessibilityLabel={tx('Nom de catégorie','Category name')} placeholder={tx('Nom de catégorie','Category name')} placeholderTextColor={colors.textMuted} style={styles.input} value={name} onChangeText={setName} maxLength={100} />
        <View style={styles.row}><ActionButton disabled={busy || !name.trim()} label={tx('Renommer','Rename')} onPress={() => void run(() => aggregationRepository.category('rename',selected,name.trim()), tx('Catégorie renommée','Category renamed'))} /><ActionButton disabled={busy || !name.trim()} variant="secondary" label={tx('Créer','Create')} onPress={() => void run(() => aggregationRepository.category('create',String(Date.now()),name.trim()), tx('Catégorie créée','Category created'))} /><ActionButton disabled={busy} variant="secondary" label={category?.hidden ? tx('Afficher','Show') : tx('Masquer','Hide')} onPress={() => void run(() => aggregationRepository.category('hide',selected,category?.hidden ? 'false' : 'true'), category?.hidden ? tx('Catégorie de nouveau affichée','Category shown again') : tx('Catégorie masquée','Category hidden'))} /></View>
        <Text style={styles.label}>{tx('Fusionner cette catégorie avec','Merge this category into')}</Text><View style={styles.row}>{data?.categories.filter(c => c.id!==selected && !c.mergedInto).map(c => <FilterChip key={c.id} label={c.name} active={target===c.id} onPress={() => setTarget(c.id)} />)}</View>
        <ActionButton disabled={busy || !target} label={tx('Fusionner les catégories','Merge categories')} onPress={() => confirm({ title: tx('Fusionner ces catégories ?','Merge these categories?'), message: tx('Les titres garderont leurs sources et leurs historiques.','Titles retain their sources and history.'), confirmLabel: tx('Fusionner','Merge'), onConfirm: () => void run(() => aggregationRepository.category('merge',selected,target), tx('Catégories fusionnées','Categories merged')) })} />
      </>}
      {tab === 'privacy' && <>
        <Text style={styles.label}>{tx('Contrôle parental','Parental controls')}</Text><Text style={styles.caption}>{tx('Les contenus signalés adultes sont masqués par défaut et protégés à la lecture. Le déverrouillage dure 15 minutes. Un contenu mal étiqueté peut nécessiter une correction.','Content flagged as adult is hidden by default and protected during playback. Unlocking lasts 15 minutes. Incorrectly labeled content may need a correction.')}</Text>
        <TextInput accessibilityLabel={tx('Code parental','Parental PIN')} secureTextEntry keyboardType="number-pad" maxLength={8} value={pin} onChangeText={setPin} style={styles.input} placeholder={tx('Code de 4 à 8 chiffres','4–8 digit PIN')} placeholderTextColor={colors.textMuted} />
        <View style={styles.row}><ActionButton disabled={busy || pin.length<4} label={configured ? tx('Déverrouiller','Unlock') : tx('Créer le code parental','Create parental PIN')} onPress={() => void run(async()=>{if(configured){if(!await catalogParental.unlock(pin))throw new Error('Invalid PIN');}else{await catalogParental.configure(pin);setConfigured(true);}setPin('');}, configured ? tx('Contrôle parental déverrouillé pour 15 minutes','Parental controls unlocked for 15 minutes') : tx('Code parental créé','Parental PIN created'))} /><ActionButton variant="secondary" label={tx('Verrouiller','Lock')} onPress={()=>{catalogParental.lock();setPin('');}} /></View>
        <Text style={styles.label}>{tx('Diagnostic sans informations privées','Diagnostics without private information')}</Text>
        <ActionButton disabled={busy} variant="secondary" label={tx('Exporter le rapport de qualité','Export quality report')} onPress={()=>void run(async()=>{const report=await aggregationRepository.qualityReport();await Share.share({message:JSON.stringify(report,null,2)});})} />
        <ActionButton disabled={busy} variant="secondary" label={tx('Relancer le classement','Retry organization')} onPress={()=>void run(()=>aggregationRepository.ensure(), tx('Classement relancé','Organization restarted'))} />
      </>}
    </ScrollView>
    <View style={styles.row}><ActionButton variant="secondary" label={tx('Réinitialiser les filtres','Reset filters')} onPress={()=>setDraft({})} /><ActionButton label={tx('Afficher les titres','Show titles')} onPress={()=>{onApply(draft);onClose();}} /></View>
  </LiveModal>;
}
const styles = StyleSheet.create({body:{gap:14,paddingBottom:24},row:{flexDirection:'row',flexWrap:'wrap',gap:8},label:{color:colors.text,fontSize: textScale.body,fontWeight:'800'},caption:{color:colors.textMuted,lineHeight:21},error:{color:colors.danger},input:{color:colors.text,backgroundColor:colors.surfaceRaised,borderColor:colors.border,borderWidth:1,borderRadius:12,padding:14,minHeight:48}});
