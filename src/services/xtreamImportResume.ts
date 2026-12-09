import { beginXtreamImportResume, finishXtreamStagedImport, interruptedXtreamImports } from '../repositories/XtreamImportRepository';
import { loadCredentials } from '../storage/credentialVault';
import type { XtreamCredentials } from '../types/domain';
import { translate } from '../i18n';
import { withBackgroundWork } from './backgroundWork';
import { invalidateCatalogData } from './catalogInvalidation';
import { perfMark } from './perfMarkers';
import type { XtreamSection } from './xtreamClient';
import { downloadXtreamSection } from './xtreamSectionDownload';
import { mediaPlan } from '../storage/mediaPlan';

/** Tries of one unfinished import: past that, a refresh from the Sources screen is the way back. */
export const MAX_IMPORT_RESUMES = 3;
/** The sections after Live, in the order the first import saves them. */
const LATER_SECTIONS: readonly Exclude<XtreamSection, 'live'>[] = ['vod', 'series'];

type Download = (playlistId: string, endpoint: string, credentials: XtreamCredentials, section: XtreamSection) => Promise<{ save: () => Promise<number> }>;
type Credentials = (playlistId: string) => Promise<unknown>;
/**
 * When this run of the app began: only imports left before it are resumed. One the viewer starts while the
 * start-up work is still going on has its own checkpoints, and must not be downloaded twice at once.
 */
const APP_STARTED_AT = new Date().toISOString();
type ResumeOptions = { download?: Download; credentialsOf?: Credentials; before?: string };

/** Live is in place by then: the source says the rest is missing and how to get it. */
const unfinished = () => translate('Le Live est installé, mais l’import des films ou séries a échoué. Actualisez la source pour réessayer.', 'Live is installed, but importing movies or series failed. Refresh the source to retry.');
const isXtreamCredentials = (value: unknown): value is XtreamCredentials => typeof value === 'object' && value !== null && 'username' in value;

/**
 * A first import the app was closed during (or a section that failed) goes on at the next start, from the
 * section after the last one committed: Live is never downloaded again, and nothing already saved is lost.
 */
export async function resumeInterruptedXtreamImports({ download = downloadXtreamSection, credentialsOf = loadCredentials, before = APP_STARTED_AT }: ResumeOptions = {}) {
  const pending = await interruptedXtreamImports(before);
  if (!pending.length) return [];
  return withBackgroundWork(async () => {
    const resumed: string[] = [];
    for (const item of pending) {
      const credentials = await credentialsOf(item.playlistId).catch(() => null);
      if (!item.endpoint || !isXtreamCredentials(credentials) || item.attempts >= MAX_IMPORT_RESUMES) {
        await finishXtreamStagedImport(item.playlistId, unfinished(), true);
        continue;
      }
      // Films and series not chosen (or chosen for tonight): the channels are in, the import is over.
      const choice = mediaPlan.choice(item.playlistId);
      if (choice === 'ask' || choice === 'tonight' || choice === 'off') {
        await finishXtreamStagedImport(item.playlistId, null);
        continue;
      }
      await beginXtreamImportResume(item.playlistId);
      const startedAt = Date.now();
      try {
        for (const section of LATER_SECTIONS) {
          if (item.sections.includes(section)) continue;
          await (await download(item.playlistId, item.endpoint, credentials, section)).save();
          invalidateCatalogData();
        }
        await finishXtreamStagedImport(item.playlistId, null);
        if (choice === 'now') mediaPlan.set(item.playlistId, 'loaded');
        resumed.push(item.playlistId);
        perfMark('import-resumed', startedAt, { sections: LATER_SECTIONS.length - item.sections.filter(section => section !== 'live').length });
      } catch (error) {
        console.warn(`import:resume: ${error instanceof Error ? error.message : String(error)}`);
        await finishXtreamStagedImport(item.playlistId, unfinished());
      }
      invalidateCatalogData();
    }
    return resumed;
  });
}
