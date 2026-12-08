//! An Xtream refresh, as `XtreamSyncRepository.syncXtreamCatalog` does it in TypeScript: the new lists are
//! compared with the stored rows, and only the rows that changed are written; rows gone from the lists are
//! deleted. The caller's transaction keeps the last valid catalog until it commits.
//!
//! The stored rows are not kept: each is reduced to hashes of its cells, a few tens of bytes, so that a
//! large source's 130,000 movies are compared without holding their texts twice.

use std::collections::HashMap;
use std::hash::{DefaultHasher, Hash, Hasher};

use rusqlite::types::ValueRef;
use rusqlite::Connection;
use serde_json::Value;

use crate::database::{insert_rows, DatabaseError};
use crate::js;
use crate::xtream::{number_value, text_value, Cell, Rows, Section, Staged, PAYLOAD_INSERT};

/// What a refresh found for one kind of row: `createEntitySyncReport`.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, uniffi::Record)]
pub struct XtreamChanges {
    pub added: u32,
    pub modified: u32,
    pub removed: u32,
    pub unchanged: u32,
}

/// What a refresh found, per kind of row.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, uniffi::Record)]
pub struct XtreamCatalogChanges {
    pub categories: XtreamChanges,
    pub channels: XtreamChanges,
    pub movies: XtreamChanges,
    pub series: XtreamChanges,
}

/// How rows of one table are compared and written.
struct Shape {
    table: &'static str,
    columns: &'static str,
    upsert: &'static str,
    /// Columns whose null keeps the stored value (`COALESCE` in the upsert): a null there is no change.
    kept: &'static [usize],
    /// The columns of the row's signature in the report; `None` for movies, whose signature is the
    /// list's digest (`list_signature`).
    signature: Option<&'static [usize]>,
}

const CATEGORIES: Shape = Shape {
    table: "categories",
    columns: "id, playlist_id, name, display_name, sort_name, kind, position",
    upsert: "INSERT INTO categories (id, playlist_id, name, display_name, sort_name, kind, position) VALUES (?,?,?,?,?,?,?) \
        ON CONFLICT(id) DO UPDATE SET name=excluded.name, display_name=excluded.display_name, sort_name=excluded.sort_name, kind=excluded.kind, position=excluded.position",
    kept: &[],
    // name, kind, position
    signature: Some(&[2, 5, 6]),
};

const CHANNELS: Shape = Shape {
    table: "channels",
    columns: "id, playlist_id, category_id, name, display_name, sort_name, stream_url, tvg_id, tvg_name, logo_url, language, country, provider_order",
    upsert: "INSERT INTO channels (id, playlist_id, category_id, name, display_name, sort_name, stream_url, tvg_id, tvg_name, logo_url, language, country, provider_order) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) \
        ON CONFLICT(id) DO UPDATE SET category_id=excluded.category_id, name=excluded.name, display_name=excluded.display_name, sort_name=excluded.sort_name, stream_url=excluded.stream_url, tvg_id=excluded.tvg_id, tvg_name=excluded.tvg_name, logo_url=excluded.logo_url, language=excluded.language, country=excluded.country, provider_order=excluded.provider_order",
    kept: &[],
    // category_id, name, stream_url, tvg_id, tvg_name, logo_url: not the order, which shifts when a channel goes.
    signature: Some(&[2, 3, 6, 7, 8, 9]),
};

const MOVIES: Shape = Shape {
    table: "movies",
    columns: "id, playlist_id, category_id, name, display_name, sort_name, stream_url, poster_url, plot, release_year, external_id, genre, rating, backdrop_url, added_at, list_signature",
    upsert: "INSERT INTO movies (id, playlist_id, category_id, name, display_name, sort_name, stream_url, poster_url, plot, release_year, external_id, genre, rating, backdrop_url, added_at, list_signature) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) \
        ON CONFLICT(id) DO UPDATE SET category_id=excluded.category_id, name=excluded.name, display_name=excluded.display_name, sort_name=excluded.sort_name, stream_url=excluded.stream_url, poster_url=excluded.poster_url, plot=COALESCE(excluded.plot, movies.plot), release_year=COALESCE(excluded.release_year, movies.release_year), external_id=excluded.external_id, genre=COALESCE(excluded.genre, movies.genre), rating=COALESCE(excluded.rating, movies.rating), backdrop_url=COALESCE(excluded.backdrop_url, movies.backdrop_url), added_at=excluded.added_at, list_signature=excluded.list_signature",
    // plot, release_year, genre, rating, backdrop_url: read since from the movie's own page.
    kept: &[8, 9, 11, 12, 13],
    signature: None,
};

const SERIES: Shape = Shape {
    table: "series",
    columns: "id, playlist_id, category_id, name, display_name, sort_name, poster_url, plot, external_id, genre, rating, backdrop_url, release_year, added_at",
    upsert: "INSERT INTO series (id, playlist_id, category_id, name, display_name, sort_name, poster_url, plot, external_id, genre, rating, backdrop_url, release_year, added_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) \
        ON CONFLICT(id) DO UPDATE SET category_id=excluded.category_id, name=excluded.name, display_name=excluded.display_name, sort_name=excluded.sort_name, poster_url=excluded.poster_url, plot=excluded.plot, external_id=excluded.external_id, genre=excluded.genre, rating=excluded.rating, backdrop_url=excluded.backdrop_url, release_year=excluded.release_year, added_at=excluded.added_at",
    kept: &[],
    // Everything the list gives: not the display name and sort key the app derives.
    signature: Some(&[2, 3, 6, 7, 8, 9, 10, 11, 12, 13]),
};

/// The movie columns of `listDigest`, in its order.
const DIGEST: [usize; 11] = [2, 3, 6, 7, 8, 9, 10, 11, 12, 13, 14];

fn shape(section: Section) -> &'static Shape {
    match section {
        Section::Live => &CHANNELS,
        Section::Movies => &MOVIES,
        Section::Series => &SERIES,
    }
}

/// A cell as JavaScript compares it (`!==` after reading it back): 7 and 7.0 are the same number.
fn hash_cell(hasher: &mut DefaultHasher, cell: &Cell<'_>) {
    match *cell {
        Cell::Null => 0u8.hash(hasher),
        Cell::Integer(value) => (1u8, value).hash(hasher),
        Cell::Real(value) if value.fract() == 0.0 && value.abs() < 9.2e18 => (1u8, value as i64).hash(hasher),
        Cell::Real(value) => (2u8, value.to_bits()).hash(hasher),
        Cell::Text(value) => (3u8, value).hash(hasher),
    }
}

fn hash_cells<'a>(cells: impl IntoIterator<Item = &'a Cell<'a>>) -> u64 {
    let mut hasher = DefaultHasher::new();
    for cell in cells {
        hash_cell(&mut hasher, cell);
    }
    hasher.finish()
}

/// A row reduced to what a refresh compares.
struct Print {
    /// Every column but the kept ones.
    row: u64,
    /// Each kept column alone.
    kept: [u64; 5],
    signature: u64,
}

fn print(shape: &Shape, cells: &[Cell<'_>], stored: bool) -> Print {
    let row = hash_cells(cells.iter().enumerate().filter(|(index, _)| !shape.kept.contains(index)).map(|(_, cell)| cell));
    let mut kept = [0; 5];
    for (slot, &column) in shape.kept.iter().enumerate() {
        kept[slot] = hash_cells([&cells[column]]);
    }
    let signature = match shape.signature {
        Some(columns) => hash_cells(columns.iter().map(|&column| &cells[column])),
        // A movie stored before `list_signature` existed: its digest from its columns.
        None => match &cells[15] {
            Cell::Text(digest) => hash_cells([&Cell::Text(digest)]),
            _ if stored => {
                let values = DIGEST.iter().map(|&column| match cells[column] {
                    Cell::Null => Value::Null,
                    Cell::Integer(value) => number_value(Some(value as f64)),
                    Cell::Real(value) => number_value(Some(value)),
                    Cell::Text(text) => text_value(Some(text)),
                });
                let digest = js::stable_id("l", &js::stringify(&Value::Array(values.collect())));
                hash_cells([&Cell::Text(&digest)])
            }
            _ => hash_cells([&cells[15]]),
        },
    };
    Print { row, kept, signature }
}

/// The stored rows of a table for the playlist, by id.
fn stored(connection: &Connection, shape: &Shape, playlist_id: &str) -> Result<HashMap<String, Print>, DatabaseError> {
    let mut statement = connection.prepare(&format!("SELECT {} FROM {} WHERE playlist_id = ?", shape.columns, shape.table))?;
    let width = statement.column_count();
    let mut rows = statement.query([playlist_id])?;
    let mut prints = HashMap::new();
    while let Some(row) = rows.next()? {
        let mut cells = Vec::with_capacity(width);
        for index in 0..width {
            cells.push(match row.get_ref(index)? {
                ValueRef::Null | ValueRef::Blob(_) => Cell::Null,
                ValueRef::Integer(value) => Cell::Integer(value),
                ValueRef::Real(value) => Cell::Real(value),
                ValueRef::Text(text) => Cell::Text(std::str::from_utf8(text).unwrap_or_default()),
            });
        }
        let Cell::Text(id) = cells[0] else { continue };
        prints.insert(id.to_string(), print(shape, &cells, true));
    }
    Ok(prints)
}

/// Writes the rows that are new or changed, and counts them as `createEntitySyncReport` does; what stays
/// in `stored` is gone from the list.
fn write_changed(connection: &Connection, shape: &Shape, rows: &Rows, width: usize, stored: &mut HashMap<String, Print>, changes: &mut XtreamChanges) -> Result<(), DatabaseError> {
    let mut statement = connection.prepare(shape.upsert)?;
    rows.each(width, |cells| {
        let Cell::Text(id) = cells[0] else { return Ok(()) };
        let incoming = print(shape, cells, false);
        let write = match stored.remove(id) {
            None => {
                changes.added += 1;
                true
            }
            Some(previous) => {
                if previous.signature == incoming.signature {
                    changes.unchanged += 1;
                } else {
                    changes.modified += 1;
                }
                previous.row != incoming.row
                    || shape.kept.iter().enumerate().any(|(slot, &column)| cells[column] != Cell::Null && previous.kept[slot] != incoming.kept[slot])
            }
        };
        if write {
            crate::database::bind_cells(&mut statement, cells)?;
            statement.raw_execute()?;
        }
        Ok::<_, rusqlite::Error>(())
    })?;
    Ok(())
}

fn delete(connection: &Connection, table: &str, playlist_id: &str, ids: impl IntoIterator<Item = String>) -> Result<(), DatabaseError> {
    let mut statement = connection.prepare(&format!("DELETE FROM {table} WHERE playlist_id = ? AND id = ?"))?;
    for id in ids {
        statement.execute([playlist_id, id.as_str()])?;
    }
    Ok(())
}

/// The three lists of a refresh, in the order `syncXtreamCatalog` writes them: provider records,
/// categories, each section's rows and their removals, then the categories gone.
pub(crate) fn refresh_catalog(connection: &Connection, sections: [Staged; 3]) -> Result<XtreamCatalogChanges, DatabaseError> {
    let playlist_id = sections[0].playlist_id.clone();
    let expected = [Section::Live, Section::Movies, Section::Series];
    if sections.iter().zip(expected).any(|(staged, section)| staged.section != section || staged.playlist_id != playlist_id) {
        return Err(DatabaseError::Parameters("a refresh needs the Live, movie and series lists of one source".into()));
    }
    let mut changes = XtreamCatalogChanges::default();
    for staged in &sections {
        insert_rows(connection, PAYLOAD_INSERT, &staged.payloads, 4)?;
    }
    let mut categories = stored(connection, &CATEGORIES, &playlist_id)?;
    for staged in &sections {
        write_changed(connection, &CATEGORIES, &staged.categories, 7, &mut categories, &mut changes.categories)?;
    }
    for staged in &sections {
        let shape = shape(staged.section);
        let mut rows = stored(connection, shape, &playlist_id)?;
        let counts = match staged.section {
            Section::Live => &mut changes.channels,
            Section::Movies => &mut changes.movies,
            Section::Series => &mut changes.series,
        };
        write_changed(connection, shape, &staged.entities, staged.section.width(), &mut rows, counts)?;
        counts.removed = rows.len() as u32;
        delete(connection, shape.table, &playlist_id, rows.into_keys())?;
    }
    changes.categories.removed = categories.len() as u32;
    delete(connection, CATEGORIES.table, &playlist_id, categories.into_keys())?;
    Ok(changes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::XtreamSectionReader;

    const SCHEMA: &str = "
        CREATE TABLE categories (id TEXT PRIMARY KEY, playlist_id TEXT, name TEXT, display_name TEXT, sort_name TEXT, kind TEXT, position INTEGER);
        CREATE TABLE channels (id TEXT PRIMARY KEY, playlist_id TEXT, category_id TEXT, name TEXT, display_name TEXT, sort_name TEXT, stream_url TEXT, tvg_id TEXT, tvg_name TEXT, logo_url TEXT, language TEXT, country TEXT, provider_order INTEGER);
        CREATE TABLE movies (id TEXT PRIMARY KEY, playlist_id TEXT, category_id TEXT, name TEXT, display_name TEXT, sort_name TEXT, stream_url TEXT, poster_url TEXT, plot TEXT, release_year INTEGER, external_id TEXT, genre TEXT, rating REAL, backdrop_url TEXT, added_at TEXT, list_signature TEXT);
        CREATE TABLE series (id TEXT PRIMARY KEY, playlist_id TEXT, category_id TEXT, name TEXT, display_name TEXT, sort_name TEXT, poster_url TEXT, plot TEXT, external_id TEXT, genre TEXT, rating REAL, backdrop_url TEXT, release_year INTEGER, added_at TEXT);
        CREATE TABLE aggregation_payloads (playlist_id TEXT, kind TEXT, legacy_id TEXT, payload TEXT, PRIMARY KEY (playlist_id, kind, legacy_id));";

    fn staged(section: &str, categories: &str, list: &str) -> Staged {
        let reader = XtreamSectionReader::new(section.into(), "p".into(), categories.into(), None, 0).unwrap();
        reader.push(list.as_bytes().to_vec()).unwrap();
        reader.finish().unwrap();
        reader.take().unwrap()
    }

    fn refresh(connection: &Connection, live: &str, movies: &str, movie_categories: &str) -> XtreamCatalogChanges {
        refresh_catalog(connection, [
            staged("live", r#"[{"category_id":"1","category_name":"FR| INFO"}]"#, live),
            staged("vod", movie_categories, movies),
            staged("series", "[]", r#"[{"series_id":7,"name":"Show","rating":"8"}]"#),
        ])
        .unwrap()
    }

    fn changes(added: u32, modified: u32, removed: u32, unchanged: u32) -> XtreamChanges {
        XtreamChanges { added, modified, removed, unchanged }
    }

    #[test]
    fn writes_only_what_changed_and_keeps_details_read_since() {
        let connection = Connection::open_in_memory().unwrap();
        connection.execute_batch(SCHEMA).unwrap();
        let live = r#"[{"stream_id":1,"name":"FR: TF1","category_id":"1"},{"stream_id":2,"name":"FR: M6","category_id":"1"}]"#;
        let movies = r#"[{"stream_id":10,"name":"Film A","category_id":"3","rating":"7"},{"stream_id":11,"name":"Film B","category_id":"3"}]"#;
        let first = refresh(&connection, live, movies, r#"[{"category_id":"3","category_name":"Action"}]"#);
        assert_eq!(first.channels, changes(2, 0, 0, 0));
        assert_eq!(first.movies, changes(2, 0, 0, 0));
        assert_eq!(first.categories, changes(2, 0, 0, 0));

        // Details read from the movie's page, then a refresh whose list still leaves them out.
        connection.execute("UPDATE movies SET genre = 'Drame', plot = 'Lu' WHERE external_id = '10'", []).unwrap();
        // An older movie row, written before `list_signature`.
        connection.execute("UPDATE movies SET list_signature = NULL WHERE external_id = '11'", []).unwrap();
        connection.execute("UPDATE channels SET language = 'stale' WHERE name = 'FR: TF1'", []).unwrap();
        let before = connection.total_changes();

        let live = r#"[{"stream_id":1,"name":"FR: TF1","category_id":"1"},{"stream_id":3,"name":"FR: W9","category_id":"1"}]"#;
        let second = refresh(&connection, live, movies, r#"[{"category_id":"3","category_name":"Action & Aventure"}]"#);
        assert_eq!(second.channels, changes(1, 0, 1, 1), "W9 new, M6 gone, TF1 the same list entry");
        assert_eq!(second.movies, changes(0, 0, 0, 2));
        assert_eq!(second.series, changes(0, 0, 0, 1));
        assert_eq!(second.categories, changes(0, 1, 0, 1));
        let read = |sql: &str| connection.query_row(sql, [], |row| row.get::<_, Option<String>>(0)).unwrap();
        assert_eq!(read("SELECT genre || '/' || plot FROM movies WHERE external_id = '10'").as_deref(), Some("Drame/Lu"));
        // The movie category renamed; W9 and its record added, TF1 written again, M6 deleted, Film B given
        // its digest (unchanged in the report, as in TypeScript): nothing else.
        assert_eq!(connection.total_changes() - before, 6, "unchanged rows are not written again");
        assert_eq!(read("SELECT language FROM channels WHERE name = 'FR: TF1'").as_deref(), Some("fr"), "a derived column that differs is written");
        assert_eq!(read("SELECT count(*) || '' FROM channels WHERE name = 'FR: M6'").as_deref(), Some("0"));
        assert_eq!(read("SELECT name FROM categories WHERE kind = 'movie'").as_deref(), Some("Action & Aventure"));
    }
}
