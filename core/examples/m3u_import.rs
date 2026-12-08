//! Writes an M3U playlist into a database as the app does on Android, for `scripts/verify-core-xtream.cjs`.
//! Usage: m3u_import <database> <playlist id> <region|-> <playlist.m3u> <charset|-> [--refresh]
//! The database must have the app's schema and the playlist row. Prints what the playlist held as JSON,
//! and with `--refresh` (the playlist's channels replaced) what changed.

use futures_executor::block_on;
use nexus_core::{native_memory, open_database, M3uReader};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let refresh = args.iter().any(|arg| arg == "--refresh");
    let args: Vec<&String> = args.iter().filter(|arg| *arg != "--refresh").collect();
    let [database, playlist, region, file, charset] = args.as_slice() else {
        return Err("usage: m3u_import <database> <playlist id> <region|-> <playlist.m3u> <charset|-> [--refresh]".into());
    };
    let some = |value: &String| (value.as_str() != "-").then(|| value.to_string());
    let db = block_on(open_database(database.to_string()))?;
    let started = std::time::Instant::now();
    let reader = M3uReader::new(playlist.to_string(), some(charset), some(region))?;
    for piece in std::fs::read(file)?.chunks(64 * 1024) {
        reader.push(piece.to_vec())?;
    }
    let summary = reader.finish()?;
    let read = started.elapsed();
    let held_mb = native_memory().rust_kb / 1024;
    block_on(db.exec("BEGIN IMMEDIATE".into()))?;
    let changes = if refresh { Some(block_on(db.replace_m3u(reader))?) } else { block_on(db.store_m3u(reader)).map(|_| None)? };
    block_on(db.exec("COMMIT".into()))?;
    eprintln!("m3u: {} channels, read {} ms ({held_mb} MB held), stored {} ms", summary.channels, read.as_millis(), (started.elapsed() - read).as_millis());
    let urls: Vec<String> = summary.epg_urls.iter().map(|url| format!("{url:?}")).collect();
    let mut out = format!(
        r#"{{"channels":{},"duplicates":{},"ignored":{},"epgUrls":[{}],"fingerprint":"{}""#,
        summary.channels, summary.duplicates, summary.ignored, urls.join(","), summary.fingerprint
    );
    if let Some(c) = changes {
        out.push_str(&format!(r#","changes":{{"added":{},"modified":{},"removed":{},"unchanged":{}}}"#, c.added, c.modified, c.removed, c.unchanged));
    }
    println!("{out}}}");
    block_on(db.close())?;
    Ok(())
}
