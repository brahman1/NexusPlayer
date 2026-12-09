// Android, iOS and Apple TV read the lists in the Rust core (`xtreamSectionDownload.native.ts`); the web and the tests use JavaScript.
export { downloadXtreamCatalogInJs as downloadXtreamCatalog, downloadXtreamSectionInJs as downloadXtreamSection } from './xtreamSectionDownloadJs';
export type { DownloadedXtreamCatalog, DownloadedXtreamSection, XtreamSource } from './xtreamSectionDownloadJs';
