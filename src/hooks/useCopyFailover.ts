import { useCallback, useEffect, useRef, useState } from 'react';
import { getAppLanguage } from '../i18n';
import { aggregationRepository } from '../repositories/AggregationRepository';
import { DiscoveryRepository } from '../repositories/DiscoveryRepository';
import { copySwitchNotice, nextCopy } from '../services/mediaCopies';
import { resolveXtreamMedia } from '../services/xtreamImportService';

const discovery = new DiscoveryRepository();

/** What plays instead of the title's own stream once it failed: another copy, from where it stopped. */
export type CopyPlayback = { for: string; legacyId: string; uri: string; resumeSeconds: number; generation: number };

async function copyStream(kind: 'movie' | 'episode', legacyId: string) {
  if (kind === 'movie') {
    const movie = await discovery.movieById(legacyId);
    return movie ? resolveXtreamMedia(movie.playlistId, movie.streamUrl) : null;
  }
  const episode = await discovery.episodeById(legacyId);
  return episode ? resolveXtreamMedia(episode.playlist_id, episode.stream_url) : null;
}

/**
 * When no engine can open a movie or an episode, the next copy of the same title (another language,
 * quality or source, as grouped by the aggregation) opens at the position reached, three copies at most.
 * The player keeps the title's id for progress, so the next visit resumes it the same way.
 */
export function useCopyFailover(kind: 'movie' | 'episode', id: string) {
  const tried = useRef<{ for: string; ids: Set<string> }>({ for: '', ids: new Set() });
  const position = useRef<{ for: string; seconds: number }>({ for: '', seconds: 0 });
  const [copy, setCopy] = useState<CopyPlayback | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  const track = useCallback((seconds: number) => { position.current = { for: id, seconds }; }, [id]);
  /** Called when every engine failed on what is playing; resolves false when no copy is left. */
  const failover = useCallback(async (playing: string, startedAt: number) => {
    if (tried.current.for !== id) tried.current = { for: id, ids: new Set() };
    tried.current.ids.add(playing);
    const copies = await aggregationRepository.sources(kind, id).catch(() => []);
    const failed = copies.find((item) => item.legacyId === playing);
    let next = nextCopy(copies, tried.current.ids);
    while (next) {
      const uri = await copyStream(kind, next.legacyId).catch(() => null);
      if (uri) {
        const language = getAppLanguage() === 'en' ? 'en' : 'fr';
        setNotice(copySwitchNotice(failed ?? null, next, language));
        const resumeSeconds = position.current.for === id ? position.current.seconds : startedAt;
        setCopy((previous) => ({ for: id, legacyId: next!.legacyId, uri, resumeSeconds, generation: (previous?.generation ?? 0) + 1 }));
        return true;
      }
      tried.current.ids.add(next.legacyId);
      next = nextCopy(copies, tried.current.ids);
    }
    return false;
  }, [id, kind]);

  return { copy: copy?.for === id ? copy : null, notice, track, failover };
}
