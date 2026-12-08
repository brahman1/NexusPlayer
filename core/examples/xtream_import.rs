//! Writes Xtream sections into a database as the app does on Android, for `scripts/verify-core-xtream.cjs`.
//! Usage: xtream_import <database> <playlist id> <region|-> (<live|vod|series> <categories.json> <list.json>)...
//! The database must have the app's schema and the playlist row. Each section is one transaction.
//! With `--refresh` before the sections (Live, movies then series), they refresh the stored catalog in one
//! transaction instead, and what changed is printed as JSON.

use futures_executor::block_on;
use nexus_core::{native_memory, open_database, XtreamSectionReader};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let refresh = args.iter().any(|arg| arg == "--refresh");
    let args: Vec<String> = args.into_iter().filter(|arg| arg != "--refresh").collect();
    let [database, playlist, region, sections @ ..] = args.as_slice() else {
        return Err("usage: xtream_import <database> <playlist id> <region|-> (<section> <categories.json> <list.json>)...".into());
    };
    let region = (region != "-").then(|| region.clone());
    let db = block_on(open_database(database.clone()))?;
    // Settings to compare, as the app's connection has them (`PRAGMA cache_size = …; …`).
    if let Ok(pragmas) = std::env::var("XTREAM_PRAGMAS") {
        block_on(db.exec(pragmas))?;
    }
    let mut readers = Vec::new();
    for section in sections.chunks(3) {
        let [name, categories, list] = section else { return Err("each section needs its categories and its list".into()) };
        let started = std::time::Instant::now();
        let reader = XtreamSectionReader::new(name.clone(), playlist.clone(), std::fs::read_to_string(categories)?, region.clone(), 0)?;
        for piece in std::fs::read(list)?.chunks(64 * 1024) {
            reader.push(piece.to_vec())?;
        }
        let count = reader.finish()?;
        let read = started.elapsed();
        let held_mb = native_memory().rust_kb / 1024;
        if refresh {
            eprintln!("{name}: {count} entries, read {} ms ({held_mb} MB held)", read.as_millis());
            readers.push(reader);
            continue;
        }
        block_on(db.exec("BEGIN IMMEDIATE".into()))?;
        block_on(db.store_xtream_section(reader))?;
        block_on(db.exec("COMMIT".into()))?;
        eprintln!("{name}: {count} entries, read {} ms ({held_mb} MB held), stored {} ms", read.as_millis(), (started.elapsed() - read).as_millis());
    }
    if let [live, movies, series] = readers.as_slice() {
        let started = std::time::Instant::now();
        block_on(db.exec("BEGIN IMMEDIATE".into()))?;
        let changes = block_on(db.refresh_xtream_catalog(live.clone(), movies.clone(), series.clone()))?;
        block_on(db.exec("COMMIT".into()))?;
        eprintln!("refreshed in {} ms ({} MB held at most)", started.elapsed().as_millis(), native_memory().rust_kb / 1024);
        let counts = |c: &nexus_core::XtreamChanges| format!(r#"{{"added":{},"modified":{},"removed":{},"unchanged":{}}}"#, c.added, c.modified, c.removed, c.unchanged);
        println!(r#"{{"categories":{},"channels":{},"movies":{},"series":{}}}"#, counts(&changes.categories), counts(&changes.channels), counts(&changes.movies), counts(&changes.series));
    } else if refresh {
        return Err("a refresh needs the Live, movie and series lists".into());
    }
    block_on(db.close())?;
    Ok(())
}
