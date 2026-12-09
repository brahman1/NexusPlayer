import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Segmented } from '../components/ui';
import { useI18n } from '../i18n';
import type { CatalogKind } from '../repositories/CatalogRepository';
import { CatalogScreen } from './CatalogScreen';

/** The last choice, kept while the app runs: coming back to the tab shows the same list. */
let lastKind: CatalogKind = 'movie';
const rememberKind = (next: CatalogKind) => { lastKind = next; };

/**
 * The phone's Films & Séries tab: the catalog itself at once, with a Films / Séries switch at the top,
 * instead of a menu to go through first. Personalizing and sources live in Profile. The Home doors
 * open it on one side (`kind`).
 */
export function ExploreScreen() {
  const { tx } = useI18n();
  const params = useLocalSearchParams<{ kind?: string }>();
  const asked = params.kind === 'movie' || params.kind === 'series' ? params.kind : null;
  const [kind, setKind] = useState<CatalogKind>(asked ?? lastKind);
  const [linked, setLinked] = useState(asked);
  if (asked !== linked) { setLinked(asked); if (asked) { rememberKind(asked); setKind(asked); } }
  const choose = (next: CatalogKind) => { rememberKind(next); setKind(next); };
  const kindSwitch = <Segmented onChange={choose} options={[{ key: 'movie', label: tx('Films', 'Movies') }, { key: 'series', label: tx('Séries', 'Series') }]} testID="explore-kind" value={kind} />;
  return <CatalogScreen key={kind} kind={kind} kindSwitch={kindSwitch} />;
}
