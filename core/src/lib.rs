//! NexusPlayer core, shared by every platform (React Native through uniffi,
//! Samsung and LG through WebAssembly).

uniffi::setup_scaffolding!();

mod catalog;
mod guide;
mod js;
mod m3u;
mod memory;
mod normalize;
mod presentation;
mod presentation_tables;
mod xtream;
#[cfg(feature = "database")]
mod aggregate;
#[cfg(feature = "database")]
mod database;
#[cfg(feature = "database")]
mod m3u_store;
#[cfg(feature = "database")]
mod off_thread;
#[cfg(feature = "database")]
mod refresh;
#[cfg(feature = "database")]
mod search;

pub use catalog::{count_catalog_entries, CatalogError};
pub use guide::{GuideError, XmltvReader};
pub use m3u::{M3uError, M3uReader, M3uSummary};
pub use memory::{native_memory, NativeMemory};
pub use normalize::{normalize_batch, NormalizeError};
#[cfg(feature = "database")]
#[doc(hidden)]
pub use aggregate::aggregate_database_file;
#[cfg(feature = "database")]
pub use normalize::normalize_batch_off_thread;
#[cfg(feature = "database")]
#[doc(hidden)]
pub use search::search_documents_file;
pub use xtream::{XtreamError, XtreamListedSeries, XtreamSectionReader};
#[cfg(feature = "database")]
pub use database::{open_database, Database, DatabaseError, RunResult};
#[cfg(feature = "database")]
pub use m3u_store::M3uChanges;
#[cfg(feature = "database")]
pub use refresh::{XtreamCatalogChanges, XtreamChanges};

/// Version of the core, used by the app to check that the native module is
/// loaded and matches the JavaScript side.
#[uniffi::export]
pub fn core_version() -> String {
    env!("CARGO_PKG_VERSION").to_string()
}

#[cfg(test)]
mod tests {
    #[test]
    fn version_matches_the_crate() {
        assert_eq!(super::core_version(), "0.1.0");
    }
}
