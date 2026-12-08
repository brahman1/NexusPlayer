// Android reads the lists in the Rust core (`xtreamSectionDownload.android.ts`); elsewhere, JavaScript does.
export { downloadXtreamCatalogInJs as downloadXtreamCatalog, downloadXtreamSectionInJs as downloadXtreamSection } from './xtreamSectionDownloadJs';
export type { DownloadedXtreamCatalog, DownloadedXtreamSection, XtreamSource } from './xtreamSectionDownloadJs';
