//! NexusPlayer core, shared by every platform (React Native through uniffi,
//! Samsung and LG through WebAssembly).

uniffi::setup_scaffolding!();

mod catalog;
mod js;
mod memory;
mod presentation;
mod presentation_tables;
mod xtream;
#[cfg(feature = "database")]
mod database;
#[cfg(feature = "database")]
mod refresh;

pub use catalog::{count_catalog_entries, CatalogError};
pub use memory::{native_memory, NativeMemory};
pub use xtream::{XtreamError, XtreamListedSeries, XtreamSectionReader};
#[cfg(feature = "database")]
pub use database::{open_database, Database, DatabaseError, RunResult};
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
