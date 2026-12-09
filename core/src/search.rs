//! Words of the catalog's identities for the search index (`src/repositories/searchIndex.ts`): the part of a
//! rebuild that reads every identity and splits its title, its sources' names and properties and its
//! categories into words. The words are those `identityTerms` gives in TypeScript, character for character
//! (`npm run verify:search-index` compares both on a real catalog); the rest of the rebuild (numbering,
//! sorting, swapping the tables) stays in SQL, run by the app.

use std::sync::OnceLock;
use std::time::Instant;

use regex::Regex;
use rusqlite::Connection;
use serde_json::Value;
use unicode_normalization::UnicodeNormalization;

use crate::database::DatabaseError;

const MAX_TERMS: usize = 64;
/// In UTF-16 units, as JavaScript's `slice`.
const MAX_LENGTH: usize = 40;
/// Identities read at once, as `CHUNK` in TypeScript.
const CHUNK: usize = 400;
const FACETS: [&str; 3] = ["language", "country", "quality"];

fn separators() -> &'static Regex {
    static SEPARATORS: OnceLock<Regex> = OnceLock::new();
    SEPARATORS.get_or_init(|| Regex::new(r"[^\p{L}\p{N}]+").expect("valid pattern"))
}

/// `searchWords`: without accents, Arabic vowel marks, tatweel or case, alifs unified, the Turkish dotless `ı`
/// read as `i`, split on what is neither a letter nor a digit.
pub(crate) fn search_words(text: &str) -> Vec<String> {
    let folded: String = text
        .nfkd()
        .filter(|c| !matches!(c, '\u{300}'..='\u{36f}' | '\u{64b}'..='\u{65f}' | '\u{670}' | '\u{640}'))
        .map(|c| if matches!(c, 'أ' | 'إ' | 'آ' | 'ٱ') { 'ا' } else { c })
        .collect();
    let lower = folded.to_lowercase().replace('ı', "i");
    separators().split(&lower).filter(|word| !word.is_empty()).map(|word| crate::js::prefix_units(word, MAX_LENGTH).to_string()).collect()
}

/// `facetTerm`: `~language:fr`, `~category:sports`.
fn facet_term(facet: &str, value: &str) -> String {
    let mut term = format!("~{facet}:");
    let mut space = false;
    for c in value.to_lowercase().chars() {
        if crate::js::is_space(c) {
            if !space {
                term.push('_');
            }
            space = true;
        } else {
            term.push(c);
            space = false;
        }
    }
    term
}

fn json_array(json: Option<&str>) -> Vec<Value> {
    match serde_json::from_str::<Value>(json.unwrap_or("[]")) {
        Ok(Value::Array(items)) => items,
        _ => Vec::new(),
    }
}

/// `identityTerms`: title and source name words (at most MAX_TERMS), then every language, country and
/// quality a source carries, then the identity's categories.
pub(crate) fn identity_terms(title: &str, sources: Option<&str>, categories: Option<&str>) -> Vec<String> {
    let sources: Vec<Vec<Value>> = json_array(sources).into_iter().filter_map(|item| if let Value::Array(values) = item { Some(values) } else { None }).collect();
    let names = sources
        .iter()
        .filter_map(|values| match values.first() {
            None | Some(Value::Null) => None,
            Some(Value::String(name)) => Some(name.clone()),
            Some(Value::Number(number)) => Some(crate::js::number_text(number.as_f64().unwrap_or_default())),
            Some(Value::Bool(value)) => Some(value.to_string()),
            Some(other) => Some(crate::js::stringify(other)),
        })
        .collect::<Vec<_>>()
        .join(" ");
    let mut terms: Vec<String> = Vec::new();
    'texts: for text in [title, names.as_str()] {
        if text.is_empty() {
            continue;
        }
        for word in search_words(text) {
            if !terms.contains(&word) {
                terms.push(word);
                if terms.len() >= MAX_TERMS {
                    break 'texts;
                }
            }
        }
    }
    let mut facets: Vec<String> = Vec::new();
    let mut add = |term: String| {
        if !facets.contains(&term) {
            facets.push(term);
        }
    };
    for values in &sources {
        for (at, facet) in FACETS.iter().enumerate() {
            if let Some(Value::String(value)) = values.get(at + 1) {
                if !value.is_empty() {
                    add(facet_term(facet, value));
                }
            }
        }
    }
    for category in json_array(categories) {
        if let Value::String(category) = category {
            if !category.is_empty() {
                add(facet_term("category", &category));
            }
        }
    }
    terms.extend(facets);
    terms
}

/// What one staging batch did, as JSON for the app's timings.
fn outcome(count: usize, last: &str, ids_ms: f64, read_ms: f64, terms_ms: f64, insert_ms: f64) -> String {
    serde_json::json!({ "count": count, "last": last, "idsMs": ids_ms.round(), "readMs": read_ms.round(), "termsMs": terms_ms.round(), "insertMs": insert_ms.round() }).to_string()
}

fn since(at: Instant) -> f64 {
    at.elapsed().as_secs_f64() * 1000.0
}

/// One staging batch of a rebuild, in the app's transaction: the identities after `after` (at most `limit`,
/// in id order), each written to `search_documents_next` with its title key and words. Returns
/// `{count, last, ...timings}`; `count` 0 once every identity is staged.
pub(crate) fn stage_search_documents(connection: &Connection, after: &str, limit: usize) -> Result<String, DatabaseError> {
    let at = Instant::now();
    let ids: Vec<String> = {
        let mut statement = connection.prepare_cached("SELECT id FROM canonical_contents WHERE id>? ORDER BY id LIMIT ?")?;
        let rows = statement.query_map(rusqlite::params![after, limit as i64], |row| row.get::<_, String>(0))?;
        rows.collect::<Result<_, _>>()?
    };
    let ids_ms = since(at);
    let (mut read_ms, mut terms_ms, mut insert_ms) = (0.0, 0.0, 0.0);
    for chunk in ids.chunks(CHUNK) {
        let at = Instant::now();
        let placeholders = vec!["?"; chunk.len()].join(",");
        let sql = format!(
            "SELECT c.id,c.title,c.search_key,
      (SELECT json_group_array(json_array(s.name,s.language,s.country,s.quality)) FROM aggregation_sources s WHERE s.canonical_id=c.id) AS sources,
      (SELECT json_group_array(DISTINCT a.category_id) FROM canonical_assignments a WHERE a.canonical_id=c.id) AS categories
      FROM canonical_contents c WHERE c.id IN({placeholders})"
        );
        let mut statement = connection.prepare(&sql)?;
        let rows = statement.query_map(rusqlite::params_from_iter(chunk.iter()), |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, String>(2)?, row.get::<_, Option<String>>(3)?, row.get::<_, Option<String>>(4)?))
        })?;
        let rows: Vec<_> = rows.collect::<Result<_, _>>()?;
        read_ms += since(at);
        let at = Instant::now();
        let documents: Vec<(String, String, String)> =
            rows.into_iter().map(|(id, title, key, sources, categories)| { let terms = identity_terms(&title, sources.as_deref(), categories.as_deref()).join(" "); (id, key, terms) }).collect();
        terms_ms += since(at);
        let at = Instant::now();
        let mut insert = connection.prepare_cached("INSERT INTO search_documents_next(canonical_id,search_key,terms) VALUES(?,?,?)")?;
        for (id, key, terms) in &documents {
            insert.execute(rusqlite::params![id, key, terms])?;
        }
        insert_ms += since(at);
    }
    Ok(outcome(ids.len(), ids.last().map(String::as_str).unwrap_or(after), ids_ms, read_ms, terms_ms, insert_ms))
}

/// Stages the words of every identity of a database file in `search_documents_rust`, for
/// `scripts/verify-search-index.cjs`; returns how many.
#[doc(hidden)]
pub fn search_documents_file(path: &str) -> Result<usize, DatabaseError> {
    let connection = Connection::open(path)?;
    connection.execute_batch(
        "DROP TABLE IF EXISTS search_documents_next; DROP TABLE IF EXISTS search_documents_rust;
         CREATE TABLE search_documents_next(doc INTEGER PRIMARY KEY, canonical_id TEXT NOT NULL UNIQUE, search_key TEXT NOT NULL, terms TEXT NOT NULL); BEGIN",
    )?;
    let (mut after, mut total) = (String::new(), 0);
    loop {
        let outcome: Value = serde_json::from_str(&stage_search_documents(&connection, &after, 4000)?).unwrap_or_default();
        let count = outcome["count"].as_u64().unwrap_or(0) as usize;
        if count == 0 {
            break;
        }
        total += count;
        after = outcome["last"].as_str().unwrap_or_default().to_string();
    }
    connection.execute_batch("ALTER TABLE search_documents_next RENAME TO search_documents_rust; COMMIT")?;
    Ok(total)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_words_as_the_app() {
        assert_eq!(search_words("L'Équipe — Spider-Man 2 (VF) 4K"), ["l", "equipe", "spider", "man", "2", "vf", "4k"]);
        assert_eq!(search_words("الْجَزِيرَة أخبار"), ["الجزيرة", "اخبار"]);
        assert_eq!(search_words("ΟΔΟΣ"), ["οδος"]);
        assert_eq!(search_words("الجـــزيرة ٱلرياضية"), ["الجزيرة", "الرياضية"], "tatweel and alef wasla");
        assert_eq!(search_words("ISTANBUL İstanbul ılık Işık"), ["istanbul", "istanbul", "ilik", "isik"], "Turkish i with and without its dot");
        assert_eq!(search_words(&"a".repeat(50))[0].len(), 40);
    }

    #[test]
    fn keeps_title_and_name_words_then_properties_and_categories() {
        let terms = identity_terms("Canal+ Sport", Some(r#"[["CANAL+ SPORT FHD","fr","France","fhd"],[null,"fr",null,null]]"#), Some(r#"["sports","sports "]"#));
        assert_eq!(terms, ["canal", "sport", "fhd", "~language:fr", "~country:france", "~quality:fhd", "~category:sports", "~category:sports_"]);
        assert_eq!(identity_terms("", None, None), Vec::<String>::new());
        assert_eq!(identity_terms(&"w ".repeat(10), Some("not json"), Some("[1]")), ["w"]);
    }
}
