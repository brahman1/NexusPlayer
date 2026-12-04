import { useCallback, useEffect, useRef, useState } from 'react';

import { guideNowNext, type StationGuide } from '../repositories/LiveProgrammeRepository';
import type { LiveStation } from '../services/liveCatalog';

const KEEP = 300;

/**
 * Now and next for the stations the user can see: a list asks for its visible stations, which are
 * read in one query a moment later; everything asked is read again every minute. A station read
 * without guide data is in the map with `now: null`, so a card can tell "nothing" from "not yet".
 */
export function useStationGuide() {
  const [guide, setGuide] = useState<ReadonlyMap<string, StationGuide>>(() => new Map());
  const [clock, setClock] = useState(() => Date.now());
  const asked = useRef(new Map<string, LiveStation>());
  const pending = useRef(new Map<string, LiveStation>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const read = useCallback((stations: LiveStation[], replace: boolean) => {
    if (!stations.length) return;
    const at = new Date();
    void guideNowNext(stations, at, stations.length).then((found) => {
      setClock(at.getTime());
      setGuide((previous) => {
        const next = new Map(replace ? [] : previous);
        for (const station of stations) next.set(station.id, found.get(station.id) ?? { now: null, next: null });
        return next;
      });
    }).catch(() => undefined);
  }, []);
  const want = useCallback((stations: LiveStation[]) => {
    for (const station of stations) {
      if (asked.current.has(station.id)) continue;
      asked.current.set(station.id, station);
      pending.current.set(station.id, station);
    }
    // Only the most recent ones stay refreshed.
    while (asked.current.size > KEEP) asked.current.delete(asked.current.keys().next().value!);
    if (!pending.current.size || timer.current) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      const batch = [...pending.current.values()];
      pending.current.clear();
      read(batch, false);
    }, 120);
  }, [read]);
  useEffect(() => {
    const refresh = setInterval(() => read([...asked.current.values()], true), 60_000);
    return () => { clearInterval(refresh); if (timer.current) clearTimeout(timer.current); };
  }, [read]);
  return { guide, clock, want };
}
