//! Reading of provider catalogs (Xtream lists of streams, series, categories).

use std::fmt;

use serde::de::{Deserializer, IgnoredAny, SeqAccess, Visitor};

#[derive(Debug, PartialEq, Eq, uniffi::Error)]
pub enum CatalogError {
    /// The provider answer is not a JSON array of entries.
    NotAList { message: String },
}

impl fmt::Display for CatalogError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            CatalogError::NotAList { message } => write!(f, "catalog is not a list: {message}"),
        }
    }
}

impl std::error::Error for CatalogError {}

struct CountEntries;

impl<'de> Visitor<'de> for CountEntries {
    type Value = u32;

    fn expecting(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("a JSON array")
    }

    fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<u32, A::Error> {
        let mut count = 0u32;
        while seq.next_element::<IgnoredAny>()?.is_some() {
            count += 1;
        }
        Ok(count)
    }
}

/// Counts the entries of a provider list without building them. First
/// measurable call through the native bridge; the streaming import replaces it.
#[uniffi::export]
pub fn count_catalog_entries(text: String) -> Result<u32, CatalogError> {
    let body = text.strip_prefix('\u{feff}').unwrap_or(&text);
    let mut reader = serde_json::Deserializer::from_str(body);
    let count = reader
        .deserialize_seq(CountEntries)
        .and_then(|count| reader.end().map(|_| count))
        .map_err(|error| CatalogError::NotAList { message: error.to_string() })?;
    Ok(count)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_entries_of_any_shape() {
        let text = r#"[{"name":"A \"quoted\" é","stream_id":1},[1,2],"x",null, {"nested":{"a":[{}]}}]"#;
        assert_eq!(count_catalog_entries(text.to_string()), Ok(5));
    }

    #[test]
    fn accepts_bom_whitespace_and_empty_list() {
        assert_eq!(count_catalog_entries("\u{feff} [ ] \n".to_string()), Ok(0));
    }

    #[test]
    fn rejects_objects_truncation_and_trailing_data() {
        for text in [r#"{"user_info":{}}"#, "[{\"a\":1}", "[1] [2]", ""] {
            assert!(
                matches!(count_catalog_entries(text.to_string()), Err(CatalogError::NotAList { .. })),
                "{text:?} should be rejected"
            );
        }
    }
}
