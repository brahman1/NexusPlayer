// Android reads the lists in the Rust core (`xtreamSectionDownload.android.ts`); elsewhere, JavaScript does.
export { downloadXtreamSectionInJs as downloadXtreamSection } from './xtreamSectionDownloadJs';
export type { DownloadedXtreamSection, XtreamSource } from './xtreamSectionDownloadJs';
