//! Writing an M3U playlist the core read, as `M3uImportRepository` does in TypeScript: at the first import
//! its categories, channels and provider records; at a refresh (`replaceM3uContent`) the same after the
//! playlist's channels and categories are deleted, each channel keeping the favorite mark and the last
//! viewing of the stored channel at the same address. The caller's transaction keeps the last valid
//! playlist until it commits.

use std::collections::{HashMap, HashSet};

use rusqlite::Connection;

use crate::database::{bind_cells, insert_rows, DatabaseError};
use crate::m3u::{comparable, StagedM3u, CHANNEL_WIDTH};
use crate::xtream::{Cell, PAYLOAD_INSERT};

/// What a refresh found: `createPlaylistSyncReport`.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, uniffi::Record)]
pub struct M3uChanges {
    pub added: u32,
    pub modified: u32,
    pub removed: u32,
    pub unchanged: u32,
}

const CATEGORY_INSERT: &str = "INSERT INTO categories (id, playlist_id, name, display_name, sort_name, kind, position) VALUES (?,?,?,?,?,?,?)";
const CHANNEL_INSERT: &str = "INSERT INTO channels (id, playlist_id, category_id, name, display_name, sort_name, stream_url, tvg_id, tvg_name, \
    logo_url, language, country, is_favorite, last_watched_at, provider_order) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)";

/// A stored channel, by its address: what the report compares, and what the new channel keeps.
struct Stored {
    comparable: String,
    favorite: bool,
    last_watched: Option<String>,
}

/// The first import's rows; returns the channels written.
pub(crate) fn store(connection: &Connection, staged: StagedM3u) -> Result<u32, DatabaseError> {
    write(connection, &staged, &HashMap::new())?;
    Ok(staged.channels.count as u32)
}

/// A refresh: the report, then the playlist's rows replaced.
pub(crate) fn replace(connection: &Connection, staged: StagedM3u) -> Result<M3uChanges, DatabaseError> {
    let playlist_id = staged.playlist_id.as_str();
    let mut stored = HashMap::new();
    {
        let mut statement = connection.prepare(
            "SELECT ch.name, ch.stream_url, c.name AS group_title, ch.tvg_id, ch.tvg_name, ch.logo_url, ch.language, ch.country, ch.is_favorite, ch.last_watched_at
             FROM channels ch LEFT JOIN categories c ON c.id = ch.category_id WHERE ch.playlist_id = ?",
        )?;
        let mut rows = statement.query([playlist_id])?;
        while let Some(row) = rows.next()? {
            let text = |index: usize| row.get_ref(index).ok().and_then(|value| value.as_str().ok()).map(str::to_string);
            let group = text(2).filter(|group| !group.is_empty()).unwrap_or_else(|| "Sans catégorie".into());
            let (name, tvg_id, tvg_name, logo, language, country) = (text(0), text(3), text(4), text(5), text(6), text(7));
            let favorite = row.get_ref(8)?.as_i64().is_ok_and(|value| value == 1);
            // The last channel at an address wins, as in a `Map` built from the rows.
            stored.insert(
                text(1).unwrap_or_default(),
                Stored {
                    comparable: comparable([name.as_deref(), Some(&group), tvg_id.as_deref(), tvg_name.as_deref(), logo.as_deref(), language.as_deref(), country.as_deref()]),
                    favorite,
                    last_watched: text(9),
                },
            );
        }
    }
    let mut changes = M3uChanges::default();
    let mut seen = HashSet::new();
    staged.compared.each(2, |cells| {
        let (Cell::Text(url), Cell::Text(incoming)) = (&cells[0], &cells[1]) else { return Ok::<_, DatabaseError>(()) };
        match stored.get(*url) {
            Some(previous) if seen.insert(url.to_string()) => {
                if previous.comparable == *incoming {
                    changes.unchanged += 1;
                } else {
                    changes.modified += 1;
                }
            }
            _ => changes.added += 1,
        }
        Ok(())
    })?;
    changes.removed = (stored.len() - seen.len()) as u32;
    connection.execute("DELETE FROM channels WHERE playlist_id = ?", [playlist_id])?;
    connection.execute("DELETE FROM categories WHERE playlist_id = ?", [playlist_id])?;
    write(connection, &staged, &stored)?;
    Ok(changes)
}

fn write(connection: &Connection, staged: &StagedM3u, stored: &HashMap<String, Stored>) -> Result<(), DatabaseError> {
    insert_rows(connection, CATEGORY_INSERT, &staged.categories, 7)?;
    let mut statement = connection.prepare(CHANNEL_INSERT)?;
    staged.channels.each(CHANNEL_WIDTH, |cells| {
        let mut row = cells.to_vec();
        if let Cell::Text(url) = cells[6] {
            if let Some(previous) = stored.get(url) {
                row[12] = Cell::Integer(i64::from(previous.favorite));
                row[13] = previous.last_watched.as_deref().map_or(Cell::Null, Cell::Text);
            }
        }
        bind_cells(&mut statement, &row)?;
        statement.raw_execute().map(|_| ())
    })?;
    insert_rows(connection, PAYLOAD_INSERT, &staged.payloads, 4)
}
