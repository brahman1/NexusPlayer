//! SQLite owned by the core. Each connection lives on a thread of its own: the app's calls return
//! promises and never block the JavaScript thread. Rows cross the bridge as one JSON text per call,
//! which JavaScript reads with `JSON.parse`, instead of one native value per cell.
//!
//! The behaviour follows expo-sqlite, which this replaces on the same database file: numbers with no
//! fractional part are bound as integers, booleans as 0 and 1, foreign keys start off on every
//! connection, and `run` steps through any rows a statement returns.

use std::collections::HashMap;
use std::fmt;
use std::io::Write as _;
use std::path::Path;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;

use futures_channel::oneshot;
use rusqlite::types::{Value, ValueRef};
use rusqlite::{params_from_iter, CachedStatement, Connection, Statement};

use crate::aggregate::{self, Pass};
use crate::m3u::M3uReader;
use crate::m3u_store::{self, M3uChanges};
use crate::refresh::{refresh_catalog, XtreamCatalogChanges};
use crate::xtream::{Cell, Rows, Staged, XtreamSectionReader, CATEGORY_INSERT, PAYLOAD_INSERT};

/// Short statements kept prepared per connection, the least recently used dropped first.
const STATEMENT_CACHE: usize = 64;
/// A statement longer than this (a chunked insert with thousands of parameters) is not kept after a one-off
/// call: each prepared copy holds hundreds of KB. One the app prepared stays until it finalizes it.
const LARGE_STATEMENT: usize = 2048;

static CONNECTIONS: AtomicU32 = AtomicU32::new(0);

/// SQLite's memory (bytes now, highest since the start) and the open connections, for `native_memory`.
pub(crate) fn memory() -> (i64, i64, u32) {
    // SAFETY: plain reads of SQLite's global counters.
    let (used, peak) = unsafe { (rusqlite::ffi::sqlite3_memory_used(), rusqlite::ffi::sqlite3_memory_highwater(0)) };
    (used, peak, CONNECTIONS.load(Ordering::Relaxed))
}

#[derive(Debug, PartialEq, uniffi::Error)]
#[uniffi(flat_error)]
pub enum DatabaseError {
    /// SQLite refused the statement; the message is SQLite's (« database is locked », a constraint…).
    Sqlite(String),
    /// The parameters are not a JSON list of nulls, booleans, numbers and texts.
    Parameters(String),
    /// The connection was closed, or its thread stopped.
    Closed,
}

impl fmt::Display for DatabaseError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            DatabaseError::Sqlite(message) => f.write_str(message),
            DatabaseError::Parameters(message) => write!(f, "invalid SQL parameters: {message}"),
            DatabaseError::Closed => f.write_str("database connection is closed"),
        }
    }
}

impl std::error::Error for DatabaseError {}

impl From<rusqlite::Error> for DatabaseError {
    fn from(error: rusqlite::Error) -> Self {
        DatabaseError::Sqlite(error.to_string())
    }
}

/// What a write did, as expo-sqlite's `runAsync` reports it.
#[derive(Debug, PartialEq, uniffi::Record)]
pub struct RunResult {
    pub changes: u32,
    /// A number on the JavaScript side (a row id stays far below 2^53).
    pub last_insert_row_id: f64,
}

/// A connection and the statements the app prepared on it (by text, with how many times each is held).
struct Session {
    connection: Connection,
    held: HashMap<String, u32>,
    /// The classification pass started on this connection (`start_aggregation`).
    aggregation: Option<Pass>,
}

impl Session {
    fn statement(&self, sql: &str) -> Result<CachedStatement<'_>, DatabaseError> {
        Ok(self.connection.prepare_cached(sql)?)
    }

    /// Back to the cache, unless it is a large statement the app has not prepared.
    fn done(&self, statement: CachedStatement<'_>, sql: &str) {
        if sql.len() > LARGE_STATEMENT && !self.held.contains_key(sql) {
            statement.discard();
        }
    }
}

type Work = Box<dyn FnOnce(&mut Session) + Send>;

enum Job {
    Work(Work),
    Close(oneshot::Sender<Result<(), DatabaseError>>),
}

/// A connection to a database file, served by its own thread in the order calls arrive.
#[derive(uniffi::Object)]
pub struct Database {
    jobs: Mutex<Option<mpsc::Sender<Job>>>,
}

/// Opens (or creates, with its folder) the database at `path`.
#[uniffi::export]
pub async fn open_database(path: String) -> Result<Arc<Database>, DatabaseError> {
    let (jobs, queue) = mpsc::channel::<Job>();
    let (ready, opened) = oneshot::channel();
    thread::Builder::new()
        .name("nexus-sqlite".into())
        .spawn(move || match open_connection(&path) {
            Ok(connection) => {
                CONNECTIONS.fetch_add(1, Ordering::Relaxed);
                let _ = ready.send(Ok(()));
                serve(Session { connection, held: HashMap::new(), aggregation: None }, queue);
                CONNECTIONS.fetch_sub(1, Ordering::Relaxed);
            }
            Err(error) => {
                let _ = ready.send(Err(error));
            }
        })
        .map_err(|error| DatabaseError::Sqlite(format!("cannot start the database thread: {error}")))?;
    opened.await.map_err(|_| DatabaseError::Closed)??;
    Ok(Arc::new(Database { jobs: Mutex::new(Some(jobs)) }))
}

fn open_connection(path: &str) -> Result<Connection, DatabaseError> {
    if let Some(folder) = Path::new(path).parent().filter(|folder| !folder.as_os_str().is_empty()) {
        std::fs::create_dir_all(folder)
            .map_err(|error| DatabaseError::Sqlite(format!("cannot create the database folder: {error}")))?;
    }
    let connection = Connection::open(path)?;
    connection.set_prepared_statement_cache_capacity(STATEMENT_CACHE);
    // The bundled SQLite turns foreign keys on by default; expo-sqlite's connections start without
    // them, and the app sets them on its write connections itself. expo-sqlite also kept SQLite's
    // temporary data (sorts, statement journals) in memory (`SQLITE_TEMP_STORE=2`); in files, each insert
    // into a table with many indexes costs several times more.
    connection.execute_batch("PRAGMA foreign_keys = OFF; PRAGMA temp_store = MEMORY")?;
    Ok(connection)
}

fn serve(mut session: Session, queue: mpsc::Receiver<Job>) {
    while let Ok(job) = queue.recv() {
        match job {
            Job::Work(work) => work(&mut session),
            Job::Close(reply) => {
                let closed = session.connection.close().map_err(|(_, error)| DatabaseError::from(error));
                let _ = reply.send(closed);
                return;
            }
        }
    }
}

impl Database {
    fn sender(&self) -> Result<mpsc::Sender<Job>, DatabaseError> {
        self.jobs.lock().map_err(|_| DatabaseError::Closed)?.clone().ok_or(DatabaseError::Closed)
    }

    async fn submit<T: Send + 'static>(
        &self,
        work: impl FnOnce(&mut Session) -> Result<T, DatabaseError> + Send + 'static,
    ) -> Result<T, DatabaseError> {
        let (reply, result) = oneshot::channel();
        let job = Job::Work(Box::new(move |session| {
            let _ = reply.send(work(session));
        }));
        self.sender()?.send(job).map_err(|_| DatabaseError::Closed)?;
        result.await.map_err(|_| DatabaseError::Closed)?
    }
}

#[uniffi::export]
impl Database {
    /// Runs one or more statements without parameters (migrations, PRAGMAs, `BEGIN`/`COMMIT`).
    pub async fn exec(&self, sql: String) -> Result<(), DatabaseError> {
        self.submit(move |session| Ok(session.connection.execute_batch(&sql)?)).await
    }

    /// Runs one statement to its end; `params` is a JSON list.
    pub async fn run(&self, sql: String, params: String) -> Result<RunResult, DatabaseError> {
        self.submit(move |session| run(session, &sql, &params)).await
    }

    /// Prepares a statement the app will run many times (`prepareAsync`): it stays prepared until `finalize`.
    pub async fn prepare(&self, sql: String) -> Result<(), DatabaseError> {
        self.submit(move |session| {
            drop(session.statement(&sql)?);
            *session.held.entry(sql).or_default() += 1;
            Ok(())
        })
        .await
    }

    /// Releases a statement from `prepare` (`finalizeAsync`).
    pub async fn finalize(&self, sql: String) -> Result<(), DatabaseError> {
        self.submit(move |session| {
            let Some(count) = session.held.get_mut(&sql) else { return Ok(()) };
            *count -= 1;
            if *count == 0 {
                session.held.remove(&sql);
                if let Ok(statement) = session.connection.prepare_cached(&sql) {
                    statement.discard();
                }
            }
            Ok(())
        })
        .await
    }

    /// Every row, as a JSON list of objects keyed by column name.
    pub async fn query(&self, sql: String, params: String) -> Result<String, DatabaseError> {
        self.submit(move |session| query(session, &sql, &params, usize::MAX)).await
    }

    /// The first row as a JSON object, or `null`: the statement is not stepped further.
    pub async fn query_first(&self, sql: String, params: String) -> Result<String, DatabaseError> {
        self.submit(move |session| {
            let rows = query(session, &sql, &params, 1)?;
            Ok(match rows.as_str() {
                "[]" => "null".to_string(),
                list => list[1..list.len() - 1].to_string(),
            })
        })
        .await
    }

    /// Writes a finished Xtream section (`XtreamSectionReader`) on this connection, inside the transaction the
    /// app opened: its categories, the provider records, then its channels, movies or series. Returns how
    /// many entries the section has.
    pub async fn store_xtream_section(&self, reader: Arc<XtreamSectionReader>) -> Result<u32, DatabaseError> {
        let staged = reader.take().map_err(|error| DatabaseError::Parameters(error.to_string()))?;
        self.submit(move |session| store_section(&session.connection, staged)).await
    }

    /// A refresh of an Xtream source from its three finished lists, on this connection (inside the app's
    /// transaction): only new and changed rows are written, and rows gone from the lists are deleted.
    pub async fn refresh_xtream_catalog(&self, live: Arc<XtreamSectionReader>, movies: Arc<XtreamSectionReader>, series: Arc<XtreamSectionReader>) -> Result<XtreamCatalogChanges, DatabaseError> {
        let take = |reader: &XtreamSectionReader| reader.take().map_err(|error| DatabaseError::Parameters(error.to_string()));
        let sections = [take(&live)?, take(&movies)?, take(&series)?];
        self.submit(move |session| refresh_catalog(&session.connection, sections)).await
    }

    /// Writes an M3U playlist the core read, at its first import, on this connection (inside the app's
    /// transaction, after the source row); returns the channels written.
    pub async fn store_m3u(&self, reader: Arc<M3uReader>) -> Result<u32, DatabaseError> {
        let staged = reader.take().map_err(|error| DatabaseError::Parameters(error.to_string()))?;
        self.submit(move |session| m3u_store::store(&session.connection, staged)).await
    }

    /// Replaces an M3U playlist's channels with those the core read, keeping favorites and last viewings
    /// by address; returns what changed.
    pub async fn replace_m3u(&self, reader: Arc<M3uReader>) -> Result<M3uChanges, DatabaseError> {
        let staged = reader.take().map_err(|error| DatabaseError::Parameters(error.to_string()))?;
        self.submit(move |session| m3u_store::replace(&session.connection, staged)).await
    }

    /// Starts a classification pass on this connection (`aggregate.rs`): `options` holds the rules, the channel
    /// directory, the viewer's channel corrections and what the app knows of the catalog.
    pub async fn start_aggregation(&self, options: String) -> Result<(), DatabaseError> {
        self.submit(move |session| {
            session.aggregation = Some(Pass::parse(&options)?);
            Ok(())
        })
        .await
    }

    /// Reads and normalizes the page after `cursor` of the pass started on this connection, outside any
    /// transaction, for the `aggregate_batch` of the same cursor. Returns the outcome so far as JSON;
    /// `skipped` when every source is unchanged and nothing needs writing.
    pub async fn prepare_aggregation(&self, cursor: String) -> Result<String, DatabaseError> {
        self.submit(move |session| {
            let pass = session.aggregation.as_mut().ok_or_else(|| DatabaseError::Parameters("no classification pass started".into()))?;
            aggregate::prepare_batch(&session.connection, pass, &cursor)
        })
        .await
    }

    /// One batch of the pass started on this connection, inside the transaction the app opened: the page
    /// after `cursor` (the one `prepare_aggregation` read, else read now) is normalized and written. `epoch`
    /// is the app's count of copies preferred by hand. Returns what the batch did, as JSON.
    pub async fn aggregate_batch(&self, cursor: String, epoch: f64) -> Result<String, DatabaseError> {
        self.submit(move |session| {
            let pass = session.aggregation.as_mut().ok_or_else(|| DatabaseError::Parameters("no classification pass started".into()))?;
            aggregate::aggregate_batch(&session.connection, pass, &cursor, epoch)
        })
        .await
    }

    /// Writes the guide programmes `reader` kept since the last call, in the transaction the app opened, as
    /// `syncXtreamGuide` did (`guide.rs`); `sync_stamp` marks them as this download's. Returns how many.
    pub async fn store_guide_programmes(&self, reader: Arc<crate::guide::XmltvReader>, playlist_id: String, sync_stamp: f64) -> Result<u32, DatabaseError> {
        let programmes = reader.take().map_err(|error| DatabaseError::Parameters(error.to_string()))?;
        self.submit(move |session| {
            let mut insert = session.connection.prepare_cached(
                "INSERT INTO epg_programmes (id, playlist_id, channel_tvg_id, title, description, starts_at, ends_at, sync_stamp) VALUES (?,?,?,?,?,?,?,?)
  ON CONFLICT(id) DO UPDATE SET title = excluded.title, description = excluded.description, ends_at = excluded.ends_at, sync_stamp = excluded.sync_stamp",
            )?;
            // A JavaScript number: an integer when it has no fraction.
            let stamp = if sync_stamp.fract() == 0.0 { rusqlite::types::Value::Integer(sync_stamp as i64) } else { rusqlite::types::Value::Real(sync_stamp) };
            for programme in &programmes {
                let id = crate::js::stable_id("epg", &format!("{playlist_id}:{}:{}", programme.channel, programme.starts_at));
                insert.execute(rusqlite::params![id, playlist_id, programme.channel, programme.title, programme.description, programme.starts_at, programme.ends_at, stamp])?;
            }
            Ok(programmes.len() as u32)
        })
        .await
    }

    /// One staging batch of a search index rebuild, inside the transaction the app opened: the words of the
    /// identities after `after` (at most `limit`) written to `search_documents_next` (`search.rs`). Returns
    /// `{count, last, ...timings}` as JSON.
    pub async fn stage_search_documents(&self, after: String, limit: u32) -> Result<String, DatabaseError> {
        self.submit(move |session| crate::search::stage_search_documents(&session.connection, &after, limit as usize)).await
    }

    /// Closes the connection once the calls already sent have run.
    pub async fn close(&self) -> Result<(), DatabaseError> {
        let sender = self.jobs.lock().map_err(|_| DatabaseError::Closed)?.take().ok_or(DatabaseError::Closed)?;
        let (reply, closed) = oneshot::channel();
        sender.send(Job::Close(reply)).map_err(|_| DatabaseError::Closed)?;
        closed.await.map_err(|_| DatabaseError::Closed)?
    }
}

fn store_section(connection: &Connection, staged: Staged) -> Result<u32, DatabaseError> {
    let Staged { section, categories, payloads, entities, .. } = staged;
    insert_rows(connection, CATEGORY_INSERT, &categories, 7)?;
    drop(categories);
    insert_rows(connection, PAYLOAD_INSERT, &payloads, 4)?;
    drop(payloads);
    insert_rows(connection, section.entity_insert(), &entities, section.width())?;
    Ok(entities.count as u32)
}

/// One statement prepared once and run for each row, without the JSON round trip of `run`.
pub(crate) fn insert_rows(connection: &Connection, sql: &str, rows: &Rows, width: usize) -> Result<(), DatabaseError> {
    let mut statement = connection.prepare(sql)?;
    rows.each(width, |cells| {
        bind_cells(&mut statement, cells)?;
        statement.raw_execute().map(|_| ())
    })?;
    Ok(())
}

pub(crate) fn bind_cells(statement: &mut Statement<'_>, cells: &[Cell<'_>]) -> rusqlite::Result<()> {
    for (index, cell) in cells.iter().enumerate() {
        match cell {
            Cell::Null => statement.raw_bind_parameter(index + 1, rusqlite::types::Null)?,
            Cell::Integer(value) => statement.raw_bind_parameter(index + 1, value)?,
            Cell::Real(value) => statement.raw_bind_parameter(index + 1, value)?,
            Cell::Text(value) => statement.raw_bind_parameter(index + 1, value)?,
        }
    }
    Ok(())
}

fn parameters(json: &str) -> Result<Vec<Value>, DatabaseError> {
    let list: Vec<serde_json::Value> =
        serde_json::from_str(if json.is_empty() { "[]" } else { json }).map_err(|error| DatabaseError::Parameters(error.to_string()))?;
    list.into_iter().map(|value| sql_value(&value).ok_or_else(|| DatabaseError::Parameters(format!("unsupported value {value}")))).collect()
}

/// A JavaScript value bound as expo-sqlite binds it; `None` for a list or an object.
pub(crate) fn sql_value(value: &serde_json::Value) -> Option<Value> {
    Some(match value {
        serde_json::Value::Null => Value::Null,
        serde_json::Value::Bool(flag) => Value::Integer((*flag).into()),
        serde_json::Value::Number(number) => match number.as_i64() {
            Some(integer) => Value::Integer(integer),
            None => {
                let real = number.as_f64().unwrap_or(f64::NAN);
                // Like expo-sqlite: a JavaScript number with no fractional part is an integer.
                if real.fract() == 0.0 && real.abs() < 9.2e18 { Value::Integer(real as i64) } else { Value::Real(real) }
            }
        },
        serde_json::Value::String(text) => Value::Text(text.clone()),
        _ => return None,
    })
}

fn run(session: &mut Session, sql: &str, params: &str) -> Result<RunResult, DatabaseError> {
    let values = parameters(params)?;
    let mut statement = session.statement(sql)?;
    let mut rows = statement.query(params_from_iter(values.iter()))?;
    while rows.next()?.is_some() {}
    drop(rows);
    session.done(statement, sql);
    let connection = &session.connection;
    Ok(RunResult { changes: connection.changes() as u32, last_insert_row_id: connection.last_insert_rowid() as f64 })
}

fn query(session: &mut Session, sql: &str, params: &str, limit: usize) -> Result<String, DatabaseError> {
    let values = parameters(params)?;
    let mut statement = session.statement(sql)?;
    let keys = column_keys(&statement);
    let mut rows = statement.query(params_from_iter(values.iter()))?;
    let mut out = Vec::with_capacity(256);
    out.push(b'[');
    let mut count = 0;
    while count < limit {
        let Some(row) = rows.next()? else { break };
        if count > 0 {
            out.push(b',');
        }
        out.push(b'{');
        for (index, key) in keys.iter().enumerate() {
            if index > 0 {
                out.push(b',');
            }
            out.extend_from_slice(key);
            write_value(&mut out, row.get_ref(index)?);
        }
        out.push(b'}');
        count += 1;
    }
    drop(rows);
    session.done(statement, sql);
    out.push(b']');
    // Every piece written is UTF-8: JSON syntax, serde_json's escaped texts, numbers.
    Ok(String::from_utf8(out).unwrap_or_default())
}

/// `"name":` for each column, encoded once per call.
fn column_keys(statement: &Statement<'_>) -> Vec<Vec<u8>> {
    statement
        .column_names()
        .map(|name| {
            let mut key = serde_json::to_vec(name).unwrap_or_else(|_| b"\"\"".to_vec());
            key.push(b':');
            key
        })
        .collect()
}

fn write_value(out: &mut Vec<u8>, value: ValueRef<'_>) {
    match value {
        ValueRef::Null => out.extend_from_slice(b"null"),
        ValueRef::Integer(integer) => {
            let _ = write!(out, "{integer}");
        }
        ValueRef::Real(real) if real.is_finite() => {
            let _ = serde_json::to_writer(&mut *out, &real);
        }
        ValueRef::Real(_) => out.extend_from_slice(b"null"),
        ValueRef::Text(bytes) => {
            let _ = serde_json::to_writer(&mut *out, &String::from_utf8_lossy(bytes));
        }
        // The schema has no blob; one would read as a list of bytes rather than fail the query.
        ValueRef::Blob(bytes) => {
            let _ = serde_json::to_writer(&mut *out, bytes);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use futures_executor::block_on;

    fn temp_path(dir: &tempfile::TempDir) -> String {
        dir.path().join("SQLite").join("test.db").to_string_lossy().into_owned()
    }

    #[test]
    fn reads_and_writes_like_expo_sqlite() {
        let dir = tempfile::tempdir().unwrap();
        let db = block_on(open_database(temp_path(&dir))).unwrap();
        block_on(db.exec("PRAGMA journal_mode = WAL; CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT, score REAL, note)".into())).unwrap();
        let first = block_on(db.run("INSERT INTO t (name, score, note) VALUES (?, ?, ?)".into(), r#"["A \"quoted\" é", 1.5, true]"#.into())).unwrap();
        assert_eq!(first, RunResult { changes: 1, last_insert_row_id: 1.0 });
        // 2.0 from JavaScript arrives as 2 and is an integer, as expo-sqlite binds it.
        block_on(db.run("INSERT INTO t (name, score, note) VALUES (?, ?, ?)".into(), "[null, 2.0, 3]".into())).unwrap();
        let rows = block_on(db.query("SELECT id, name, score, note, typeof(note) AS kind FROM t ORDER BY id".into(), "[]".into())).unwrap();
        assert_eq!(
            rows,
            r#"[{"id":1,"name":"A \"quoted\" é","score":1.5,"note":1,"kind":"integer"},{"id":2,"name":null,"score":2.0,"note":3,"kind":"integer"}]"#
        );
        assert_eq!(block_on(db.query_first("SELECT name FROM t WHERE id = ?".into(), "[1]".into())).unwrap(), r#"{"name":"A \"quoted\" é"}"#);
        assert_eq!(block_on(db.query_first("SELECT name FROM t WHERE id = ?".into(), "[9]".into())).unwrap(), "null");
        let updated = block_on(db.run("UPDATE t SET score = score + 1".into(), "".into())).unwrap();
        assert_eq!(updated.changes, 2);
        // A statement that returns rows still runs to its end.
        block_on(db.run("PRAGMA wal_checkpoint(TRUNCATE)".into(), "[]".into())).unwrap();
        block_on(db.close()).unwrap();
        assert_eq!(block_on(db.query("SELECT 1".into(), "[]".into())), Err(DatabaseError::Closed));
    }

    #[test]
    fn foreign_keys_and_temporary_files_start_like_expo_sqlite() {
        let dir = tempfile::tempdir().unwrap();
        let db = block_on(open_database(temp_path(&dir))).unwrap();
        assert_eq!(block_on(db.query_first("PRAGMA foreign_keys".into(), "[]".into())).unwrap(), r#"{"foreign_keys":0}"#);
        assert_eq!(block_on(db.query_first("PRAGMA temp_store".into(), "[]".into())).unwrap(), r#"{"temp_store":2}"#);
    }

    #[test]
    fn reports_sqlite_and_parameter_errors() {
        let dir = tempfile::tempdir().unwrap();
        let db = block_on(open_database(temp_path(&dir))).unwrap();
        block_on(db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT NOT NULL)".into())).unwrap();
        let error = block_on(db.run("INSERT INTO t (name) VALUES (?)".into(), "[null]".into())).unwrap_err();
        assert!(error.to_string().contains("NOT NULL constraint failed"), "{error}");
        assert!(matches!(block_on(db.run("INSERT INTO t (name) VALUES (?)".into(), r#"[{"a":1}]"#.into())), Err(DatabaseError::Parameters(_))));
        assert!(matches!(block_on(db.query("SELECT * FROM missing".into(), "[]".into())), Err(DatabaseError::Sqlite(_))));
        // The connection is still usable after errors, and a transaction rolls back.
        block_on(db.exec("BEGIN".into())).unwrap();
        block_on(db.run("INSERT INTO t (name) VALUES (?)".into(), r#"["kept?"]"#.into())).unwrap();
        block_on(db.exec("ROLLBACK".into())).unwrap();
        assert_eq!(block_on(db.query_first("SELECT COUNT(*) AS n FROM t".into(), "[]".into())).unwrap(), r#"{"n":0}"#);
    }

    #[test]
    fn a_second_connection_sees_committed_writes_and_waits_for_the_lock() {
        let dir = tempfile::tempdir().unwrap();
        let writer = block_on(open_database(temp_path(&dir))).unwrap();
        let reader = block_on(open_database(temp_path(&dir))).unwrap();
        block_on(writer.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; CREATE TABLE t (n INTEGER)".into())).unwrap();
        block_on(reader.exec("PRAGMA busy_timeout = 5000".into())).unwrap();
        block_on(writer.exec("BEGIN IMMEDIATE".into())).unwrap();
        block_on(writer.run("INSERT INTO t VALUES (1)".into(), "[]".into())).unwrap();
        // WAL: the reader is not blocked by the open write, and does not see it yet.
        assert_eq!(block_on(reader.query_first("SELECT COUNT(*) AS n FROM t".into(), "[]".into())).unwrap(), r#"{"n":0}"#);
        let blocked = thread::spawn({
            let reader = reader.clone();
            move || block_on(reader.run("INSERT INTO t VALUES (2)".into(), "[]".into()))
        });
        thread::sleep(std::time::Duration::from_millis(100));
        block_on(writer.exec("COMMIT".into())).unwrap();
        blocked.join().unwrap().unwrap();
        assert_eq!(block_on(writer.query("SELECT n FROM t ORDER BY n".into(), "[]".into())).unwrap(), r#"[{"n":1},{"n":2}]"#);
    }

    #[test]
    fn large_one_off_statements_are_released_and_prepared_ones_kept_until_finalized() {
        let dir = tempfile::tempdir().unwrap();
        let db = block_on(open_database(temp_path(&dir))).unwrap();
        block_on(db.exec("CREATE TABLE t (a INTEGER)".into())).unwrap();
        let large = format!("INSERT INTO t VALUES {}", vec!["(?)"; 1000].join(","));
        let params = serde_json::to_string(&(0..1000).collect::<Vec<_>>()).unwrap();
        let statements = |db: &Database| {
            let (reply, result) = oneshot::channel();
            let job = Job::Work(Box::new(move |session: &mut Session| {
                let mut found = 0;
                // SAFETY: walks the connection's prepared statements without using them.
                unsafe {
                    let handle = session.connection.handle();
                    let mut statement = rusqlite::ffi::sqlite3_next_stmt(handle, std::ptr::null_mut());
                    while !statement.is_null() {
                        found += 1;
                        statement = rusqlite::ffi::sqlite3_next_stmt(handle, statement);
                    }
                }
                let _ = reply.send(found);
            }));
            db.sender().unwrap().send(job).unwrap();
            block_on(result).unwrap()
        };
        let before = statements(&db);
        block_on(db.run(large.clone(), params.clone())).unwrap();
        assert_eq!(statements(&db), before, "a one-off large statement is not kept");
        block_on(db.prepare(large.clone())).unwrap();
        block_on(db.run(large.clone(), params.clone())).unwrap();
        block_on(db.run(large.clone(), params.clone())).unwrap();
        assert_eq!(statements(&db), before + 1, "a prepared statement stays");
        block_on(db.finalize(large.clone())).unwrap();
        assert_eq!(statements(&db), before, "and goes once finalized");
        assert_eq!(block_on(db.query_first("SELECT COUNT(*) AS n FROM t".into(), "[]".into())).unwrap(), r#"{"n":3000}"#);
    }

    #[test]
    fn json_functions_and_large_chunked_inserts_work() {
        let dir = tempfile::tempdir().unwrap();
        let db = block_on(open_database(temp_path(&dir))).unwrap();
        block_on(db.exec("CREATE TABLE t (a TEXT, b INTEGER)".into())).unwrap();
        let tuples = vec!["(?,?)"; 2000].join(",");
        let params: Vec<serde_json::Value> = (0..2000).flat_map(|i| [serde_json::json!(format!("{{\"n\":{i}}}")), serde_json::json!(i)]).collect();
        let sql = format!("INSERT INTO t VALUES {tuples}");
        for _ in 0..2 {
            block_on(db.run(sql.clone(), serde_json::to_string(&params).unwrap())).unwrap();
        }
        assert_eq!(
            block_on(db.query_first("SELECT COUNT(*) AS n, SUM(json_extract(a, '$.n')) AS s FROM t".into(), "[]".into())).unwrap(),
            r#"{"n":4000,"s":3998000}"#
        );
    }
}
