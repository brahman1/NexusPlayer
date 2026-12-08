//! NexusPlayer core, shared by every platform (React Native through uniffi,
//! Samsung and LG through WebAssembly).

uniffi::setup_scaffolding!();

mod catalog;

pub use catalog::{count_catalog_entries, CatalogError};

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
