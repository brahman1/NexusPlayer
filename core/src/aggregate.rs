//! The classification pass, one batch per call, ported from `rebuildBatches` and `AggregationBatch`
//! (`src/repositories/AggregationRepository.ts`): a page of provider entries is read, normalized
//! (`normalize.rs`), linked to the channel directory, matched to the identities already known and written,
//! inside the transaction the app opened. The app keeps the loop around it: the revision checks, the word
//! index, the clocks and the cursor.
//!
//! The rows written must be those of the TypeScript pass: `scripts/verify-core-xtream.cjs` runs both on
//! copies of the same database and compares the tables. The working values are JSON objects (key order and
//! `JSON.stringify` as in JavaScript); `undefined` is a missing key.

use std::borrow::Cow;
use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use rusqlite::types::{Value as Sql, ValueRef};
use rusqlite::{params_from_iter, Connection};
use serde_json::{Map, Value};
use unicode_normalization::UnicodeNormalization;

use crate::database::{sql_value, DatabaseError};
use crate::js;
use crate::normalize::{self, Config};

type Object = Map<String, Value>;

fn input_error(message: impl std::fmt::Display) -> DatabaseError {
    DatabaseError::Parameters(message.to_string())
}

fn sql_error(error: rusqlite::Error) -> DatabaseError {
    DatabaseError::from(error)
}

/// A channel of the reviewed directory (`channelDirectory.ts`).
#[derive(Clone)]
struct Reference {
    id: String,
    name: String,
    theme: Value,
    country: Option<String>,
}

/// Genres of identities created by this pass, kept in memory (`PassGenres`).
#[derive(Default)]
struct PassGenres {
    epoch: f64,
    created: HashSet<String>,
    elsewhere: HashSet<String>,
    genres: HashMap<String, Vec<String>>,
}

impl PassGenres {
    fn create(&mut self, id: &str) {
        self.created.insert(id.to_string());
    }

    fn leave(&mut self, id: &str) {
        self.elsewhere.insert(id.to_string());
        self.genres.remove(id);
    }

    fn add(&mut self, id: &str, genres: &[Value]) {
        if !self.created.contains(id) || self.elsewhere.contains(id) {
            return;
        }
        if !genres.iter().all(Value::is_string) {
            self.leave(id);
            return;
        }
        let known = self.genres.entry(id.to_string()).or_default();
        for genre in genres.iter().filter_map(Value::as_str) {
            if !known.iter().any(|existing| existing == genre) {
                known.push(genre.to_string());
            }
        }
    }

    fn of(&self, id: &str, epoch: f64) -> Option<Vec<String>> {
        if epoch != self.epoch {
            return None;
        }
        (self.created.contains(id) && !self.elsewhere.contains(id)).then(|| self.genres.get(id).cloned().unwrap_or_default())
    }
}

/// What a pass needs besides the database, sent once by the app (`startAggregation`).
pub(crate) struct Pass {
    config: Config,
    rules_version: String,
    /// `${JSON.stringify(rules.version)},${JSON.stringify(CHANNEL_DIRECTORY_VERSION)}`.
    versions: String,
    high: f64,
    medium: f64,
    directory: HashMap<String, Reference>,
    corrections: Object,
    preferred: String,
    any_unavailable: bool,
    payload_fields: Vec<String>,
    batch: usize,
    genres: PassGenres,
    /// The page `prepare_batch` read, kept for the `aggregate_batch` of the same cursor.
    prepared: Option<Prepared>,
}

impl Pass {
    pub(crate) fn parse(json: &str) -> Result<Pass, DatabaseError> {
        let options: Object = serde_json::from_str(json).map_err(input_error)?;
        let rules = options.get("rules").cloned().unwrap_or(Value::Null);
        let config = Config::parse(&serde_json::to_string(&rules).map_err(input_error)?).map_err(input_error)?;
        let rules_version = js::stringify(rules.get("version").unwrap_or(&Value::Null));
        let directory_version = js::stringify(options.get("directoryVersion").unwrap_or(&Value::Null));
        let mut directory = HashMap::new();
        for entry in options.get("directory").and_then(Value::as_array).into_iter().flatten() {
            let (Some(key), Some(reference)) = (entry.get(0).and_then(Value::as_str), entry.get(1)) else { continue };
            directory.insert(
                key.to_string(),
                Reference {
                    id: reference.get("id").and_then(Value::as_str).unwrap_or_default().to_string(),
                    name: reference.get("name").and_then(Value::as_str).unwrap_or_default().to_string(),
                    theme: reference.get("theme").cloned().unwrap_or(Value::Null),
                    country: reference.get("country").and_then(Value::as_str).filter(|country| !country.is_empty()).map(str::to_string),
                },
            );
        }
        Ok(Pass {
            config,
            versions: format!("{rules_version},{directory_version}"),
            rules_version,
            high: rules.get("high").and_then(Value::as_f64).unwrap_or(100.0),
            medium: rules.get("medium").and_then(Value::as_f64).unwrap_or(100.0),
            directory,
            corrections: options.get("corrections").and_then(Value::as_object).cloned().unwrap_or_default(),
            preferred: options.get("preferredLanguage").and_then(Value::as_str).unwrap_or_default().to_string(),
            any_unavailable: options.get("anyUnavailable").and_then(Value::as_bool).unwrap_or(true),
            payload_fields: options
                .get("payloadFields")
                .and_then(Value::as_array)
                .map(|fields| fields.iter().filter_map(Value::as_str).map(str::to_string).collect())
                .unwrap_or_default(),
            batch: options.get("batch").and_then(Value::as_u64).unwrap_or(1024).max(1) as usize,
            genres: PassGenres { epoch: options.get("epoch").and_then(Value::as_f64).unwrap_or(0.0), ..PassGenres::default() },
            prepared: None,
        })
    }

    /// `sameSource`: the stored row needs no new pass. A row written before `raw_hash` has none.
    fn same_source(&self, fingerprint: &str, stored_hash: Option<i64>, kind: &str, raw_hash: i64, correction: &str) -> bool {
        let fingerprint: Cow<'_, str> = if kind == "channel" { Cow::Borrowed(fingerprint) } else { self.other_directory(fingerprint) };
        fingerprint == format!("[{},{}]", self.versions, correction) && stored_hash == Some(raw_hash)
    }

    /// `fingerprint.replace(/^\[<rules>,\d+,/, '[<versions>,')`: another directory version counts only for channels.
    fn other_directory<'a>(&self, fingerprint: &'a str) -> Cow<'a, str> {
        if let Some(rest) = fingerprint.strip_prefix('[').and_then(|rest| rest.strip_prefix(self.rules_version.as_str())).and_then(|rest| rest.strip_prefix(',')) {
            let digits = rest.bytes().take_while(u8::is_ascii_digit).count();
            if digits > 0 && rest.as_bytes().get(digits) == Some(&b',') {
                return Cow::Owned(format!("[{}{}", self.versions, &rest[digits..]));
            }
        }
        Cow::Borrowed(fingerprint)
    }

    fn lookup_channel(&self, name: &str) -> Option<Reference> {
        self.directory.get(&directory_key(name)).cloned()
    }
}

/// `key` of `channelDirectory.ts`.
fn directory_key(value: &str) -> String {
    let stripped: String = value
        .nfkd()
        .filter(|c| !matches!(c, '\u{300}'..='\u{36F}' | '\u{64B}'..='\u{65F}' | '\u{670}'))
        .map(|c| if matches!(c, 'أ' | 'إ' | 'آ') { 'ا' } else { c })
        .filter(|c| c.is_ascii_digit() || *c == '+' || (!c.is_ascii() && is_letter(*c)) || c.is_ascii_alphabetic())
        .collect();
    stripped.to_lowercase()
}

fn is_letter(c: char) -> bool {
    static LETTER: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| regex::Regex::new(r"^\p{L}$").expect("valid pattern"));
    let mut buffer = [0; 4];
    LETTER.is_match(c.encode_utf8(&mut buffer))
}

/// `value.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()`.
fn latin_key(value: &str) -> String {
    value.nfkd().filter(|c| !matches!(c, '\u{300}'..='\u{36F}')).collect::<String>().to_lowercase()
}

/// `String(value)` for the values a title can hold.
fn js_string(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Number(number) => js::number_text(number.as_f64().unwrap_or(f64::NAN)),
        Value::Bool(flag) => flag.to_string(),
        Value::Null => "null".into(),
        Value::Array(items) => items.iter().map(|item| if item.is_null() { String::new() } else { js_string(item) }).collect::<Vec<_>>().join(","),
        Value::Object(_) => "[object Object]".into(),
    }
}

fn truthy(value: Option<&Value>) -> bool {
    normalize::truthy(value)
}

/// `a === b` for JSON values (`None` is `undefined`); objects and lists are never equal.
fn strict(a: Option<&Value>, b: Option<&Value>) -> bool {
    match (a, b) {
        (None, None) | (Some(Value::Null), Some(Value::Null)) => true,
        (Some(Value::Bool(x)), Some(Value::Bool(y))) => x == y,
        (Some(Value::Number(x)), Some(Value::Number(y))) => x.as_f64() == y.as_f64(),
        (Some(Value::String(x)), Some(Value::String(y))) => x == y,
        _ => false,
    }
}

fn not_null(value: Option<&Value>) -> bool {
    !matches!(value, Some(Value::Null))
}

fn text<'a>(object: &'a Object, key: &str) -> &'a str {
    object.get(key).and_then(Value::as_str).unwrap_or_default()
}

fn number(value: Option<&Value>) -> Option<f64> {
    value.and_then(Value::as_f64)
}

fn meta_field<'a>(object: &'a Object, field: &str) -> Option<&'a Value> {
    object.get("metadata")?.get(field)
}

fn meta_value<'a>(object: &'a Object, field: &str) -> Option<&'a Value> {
    meta_field(object, field)?.get("value")
}

fn metadata_mut(object: &mut Object) -> &mut Object {
    if !object.get("metadata").is_some_and(Value::is_object) {
        object.insert("metadata".into(), Value::Object(Map::new()));
    }
    object.get_mut("metadata").and_then(Value::as_object_mut).expect("metadata object")
}

fn meta(value: Value, origin: &str, confidence: u32, verified: bool) -> Value {
    let mut entry = Map::new();
    entry.insert("value".into(), value);
    entry.insert("origin".into(), Value::String(origin.into()));
    entry.insert("confidence".into(), Value::from(confidence));
    entry.insert("verified".into(), Value::Bool(verified));
    Value::Object(entry)
}

fn bind(value: Option<&Value>) -> Sql {
    value.and_then(sql_value).unwrap_or(Sql::Null)
}

fn text_sql(value: &str) -> Sql {
    Sql::Text(value.to_string())
}

fn optional_text_sql(value: Option<&str>) -> Sql {
    value.map_or(Sql::Null, text_sql)
}

fn json_of(value: ValueRef<'_>) -> Value {
    match value {
        ValueRef::Null | ValueRef::Blob(_) => Value::Null,
        ValueRef::Integer(integer) => Value::from(integer),
        ValueRef::Real(real) => normalize::number_value(real),
        ValueRef::Text(bytes) => Value::String(String::from_utf8_lossy(bytes).into_owned()),
    }
}

fn number_of(value: ValueRef<'_>) -> Option<f64> {
    match value {
        ValueRef::Integer(integer) => Some(integer as f64),
        ValueRef::Real(real) => Some(real),
        _ => None,
    }
}

fn text_of(value: ValueRef<'_>) -> Option<String> {
    match value {
        ValueRef::Text(bytes) => Some(String::from_utf8_lossy(bytes).into_owned()),
        ValueRef::Integer(integer) => Some(integer.to_string()),
        ValueRef::Real(real) => Some(js::number_text(real)),
        _ => None,
    }
}

fn now_iso() -> String {
    let milliseconds = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0.0, |elapsed| elapsed.as_millis() as f64);
    js::iso_date(milliseconds).unwrap_or_default()
}

/// `JSON.stringify([playlist, kind, id])`.
fn source_id(playlist: &str, kind: &str, id: &str) -> String {
    js::stringify(&Value::Array(vec![Value::String(playlist.into()), Value::String(kind.into()), Value::String(id.into())]))
}

fn placeholders(count: usize) -> String {
    vec!["?"; count].join(",")
}

/// `runValues`: one multi-row statement per chunk of about 4,000 parameters.
fn run_values(connection: &Connection, head: &str, rows: &[Vec<Sql>], tail: &str) -> Result<(), DatabaseError> {
    let Some(first) = rows.first() else { return Ok(()) };
    let width = first.len();
    let size = (4000 / width).max(1);
    let tuple = format!("({})", placeholders(width));
    for chunk in rows.chunks(size) {
        let sql = format!("{head}{}{tail}", vec![tuple.as_str(); chunk.len()].join(","));
        let mut statement = connection.prepare_cached(&sql).map_err(sql_error)?;
        statement.execute(params_from_iter(chunk.iter().flatten())).map_err(sql_error)?;
    }
    Ok(())
}

fn execute(connection: &Connection, sql: &str, params: &[Sql]) -> Result<usize, DatabaseError> {
    let mut statement = connection.prepare_cached(sql).map_err(sql_error)?;
    statement.execute(params_from_iter(params.iter())).map_err(sql_error)
}

fn first_text(connection: &Connection, sql: &str, params: &[Sql]) -> Result<Option<String>, DatabaseError> {
    let mut statement = connection.prepare_cached(sql).map_err(sql_error)?;
    let mut rows = statement.query(params_from_iter(params.iter())).map_err(sql_error)?;
    Ok(match rows.next().map_err(sql_error)? {
        Some(row) => text_of(row.get_ref(0).map_err(sql_error)?),
        None => None,
    })
}

const LEGACY_SECTIONS: [&str; 4] = [
    "
 SELECT '0:'||m.id AS page_key,m.id,m.playlist_id,m.name,'channel' AS kind,m.stream_url AS url,NULL AS provider_id,m.language,m.country,
   NULL AS year,NULL AS genre,NULL AS season,NULL AS episode,NULL AS parent_id,NULL AS parent_name,NULL AS duration,m.tvg_id,m.is_favorite FROM channels m
 ",
    "SELECT '1:'||m.id AS page_key,m.id,m.playlist_id,m.name,'movie' AS kind,m.stream_url AS url,m.external_id AS provider_id,NULL AS language,NULL AS country,m.release_year AS year,m.genre,NULL AS season,NULL AS episode,NULL AS parent_id,NULL AS parent_name,NULL AS duration,NULL AS tvg_id,m.is_favorite FROM movies m
   WHERE NOT EXISTS(SELECT 1 FROM aggregation_materialized x WHERE x.kind='movie' AND x.legacy_id=m.id)
 ",
    "SELECT '2:'||m.id AS page_key,m.id,m.playlist_id,m.name,'series' AS kind,NULL AS url,m.external_id AS provider_id,NULL AS language,NULL AS country,m.release_year AS year,m.genre,NULL AS season,NULL AS episode,NULL AS parent_id,NULL AS parent_name,NULL AS duration,NULL AS tvg_id,m.is_favorite FROM series m
   WHERE NOT EXISTS(SELECT 1 FROM aggregation_materialized x WHERE x.kind='series' AND x.legacy_id=m.id)
 ",
    "SELECT '3:'||m.id AS page_key,m.id,s.playlist_id,m.name,'episode' AS kind,m.stream_url AS url,NULL AS provider_id,NULL AS language,NULL AS country,s.release_year AS year,s.genre,m.season_number AS season,m.episode_number AS episode,m.series_id AS parent_id,s.name AS parent_name,m.duration_seconds AS duration,NULL AS tvg_id,0 AS is_favorite FROM episodes m JOIN series s ON s.id=m.series_id
   WHERE NOT EXISTS(SELECT 1 FROM aggregation_materialized x WHERE x.kind='episode' AND x.legacy_id=m.id)",
];

/// A provider entry of a page (`Row` of `rebuildBatches`), with its cells as JavaScript reads them.
struct Row {
    page_key: String,
    cells: Object,
}

impl Row {
    fn get(&self, column: &str) -> Option<&Value> {
        self.cells.get(column)
    }

    fn text(&self, column: &str) -> String {
        match self.get(column) {
            Some(Value::String(text)) => text.clone(),
            Some(Value::Null) | None => String::new(),
            Some(other) => js_string(other),
        }
    }
}

/// `page`: the entries after `cursor`, channels, then movies, series and episodes.
fn page(connection: &Connection, cursor: &str, limit: usize) -> Result<Vec<Row>, DatabaseError> {
    let mut rows = Vec::new();
    let first = cursor.as_bytes().first().map_or(0, |digit| digit.wrapping_sub(b'0') as usize);
    let mut section = first;
    while section < LEGACY_SECTIONS.len() && rows.len() < limit {
        let sql = format!(
            "WITH raw AS ({}) SELECT raw.*,p.source_kind,
    COALESCE(c.name,'') AS category,pl.payload FROM raw JOIN playlists p ON p.id=raw.playlist_id
    LEFT JOIN aggregation_payloads pl ON pl.playlist_id=raw.playlist_id AND pl.kind=raw.kind AND pl.legacy_id=raw.id
    LEFT JOIN categories c ON c.id=CASE raw.kind
      WHEN 'channel' THEN (SELECT category_id FROM channels WHERE id=raw.id)
      WHEN 'movie' THEN (SELECT category_id FROM movies WHERE id=raw.id)
      WHEN 'series' THEN (SELECT category_id FROM series WHERE id=raw.id) END
    WHERE raw.id>? ORDER BY raw.id LIMIT ?",
            LEGACY_SECTIONS[section]
        );
        let after = if section == first { cursor.get(2..).unwrap_or_default() } else { "" };
        let mut statement = connection.prepare_cached(&sql).map_err(sql_error)?;
        let names: Vec<String> = statement.column_names().map(str::to_string).collect();
        let mut found = statement.query(rusqlite::params![after, (limit - rows.len()) as i64]).map_err(sql_error)?;
        while let Some(row) = found.next().map_err(sql_error)? {
            let mut cells = Map::new();
            for (index, name) in names.iter().enumerate() {
                cells.insert(name.clone(), json_of(row.get_ref(index).map_err(sql_error)?));
            }
            let page_key = cells.get("page_key").map(js_string).unwrap_or_default();
            rows.push(Row { page_key, cells });
        }
        section += 1;
    }
    Ok(rows)
}

/// `parsePayload`.
fn parse_payload(value: Option<&Value>) -> Object {
    let text = value.and_then(Value::as_str).unwrap_or("{}");
    match serde_json::from_str::<Value>(text) {
        Ok(Value::Object(object)) => object,
        _ => Map::new(),
    }
}

/// A source of the page (`RawContent`): the fields the persist loop reads and the object normalization reads
/// (`normalizationInput`), hashed into `raw_hash`.
struct Raw {
    source_id: String,
    playlist_id: String,
    kind: String,
    id: String,
    provider_id: Value,
    name: Value,
    category: Value,
    url: Option<Value>,
    tvg_id: Value,
    genre: Value,
    parent_id: Value,
    parent_name: Value,
    is_favorite: bool,
    input: Object,
}

fn raw_content(row: &Row, payload_fields: &[String]) -> Raw {
    let playlist_id = row.text("playlist_id");
    let kind = row.text("kind");
    let id = row.text("id");
    let source_id = source_id(&playlist_id, &kind, &id);
    let cell = |column: &str| row.get(column).cloned().unwrap_or(Value::Null);
    let xtream = row.get("source_kind").and_then(Value::as_str) == Some("xtream");
    let mut payload = parse_payload(row.get("payload"));
    payload.insert("parentName".into(), cell("parent_name"));
    let mut input_payload = Map::new();
    for field in payload_fields.iter().map(String::as_str).chain(["parentName"]) {
        if let Some(value) = payload.get(field) {
            input_payload.insert(field.into(), value.clone());
        }
    }
    let url = cell("url");
    let mut input = Map::new();
    input.insert("sourceId".into(), Value::String(source_id.clone()));
    input.insert("playlistId".into(), cell("playlist_id"));
    input.insert("legacyKind".into(), cell("kind"));
    input.insert("legacyId".into(), cell("id"));
    input.insert("sourceKind".into(), cell("source_kind"));
    input.insert("providerId".into(), cell("provider_id"));
    input.insert("name".into(), cell("name"));
    input.insert("category".into(), cell("category"));
    if !url.is_null() {
        input.insert("url".into(), url.clone());
    }
    input.insert("tvgId".into(), cell("tvg_id"));
    input.insert("language".into(), if xtream { Value::Null } else { cell("language") });
    input.insert("country".into(), if xtream { Value::Null } else { cell("country") });
    input.insert("year".into(), cell("year"));
    input.insert("genre".into(), cell("genre"));
    input.insert("season".into(), cell("season"));
    input.insert("episode".into(), cell("episode"));
    input.insert("duration".into(), cell("duration"));
    input.insert("parentId".into(), cell("parent_id"));
    input.insert("payload".into(), Value::Object(input_payload));
    Raw {
        source_id,
        playlist_id,
        kind,
        id,
        provider_id: cell("provider_id"),
        name: cell("name"),
        category: cell("category"),
        url: (!url.is_null()).then_some(url),
        tvg_id: cell("tvg_id"),
        genre: cell("genre"),
        parent_id: cell("parent_id"),
        parent_name: cell("parent_name"),
        is_favorite: truthy(row.get("is_favorite")),
        input,
    }
}

/// A row of `canonical_contents` as the pass reads it (`CanonicalRow`).
#[derive(Clone)]
struct CanonicalRow {
    rid: i64,
    id: String,
    kind: String,
    search_key: String,
    release_year: Option<f64>,
    parent_id: Option<String>,
    season_number: Option<f64>,
    episode_number: Option<f64>,
    episode_end: Option<f64>,
    metadata_json: String,
    provider_ref: Option<String>,
}

const CANONICAL_COLUMNS: &str = "rowid AS rid,id,kind,search_key,release_year,parent_id,season_number,episode_number,episode_end,metadata_json,provider_ref";

fn canonical_rows(connection: &Connection, sql: &str, params: &[Sql]) -> Result<Vec<CanonicalRow>, DatabaseError> {
    let mut statement = connection.prepare_cached(sql).map_err(sql_error)?;
    let mut rows = statement.query(params_from_iter(params.iter())).map_err(sql_error)?;
    let mut out = Vec::new();
    while let Some(row) = rows.next().map_err(sql_error)? {
        let cell = |index: usize| row.get_ref(index).map_err(sql_error);
        out.push(CanonicalRow {
            rid: cell(0)?.as_i64().unwrap_or_default(),
            id: text_of(cell(1)?).unwrap_or_default(),
            kind: text_of(cell(2)?).unwrap_or_default(),
            search_key: text_of(cell(3)?).unwrap_or_default(),
            release_year: number_of(cell(4)?),
            parent_id: text_of(cell(5)?),
            season_number: number_of(cell(6)?),
            episode_number: number_of(cell(7)?),
            episode_end: number_of(cell(8)?),
            metadata_json: text_of(cell(9)?).unwrap_or_default(),
            provider_ref: text_of(cell(10)?),
        });
    }
    Ok(out)
}

fn by_index_order(a: &CanonicalRow, b: &CanonicalRow) -> Ordering {
    match (a.release_year, b.release_year) {
        (x, y) if x == y => a.rid.cmp(&b.rid),
        (None, _) => Ordering::Less,
        (_, None) => Ordering::Greater,
        (Some(x), Some(y)) => x.partial_cmp(&y).unwrap_or(Ordering::Equal),
    }
}

/// `providerRef`: only movies and series are grouped by their provider reference.
fn provider_ref(value: &Object) -> Option<String> {
    matches!(text(value, "kind"), "movie" | "series").then(|| value.get("tmdbHint").and_then(Value::as_str).map(str::to_string)).flatten()
}

enum AssignmentOp {
    Delete { keep_tmdb: bool },
    Explicit { genres: Vec<Value>, origin: &'static str, confidence: i64 },
    Sources { origin: &'static str, confidence: i64 },
}

const CANONICAL_UPSERT_HEAD: &str = "canonical_contents(id,kind,title,search_key,release_year,parent_id,season_number,episode_number,episode_end,metadata_json,status,adult,created_at,updated_at,provider_ref)";
const CANONICAL_UPSERT_TAIL: &str = "ON CONFLICT(id) DO UPDATE SET title=excluded.title,search_key=excluded.search_key,
    release_year=excluded.release_year,parent_id=excluded.parent_id,season_number=excluded.season_number,episode_number=excluded.episode_number,
    episode_end=excluded.episode_end,metadata_json=excluded.metadata_json,adult=excluded.adult,updated_at=excluded.updated_at,provider_ref=excluded.provider_ref";
/// `sourceUpsertHead`/`Tail`: the fields screens read in columns, `raw_json` and `normalized_json` left empty.
const SOURCE_UPSERT_HEAD: &str = "INSERT INTO aggregation_sources(id,playlist_id,origin_kind,origin_id,legacy_kind,legacy_id,provider_id,canonical_id,raw_json,normalized_json,raw_hash,name,url,country,quality,genres,decision_json,fingerprint,language,available) VALUES";
const SOURCE_UPSERT_TAIL: &str = " ON CONFLICT(id) DO UPDATE SET legacy_kind=excluded.legacy_kind,legacy_id=excluded.legacy_id,
    provider_id=excluded.provider_id,canonical_id=excluded.canonical_id,raw_json=excluded.raw_json,normalized_json=excluded.normalized_json,
    raw_hash=excluded.raw_hash,name=excluded.name,url=excluded.url,country=excluded.country,quality=excluded.quality,genres=excluded.genres,decision_json=excluded.decision_json,fingerprint=excluded.fingerprint,language=excluded.language,available=1";
const ASSIGNMENT_INSERT: &str = "INSERT OR IGNORE INTO canonical_assignments(canonical_id,category_id,origin,confidence) VALUES";

/// Time spent per stage, in milliseconds, under the names of the TypeScript pass.
#[derive(Default)]
struct Stages(Vec<(&'static str, f64)>);

impl Stages {
    fn add(&mut self, stage: &'static str, since: Instant) {
        let elapsed = since.elapsed().as_secs_f64() * 1000.0;
        match self.0.iter_mut().find(|(name, _)| *name == stage) {
            Some(entry) => entry.1 += elapsed,
            None => self.0.push((stage, elapsed)),
        }
    }
}

/// `AggregationBatch`: the writes of one batch, deferred and flushed as a few multi-row statements, with
/// every read made meanwhile seeing the state immediate writes would give.
struct Batch<'c> {
    connection: &'c Connection,
    any_unavailable: bool,
    epoch: f64,
    now: String,
    dirty: HashMap<String, CanonicalRow>,
    dirty_groups: HashMap<String, Vec<String>>,
    dirty_refs: HashMap<String, Vec<String>>,
    dirty_sources: HashMap<String, (String, String)>,
    known: HashMap<String, Option<CanonicalRow>>,
    groups: HashMap<String, Vec<CanonicalRow>>,
    ref_groups: HashMap<String, Vec<CanonicalRow>>,
    canonicals: Vec<(String, Vec<Sql>)>,
    canonical_index: HashMap<String, usize>,
    identified: Vec<String>,
    sources: Vec<Vec<Sql>>,
    assignments: Vec<(String, Vec<AssignmentOp>)>,
    assignment_index: HashMap<String, usize>,
    next_rid: i64,
    search_ids: Vec<String>,
    search_seen: HashSet<String>,
}

fn group_key(kind: &str, key: &str) -> String {
    format!("{kind}\u{0}{key}")
}

fn remove_from(groups: &mut HashMap<String, Vec<String>>, key: &str, id: &str) {
    if let Some(ids) = groups.get_mut(key) {
        ids.retain(|existing| existing != id);
    }
}

fn add_to(groups: &mut HashMap<String, Vec<String>>, key: String, id: &str) {
    let ids = groups.entry(key).or_default();
    if !ids.iter().any(|existing| existing == id) {
        ids.push(id.to_string());
    }
}

impl<'c> Batch<'c> {
    fn new(connection: &'c Connection, any_unavailable: bool, epoch: f64) -> Batch<'c> {
        Batch {
            connection,
            any_unavailable,
            epoch,
            now: now_iso(),
            dirty: HashMap::new(),
            dirty_groups: HashMap::new(),
            dirty_refs: HashMap::new(),
            dirty_sources: HashMap::new(),
            known: HashMap::new(),
            groups: HashMap::new(),
            ref_groups: HashMap::new(),
            canonicals: Vec::new(),
            canonical_index: HashMap::new(),
            identified: Vec::new(),
            sources: Vec::new(),
            assignments: Vec::new(),
            assignment_index: HashMap::new(),
            next_rid: 1 << 52,
            search_ids: Vec::new(),
            search_seen: HashSet::new(),
        }
    }

    fn search(&mut self, id: &str) {
        if self.search_seen.insert(id.to_string()) {
            self.search_ids.push(id.to_string());
        }
    }

    fn prefetch(&mut self, lookups: &[(String, String, Option<String>)], ids: &[String]) -> Result<(), DatabaseError> {
        fn unique<'a>(items: impl Iterator<Item = &'a str>) -> Vec<&'a str> {
            let mut seen = HashSet::new();
            items.filter(|item| seen.insert(*item)).collect()
        }
        let kinds = unique(lookups.iter().map(|(kind, _, _)| kind.as_str()));
        let keys = unique(lookups.iter().map(|(_, key, _)| key.as_str()));
        let unique_ids = unique(ids.iter().map(String::as_str));
        let ref_kinds = unique(lookups.iter().filter(|(_, _, reference)| reference.is_some()).map(|(kind, _, _)| kind.as_str()));
        let refs = unique(lookups.iter().filter_map(|(_, _, reference)| reference.as_deref()));
        let mut clauses = Vec::new();
        let mut params: Vec<Sql> = Vec::new();
        if !unique_ids.is_empty() {
            clauses.push(format!("id IN({})", placeholders(unique_ids.len())));
        }
        if !keys.is_empty() {
            clauses.push(format!("(kind IN({}) AND search_key IN({}))", placeholders(kinds.len()), placeholders(keys.len())));
        }
        if !refs.is_empty() {
            clauses.push(format!("(kind IN({}) AND provider_ref IN({}))", placeholders(ref_kinds.len()), placeholders(refs.len())));
        }
        if clauses.is_empty() {
            return Ok(());
        }
        params.extend(unique_ids.iter().map(|id| text_sql(id)));
        if !keys.is_empty() {
            params.extend(kinds.iter().map(|kind| text_sql(kind)));
            params.extend(keys.iter().map(|key| text_sql(key)));
        }
        if !refs.is_empty() {
            params.extend(ref_kinds.iter().map(|kind| text_sql(kind)));
            params.extend(refs.iter().map(|reference| text_sql(reference)));
        }
        let sql = format!("SELECT {CANONICAL_COLUMNS} FROM canonical_contents WHERE {}", clauses.join(" OR "));
        let rows = canonical_rows_uncached(self.connection, &sql, &params)?;
        for id in &unique_ids {
            self.known.insert(id.to_string(), None);
        }
        for row in &rows {
            self.known.insert(row.id.clone(), Some(row.clone()));
        }
        for (kind, key, reference) in lookups {
            self.groups.insert(group_key(kind, key), Vec::new());
            if let Some(reference) = reference {
                self.ref_groups.insert(group_key(kind, reference), Vec::new());
            }
        }
        for row in rows {
            if let Some(group) = self.groups.get_mut(&group_key(&row.kind, &row.search_key)) {
                group.push(row.clone());
            }
            if let Some(reference) = &row.provider_ref {
                if let Some(group) = self.ref_groups.get_mut(&group_key(&row.kind, reference)) {
                    group.push(row);
                }
            }
        }
        Ok(())
    }

    fn row(&mut self, id: &str) -> Result<Option<CanonicalRow>, DatabaseError> {
        if let Some(dirty) = self.dirty.get(id) {
            return Ok(Some(dirty.clone()));
        }
        if !self.known.contains_key(id) {
            let found = canonical_rows(self.connection, &format!("SELECT {CANONICAL_COLUMNS} FROM canonical_contents WHERE id=?"), &[text_sql(id)])?.into_iter().next();
            self.known.insert(id.to_string(), found);
        }
        Ok(self.known.get(id).cloned().flatten())
    }

    fn pool(&mut self, groups_of_refs: bool, kind: &str, key: &str, year: Option<f64>) -> Result<Vec<CanonicalRow>, DatabaseError> {
        let group_id = group_key(kind, key);
        let cache = if groups_of_refs { &mut self.ref_groups } else { &mut self.groups };
        if !cache.contains_key(&group_id) {
            let column = if groups_of_refs { "provider_ref" } else { "search_key" };
            let rows = canonical_rows(self.connection, &format!("SELECT {CANONICAL_COLUMNS} FROM canonical_contents WHERE kind=? AND {column}=?"), &[text_sql(kind), text_sql(key)])?;
            let cache = if groups_of_refs { &mut self.ref_groups } else { &mut self.groups };
            cache.insert(group_id.clone(), rows);
        }
        let cache = if groups_of_refs { &self.ref_groups } else { &self.groups };
        let mut pool: Vec<CanonicalRow> = cache[&group_id].iter().filter(|row| !self.dirty.contains_key(&row.id)).cloned().collect();
        let dirty_ids = if groups_of_refs { self.dirty_refs.get(&group_id) } else { self.dirty_groups.get(&group_id) };
        for id in dirty_ids.into_iter().flatten() {
            if let Some(row) = self.dirty.get(id) {
                pool.push(row.clone());
            }
        }
        pool.retain(|row| row.release_year == year || row.release_year.is_none() || year.is_none());
        pool.sort_by(by_index_order);
        pool.truncate(8);
        Ok(pool)
    }

    /// Same rows and order as `kind=? AND search_key=? AND (release_year IS ? OR release_year IS NULL OR ? IS NULL) LIMIT 8`,
    /// copies sharing the provider reference first.
    fn candidates(&mut self, kind: &str, key: &str, year: Option<f64>, reference: Option<&str>) -> Result<Vec<CanonicalRow>, DatabaseError> {
        let by_key = self.pool(false, kind, key, year)?;
        let Some(reference) = reference else { return Ok(by_key) };
        let mut by_ref = self.pool(true, kind, reference, year)?;
        let kept: Vec<CanonicalRow> = by_key.into_iter().filter(|row| !by_ref.iter().any(|other| other.id == row.id)).collect();
        by_ref.extend(kept);
        Ok(by_ref)
    }

    fn episode_candidates(&mut self, parent: &str, season: f64, episode: f64, end: Option<f64>) -> Result<Vec<CanonicalRow>, DatabaseError> {
        let as_sql = |value: f64| sql_value(&normalize::number_value(value)).unwrap_or(Sql::Null);
        let mut pool: Vec<CanonicalRow> = canonical_rows(
            self.connection,
            &format!("SELECT {CANONICAL_COLUMNS} FROM canonical_contents WHERE kind='episode' AND parent_id=? AND season_number=? AND episode_number=? AND episode_end IS ?"),
            &[text_sql(parent), as_sql(season), as_sql(episode), end.map_or(Sql::Null, as_sql)],
        )?
        .into_iter()
        .filter(|row| !self.dirty.contains_key(&row.id))
        .collect();
        for row in self.dirty.values() {
            if row.kind == "episode" && row.parent_id.as_deref() == Some(parent) && row.season_number == Some(season) && row.episode_number == Some(episode) && row.episode_end == end {
                pool.push(row.clone());
            }
        }
        pool.sort_by_key(|row| row.rid);
        pool.truncate(8);
        Ok(pool)
    }

    /// `canonical`: writes an identity (deferred) and returns its JSON.
    fn canonical(&mut self, id: &str, value: &mut Object, parent: Option<&str>, verified: &HashSet<String>, genres: &mut PassGenres) -> Result<String, DatabaseError> {
        self.search(id);
        let before = self.row(id)?;
        if before.is_none() {
            genres.create(id);
        }
        if let Some(before) = &before {
            if verified.contains(id) {
                keep_verified_fields(value, &before.metadata_json);
            }
        }
        let json = stored_content_json(value);
        let reference = provider_ref(value);
        let kind_text = text(value, "kind").to_string();
        let pending = self.canonical_index.get(id).map(|index| &self.canonicals[*index].1);
        let first_kind = pending.map_or_else(|| bind(value.get("kind")), |row| row[1].clone());
        let created = pending.map_or_else(|| text_sql(&self.now), |row| row[12].clone());
        let row = vec![
            text_sql(id),
            first_kind,
            bind(value.get("title")),
            bind(value.get("key")),
            bind(value.get("year")),
            optional_text_sql(parent),
            bind(value.get("season")),
            bind(value.get("episode")),
            bind(value.get("episodeEnd")),
            Sql::Text(json.clone()),
            text_sql("unresolved"),
            Sql::Integer(truthy(value.get("adult")).into()),
            created,
            text_sql(&self.now),
            optional_text_sql(reference.as_deref()),
        ];
        match self.canonical_index.get(id) {
            Some(index) => self.canonicals[*index].1 = row,
            None => {
                self.canonical_index.insert(id.to_string(), self.canonicals.len());
                self.canonicals.push((id.to_string(), row));
            }
        }
        let kind = before.as_ref().map_or(kind_text, |row| row.kind.clone());
        if let Some(previous) = self.dirty.get(id) {
            let (previous_kind, previous_key, previous_ref) = (previous.kind.clone(), previous.search_key.clone(), previous.provider_ref.clone());
            remove_from(&mut self.dirty_groups, &group_key(&previous_kind, &previous_key), id);
            if let Some(previous_ref) = previous_ref {
                remove_from(&mut self.dirty_refs, &group_key(&previous_kind, &previous_ref), id);
            }
        }
        let rid = match &before {
            Some(row) => row.rid,
            None => {
                self.next_rid += 1;
                self.next_rid - 1
            }
        };
        let key = text(value, "key").to_string();
        self.dirty.insert(
            id.to_string(),
            CanonicalRow {
                rid,
                id: id.to_string(),
                kind: kind.clone(),
                search_key: key.clone(),
                release_year: number(value.get("year")),
                parent_id: parent.map(str::to_string),
                season_number: number(value.get("season")),
                episode_number: number(value.get("episode")),
                episode_end: number(value.get("episodeEnd")),
                metadata_json: json.clone(),
                provider_ref: reference.clone(),
            },
        );
        add_to(&mut self.dirty_groups, group_key(&kind, &key), id);
        if let Some(reference) = reference {
            add_to(&mut self.dirty_refs, group_key(&kind, &reference), id);
        }
        Ok(json)
    }

    fn identify(&mut self, id: &str) {
        if !self.identified.iter().any(|existing| existing == id) {
            self.identified.push(id.to_string());
        }
    }

    /// `source`: `values` are the 13 columns before `available`.
    fn source(&mut self, values: Vec<Sql>, previous_canonical: Option<&str>, genres_of_source: &[Value], genres: &mut PassGenres, stages: &mut Stages) -> Result<(), DatabaseError> {
        let as_text = |value: &Sql| match value {
            Sql::Text(text) => text.clone(),
            _ => String::new(),
        };
        let (id, playlist, canonical) = (as_text(&values[0]), as_text(&values[1]), as_text(&values[7]));
        self.search(&canonical);
        if let Some(previous) = previous_canonical {
            self.search(previous);
        }
        if previous_canonical.is_some() || as_text(&values[2]) == "channel" {
            genres.leave(&canonical);
            if let Some(previous) = previous_canonical {
                genres.leave(previous);
            }
        } else {
            genres.add(&canonical, genres_of_source);
        }
        if let Some(previous) = previous_canonical {
            let pending_sources = self
                .assignment_index
                .get(previous)
                .is_some_and(|index| self.assignments[*index].1.iter().any(|op| matches!(op, AssignmentOp::Sources { .. })));
            if previous != canonical && pending_sources {
                self.flush(genres, stages)?;
            }
        }
        let mut row = values;
        row.push(Sql::Integer(1));
        self.sources.push(row);
        self.dirty_sources.insert(id, (canonical, playlist));
        Ok(())
    }

    fn assign(&mut self, id: &str, op: AssignmentOp) {
        if let AssignmentOp::Explicit { genres, .. } = &op {
            if genres.is_empty() {
                return;
            }
        }
        match self.assignment_index.get(id) {
            Some(index) => self.assignments[*index].1.push(op),
            None => {
                self.assignment_index.insert(id.to_string(), self.assignments.len());
                self.assignments.push((id.to_string(), vec![op]));
            }
        }
    }

    fn excluded(&self) -> (String, Vec<Sql>) {
        let ids: Vec<Sql> = self.dirty_sources.keys().map(|id| text_sql(id)).collect();
        (if ids.is_empty() { String::new() } else { format!(" AND id NOT IN({})", placeholders(ids.len())) }, ids)
    }

    fn series_source(&self, playlist: &str, series_id: &str) -> Result<Option<String>, DatabaseError> {
        if let Some((canonical, _)) = self.dirty_sources.get(&source_id(playlist, "series", series_id)) {
            return Ok(Some(canonical.clone()));
        }
        first_text(self.connection, "SELECT canonical_id FROM aggregation_sources WHERE playlist_id=? AND origin_kind='series' AND origin_id=?", &[text_sql(playlist), text_sql(series_id)])
    }

    fn has_available_source(&self, canonical: &str, playlist: &str) -> Result<bool, DatabaseError> {
        if self.dirty_sources.values().any(|(source_canonical, source_playlist)| source_canonical == canonical && source_playlist == playlist) {
            return Ok(true);
        }
        let (sql, ids) = self.excluded();
        let mut params = vec![text_sql(canonical), text_sql(playlist)];
        params.extend(ids);
        exists_uncached(self.connection, &format!("SELECT id FROM aggregation_sources WHERE canonical_id=? AND playlist_id=? AND available=1{sql} LIMIT 1"), &params)
    }

    fn moved_endpoint(&self, canonical: &str, playlist: &str, url: &Value) -> Result<bool, DatabaseError> {
        if !self.any_unavailable {
            return Ok(false);
        }
        let (sql, ids) = self.excluded();
        let mut params = vec![text_sql(canonical), text_sql(playlist), bind(Some(url))];
        params.extend(ids);
        exists_uncached(
            self.connection,
            &format!("SELECT id FROM aggregation_sources WHERE canonical_id=? AND playlist_id=? AND available=0 AND url=?{sql} LIMIT 1"),
            &params,
        )
    }

    fn flush(&mut self, genres: &PassGenres, stages: &mut Stages) -> Result<(), DatabaseError> {
        let canonicals: Vec<Vec<Sql>> = std::mem::take(&mut self.canonicals).into_iter().map(|(_, row)| row).collect();
        self.canonical_index.clear();
        let identified = std::mem::take(&mut self.identified);
        let sources = std::mem::take(&mut self.sources);
        let assignments = std::mem::take(&mut self.assignments);
        self.assignment_index.clear();
        let connection = self.connection;
        let at = Instant::now();
        run_values(connection, &format!("INSERT INTO {CANONICAL_UPSERT_HEAD} VALUES"), &canonicals, &format!(" {CANONICAL_UPSERT_TAIL}"))?;
        if !identified.is_empty() {
            let params: Vec<Sql> = identified.iter().map(|id| text_sql(id)).collect();
            execute_uncached(
                connection,
                &format!("UPDATE canonical_contents SET status=CASE WHEN status='verified' THEN status ELSE 'identified' END WHERE id IN({})", placeholders(params.len())),
                &params,
            )?;
        }
        stages.add("writeCanonicals", at);
        let at = Instant::now();
        run_values(connection, SOURCE_UPSERT_HEAD, &sources, SOURCE_UPSERT_TAIL)?;
        stages.add("writeSources", at);
        let at = Instant::now();
        let mut round = 0;
        loop {
            let ops: Vec<(&str, &AssignmentOp)> = assignments.iter().filter_map(|(id, list)| list.get(round).map(|op| (id.as_str(), op))).collect();
            if ops.is_empty() {
                break;
            }
            for keep in [false, true] {
                let ids: Vec<Sql> = ops.iter().filter(|(_, op)| matches!(op, AssignmentOp::Delete { keep_tmdb } if *keep_tmdb == keep)).map(|(id, _)| text_sql(id)).collect();
                if !ids.is_empty() {
                    let condition = if keep { "origin NOT IN('user','tmdb')" } else { "origin<>'user'" };
                    execute_uncached(connection, &format!("DELETE FROM canonical_assignments WHERE {condition} AND canonical_id IN({})", placeholders(ids.len())), &ids)?;
                }
            }
            let mut explicit: Vec<Vec<Sql>> = Vec::new();
            for (id, op) in &ops {
                if let AssignmentOp::Explicit { genres: list, origin, confidence } = op {
                    let mut seen: Vec<&Value> = Vec::new();
                    for genre in list {
                        if !seen.iter().any(|other| strict(Some(other), Some(genre))) {
                            seen.push(genre);
                            explicit.push(vec![text_sql(id), bind(Some(genre)), text_sql(origin), Sql::Integer(*confidence)]);
                        }
                    }
                }
            }
            run_values(connection, ASSIGNMENT_INSERT, &explicit, "")?;
            let sourced: Vec<(&str, &'static str, i64, Option<Vec<String>>)> = ops
                .iter()
                .filter_map(|(id, op)| match op {
                    AssignmentOp::Sources { origin, confidence } => Some((*id, *origin, *confidence, genres.of(id, self.epoch))),
                    _ => None,
                })
                .collect();
            if !sourced.is_empty() && sourced.iter().all(|(_, _, _, known)| known.is_some()) {
                let rows: Vec<Vec<Sql>> = sourced
                    .iter()
                    .flat_map(|(id, origin, confidence, known)| {
                        known.iter().flatten().map(move |genre| vec![text_sql(id), text_sql(genre), text_sql(origin), Sql::Integer(*confidence)])
                    })
                    .collect();
                run_values(connection, ASSIGNMENT_INSERT, &rows, "")?;
            } else {
                let rows: Vec<Vec<Sql>> = sourced.iter().map(|(id, origin, confidence, _)| vec![text_sql(id), text_sql(origin), Sql::Integer(*confidence)]).collect();
                run_values(
                    connection,
                    "WITH t(cid,origin,confidence) AS (VALUES",
                    &rows,
                    ") INSERT OR IGNORE INTO canonical_assignments(canonical_id,category_id,origin,confidence)
        SELECT DISTINCT t.cid,j.value,t.origin,t.confidence FROM t JOIN aggregation_sources s ON s.canonical_id=t.cid AND s.available=1,json_each(s.genres) j",
                )?;
            }
            let merged: Vec<Sql> = ops.iter().filter(|(_, op)| matches!(op, AssignmentOp::Sources { .. })).map(|(id, _)| text_sql(id)).collect();
            if !merged.is_empty() {
                execute_uncached(
                    connection,
                    &format!(
                        "DELETE FROM canonical_assignments WHERE category_id='other' AND canonical_id IN({})
        AND EXISTS(SELECT 1 FROM canonical_assignments b JOIN canonical_categories k ON k.id=b.category_id WHERE b.canonical_id=canonical_assignments.canonical_id AND k.axis IN('theme','genre','custom') AND b.category_id<>'other')",
                        placeholders(merged.len())
                    ),
                    &merged,
                )?;
            }
            round += 1;
        }
        stages.add("writeGenres", at);
        Ok(())
    }
}

/// Statements built for one batch (their lists of ids change every time): not kept prepared.
fn execute_uncached(connection: &Connection, sql: &str, params: &[Sql]) -> Result<usize, DatabaseError> {
    let mut statement = connection.prepare(sql).map_err(sql_error)?;
    statement.execute(params_from_iter(params.iter())).map_err(sql_error)
}

fn exists_uncached(connection: &Connection, sql: &str, params: &[Sql]) -> Result<bool, DatabaseError> {
    let mut statement = connection.prepare(sql).map_err(sql_error)?;
    let mut rows = statement.query(params_from_iter(params.iter())).map_err(sql_error)?;
    Ok(rows.next().map_err(sql_error)?.is_some())
}

fn canonical_rows_uncached(connection: &Connection, sql: &str, params: &[Sql]) -> Result<Vec<CanonicalRow>, DatabaseError> {
    let rows = canonical_rows(connection, sql, params);
    // `canonical_rows` keeps statements prepared: a list of ids is never asked again.
    if let Ok(statement) = connection.prepare_cached(sql) {
        statement.discard();
    }
    rows
}

/// `keepVerifiedFields`: fields a person or TMDB verified stay as they are.
/// Provider details recorded as evidence that nothing reads back from an identity (`UNSTORED_EVIDENCE`).
const UNSTORED_EVIDENCE: [&str; 9] = ["original_title", "original_name", "plot", "director", "cast", "production_countries", "duration", "rating", "releaseDate"];

/// `storedContentJson`: the JSON an identity keeps, without `UNSTORED_EVIDENCE`, keys in the same order.
fn stored_content_json(value: &Object) -> String {
    let mut stored = value.clone();
    if let Some(Value::Object(metadata)) = stored.get_mut("metadata") {
        for field in UNSTORED_EVIDENCE {
            metadata.shift_remove(field);
        }
    }
    js::stringify(&Value::Object(stored))
}

fn keep_verified_fields(value: &mut Object, metadata_json: &str) {
    let Ok(Value::Object(verified)) = serde_json::from_str::<Value>(metadata_json) else { return };
    let empty = Map::new();
    let verified_metadata = verified.get("metadata").and_then(Value::as_object).unwrap_or(&empty);
    for (key, field) in verified_metadata {
        let user = meta_field(value, key).and_then(|entry| entry.get("origin")).and_then(Value::as_str) == Some("user");
        if truthy(field.get("verified")) && !user {
            metadata_mut(value).insert(key.clone(), field.clone());
        }
    }
    let user_title = meta_field(value, "title").and_then(|entry| entry.get("origin")).and_then(Value::as_str) == Some("user");
    if let Some(title) = verified_metadata.get("enrichment").and_then(|entry| entry.get("value")).and_then(|enriched| enriched.get("title")).and_then(Value::as_str) {
        if !user_title {
            metadata_mut(value).insert("title".into(), meta(Value::String(title.into()), "tmdb", 100, true));
        }
    }
    if truthy(meta_field(value, "title").and_then(|entry| entry.get("verified"))) {
        let title = js_string(meta_value(value, "title").unwrap_or(&Value::Null));
        value.insert("key".into(), Value::String(latin_key(&title)));
        value.insert("title".into(), Value::String(title));
        // `title` was set before `key` in JavaScript: both keys already exist, their places do not move.
    }
    if truthy(meta_field(value, "year").and_then(|entry| entry.get("verified"))) {
        if let Some(year) = meta_value(value, "year").filter(|year| year.is_number()).cloned() {
            value.insert("year".into(), year);
        }
    }
}

fn title_rank(language: Option<&Value>, preferred: &str) -> u8 {
    match language {
        Some(Value::String(code)) if code == preferred => 3,
        Some(Value::String(code)) if code == "en" => 2,
        other if truthy(other) => 0,
        _ => 1,
    }
}

/// `mergedValue`: the identity keeps its title in the preferred language, and a year already known.
fn merged_value(value: &Object, holder: Option<&Object>, preferred: &str) -> Option<Object> {
    let holder = holder?;
    if !matches!(text(value, "kind"), "movie" | "series") {
        return None;
    }
    let user_title = meta_field(value, "title").and_then(|entry| entry.get("origin")).and_then(Value::as_str) == Some("user");
    let keep_title = !user_title && truthy(holder.get("title")) && title_rank(holder.get("language"), preferred) > title_rank(value.get("language"), preferred);
    let keep_year = matches!(value.get("year"), Some(Value::Null)) && not_null(holder.get("year"));
    if !keep_title && !keep_year {
        return None;
    }
    let mut merged = value.clone();
    if keep_year {
        match holder.get("year") {
            Some(year) => merged.insert("year".into(), year.clone()),
            None => merged.shift_remove("year"),
        };
    }
    if keep_title {
        for field in ["title", "key", "language"] {
            match holder.get(field) {
                Some(kept) => merged.insert(field.into(), kept.clone()),
                None => merged.shift_remove(field),
            };
        }
        for field in ["title", "language"] {
            match meta_field(holder, field).filter(|kept| truthy(Some(kept))).cloned() {
                Some(kept) => {
                    metadata_mut(&mut merged).insert(field.into(), kept);
                }
                None => {
                    metadata_mut(&mut merged).shift_remove(field);
                }
            }
        }
    }
    Some(merged)
}

#[derive(Default, Clone, Copy)]
struct Proof {
    same_persistent_source: bool,
    same_episode_coordinates: bool,
    same_directory_edition: bool,
}

/// `decideMatch`, as the object JavaScript builds (`score`, `level`, `apply`, `reasons`, `candidateId`).
fn decide_match(incoming: &Object, candidate: &Object, candidate_id: &str, high: f64, medium: f64, proof: Proof) -> Object {
    let decision = |score: f64, level: &str, apply: bool, reasons: Vec<&str>| {
        let mut out = Map::new();
        out.insert("score".into(), normalize::number_value(score));
        out.insert("level".into(), Value::String(level.into()));
        out.insert("apply".into(), Value::Bool(apply));
        out.insert("reasons".into(), Value::Array(reasons.into_iter().map(|reason| Value::String(reason.into())).collect()));
        out.insert("candidateId".into(), Value::String(candidate_id.into()));
        out
    };
    let reject = |reason: &str| decision(0.0, "LOW", false, vec![reason]);
    let field = |object: &'_ Object, key: &str| object.get(key).cloned();
    if !strict(incoming.get("kind"), candidate.get("kind")) {
        return reject("different-content-types");
    }
    if not_null(incoming.get("year")) && not_null(candidate.get("year")) && !strict(incoming.get("year"), candidate.get("year")) {
        return reject("conflicting-release-years");
    }
    let kind = text(incoming, "kind");
    if kind == "episode"
        && (!strict(incoming.get("season"), candidate.get("season"))
            || !strict(incoming.get("episode"), candidate.get("episode"))
            || !strict(incoming.get("episodeEnd"), candidate.get("episodeEnd")))
    {
        return reject("conflicting-episode-numbering");
    }
    if kind == "live" {
        let directory = truthy(meta_field(incoming, "directory")) || truthy(meta_field(candidate, "directory"));
        let edition_conflict = !strict(incoming.get("edition"), candidate.get("edition"))
            && !(proof.same_persistent_source && strict(incoming.get("key"), candidate.get("key")) && directory);
        let country_conflict = !strict(incoming.get("country"), candidate.get("country"))
            && (!proof.same_persistent_source || (truthy(incoming.get("country")) && truthy(candidate.get("country"))));
        let language_conflict = !strict(incoming.get("language"), candidate.get("language"))
            && (!proof.same_persistent_source || (truthy(incoming.get("language")) && truthy(candidate.get("language"))));
        if edition_conflict || country_conflict || language_conflict {
            return reject("different-live-editions");
        }
    }
    let episode_known = not_null(incoming.get("episode")) && not_null(incoming.get("season"));
    if proof.same_persistent_source || proof.same_directory_edition || (proof.same_episode_coordinates && episode_known) {
        let reason = if proof.same_persistent_source {
            "persistent-source-link"
        } else if proof.same_episode_coordinates {
            "same-parent-and-episode-coordinates"
        } else if proof.same_directory_edition {
            "reviewed-directory-edition-and-provider"
        } else {
            "verified-external-identifier"
        };
        return decision(100.0, "HIGH", true, vec![reason]);
    }
    let same_key = strict(incoming.get("key"), candidate.get("key"));
    let hint = field(incoming, "tmdbHint");
    let same_hint = truthy(hint.as_ref()) && strict(hint.as_ref(), candidate.get("tmdbHint"));
    let same_year = not_null(incoming.get("year")) && strict(incoming.get("year"), candidate.get("year"));
    if matches!(kind, "movie" | "series") && same_hint && (same_key || same_year) {
        return decision(100.0, "HIGH", true, vec!["same-provider-reference", if same_key { "exact-normalized-title" } else { "same-year" }]);
    }
    let mut score = 0.0;
    let mut reasons = Vec::new();
    if same_key {
        score += 55.0;
        reasons.push("exact-normalized-title");
    } else {
        let words = |object: &Object| -> Vec<String> {
            let mut out: Vec<String> = Vec::new();
            for word in js_string(object.get("key").unwrap_or(&Value::Null)).split(' ') {
                if !out.iter().any(|existing| existing == word) {
                    out.push(word.to_string());
                }
            }
            out
        };
        let (a, b) = (words(incoming), words(candidate));
        let overlap = a.iter().filter(|word| b.contains(word)).count();
        let union = (a.len() + b.len() - overlap).max(1);
        score += (40.0 * overlap as f64 / union as f64 + 0.5).floor();
        reasons.push("text-similarity-only");
    }
    if same_year {
        score += 15.0;
        reasons.push("same-year");
    }
    if same_hint {
        score += 15.0;
        reasons.push("unverified-provider-id-hint");
    }
    score = score.min(high - 1.0);
    decision(score, if score >= medium { "MEDIUM" } else { "LOW" }, false, reasons)
}

fn link_decision(previous: bool) -> Object {
    let mut out = Map::new();
    out.insert("level".into(), Value::String(if previous { "HIGH" } else { "LOW" }.into()));
    out.insert("score".into(), Value::from(if previous { 100 } else { 0 }));
    out.insert("apply".into(), Value::Bool(previous));
    out.insert("reasons".into(), Value::Array(vec![Value::String(if previous { "persistent-source-link" } else { "new-source-identity" }.into())]));
    out
}

/// `materializeM3u`: an M3U entry classified as a film, a series or an episode gets the rows of one.
fn materialize_m3u(connection: &Connection, raw: &Raw, value: &Object, canonical_id: &str, parent: Option<&str>) -> Result<(String, String), DatabaseError> {
    let kind = text(value, "kind");
    if raw.kind != "channel" || kind == "live" || kind == "unresolved" {
        return Ok((raw.kind.clone(), raw.id.clone()));
    }
    let id = format!("m3u-{kind}:{}", raw.id);
    let url = || raw.url.as_ref().map_or(text_sql(""), |url| bind(Some(url)));
    let title = bind(value.get("title"));
    let key = bind(value.get("key"));
    let name = bind(Some(&raw.name));
    if kind == "movie" {
        execute(
            connection,
            "INSERT INTO movies(id,playlist_id,name,display_name,sort_name,stream_url,release_year) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET name=excluded.name,display_name=excluded.display_name,sort_name=excluded.sort_name,stream_url=excluded.stream_url,release_year=excluded.release_year",
            &[text_sql(&id), text_sql(&raw.playlist_id), name, title, key, url(), bind(value.get("year"))],
        )?;
    } else if kind == "series" {
        execute(
            connection,
            "INSERT INTO series(id,playlist_id,name,display_name,sort_name) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,display_name=excluded.display_name,sort_name=excluded.sort_name",
            &[text_sql(&id), text_sql(&raw.playlist_id), name, title, key],
        )?;
    } else {
        let linked = match parent {
            Some(parent) => first_text(
                connection,
                "SELECT legacy_id FROM aggregation_sources WHERE canonical_id=? AND playlist_id=? AND origin_kind='materialized-series' LIMIT 1",
                &[text_sql(parent), text_sql(&raw.playlist_id)],
            )?,
            None => None,
        };
        let series_id = linked.unwrap_or_else(|| format!("m3u-series:{}:{}", raw.playlist_id, parent.unwrap_or(canonical_id)));
        let series_title = match value.get("seriesTitle") {
            Some(Value::Null) | None => value.get("title"),
            other => other,
        };
        execute(
            connection,
            "INSERT INTO series(id,playlist_id,name,display_name,sort_name) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET display_name=excluded.display_name",
            &[text_sql(&series_id), text_sql(&raw.playlist_id), bind(series_title), bind(series_title), key.clone()],
        )?;
        execute(connection, "INSERT OR IGNORE INTO aggregation_materialized(kind,legacy_id,source_id) VALUES('series',?,?)", &[text_sql(&series_id), text_sql(&raw.source_id)])?;
        if let Some(parent) = parent {
            let series_source = source_id(&raw.playlist_id, "materialized-series", &series_id);
            execute(
                connection,
                "INSERT INTO aggregation_sources(id,playlist_id,origin_kind,origin_id,legacy_kind,legacy_id,canonical_id,raw_json,normalized_json,name,country,quality,genres,decision_json,fingerprint,language)
        VALUES(?,?,'materialized-series',?,'series',?,?,'{}','',?,?,?,?,'{}','',?) ON CONFLICT(id) DO UPDATE SET available=1,name=excluded.name,country=excluded.country,quality=excluded.quality,genres=excluded.genres,language=excluded.language",
                &[
                    text_sql(&series_source),
                    text_sql(&raw.playlist_id),
                    text_sql(&series_id),
                    text_sql(&series_id),
                    text_sql(parent),
                    bind(series_title),
                    bind(value.get("country")),
                    bind(value.get("quality")),
                    value.get("genres").map_or(Sql::Null, |genres| Sql::Text(js::stringify(genres))),
                    bind(value.get("language")),
                ],
            )?;
        }
        let or_minus = |field: &str| match value.get(field) {
            Some(Value::Null) | None => Sql::Integer(-1),
            other => bind(other),
        };
        execute(
            connection,
            "INSERT INTO episodes(id,series_id,season_number,episode_number,name,display_name,sort_name,stream_url) VALUES(?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET season_number=excluded.season_number,episode_number=excluded.episode_number,name=excluded.name,display_name=excluded.display_name,stream_url=excluded.stream_url",
            &[text_sql(&id), text_sql(&series_id), or_minus("season"), or_minus("episode"), name.clone(), name, key, url()],
        )?;
    }
    execute(connection, "INSERT OR IGNORE INTO aggregation_materialized(kind,legacy_id,source_id) VALUES(?,?,?)", &[text_sql(kind), text_sql(&id), text_sql(&raw.source_id)])?;
    Ok((kind.to_string(), id))
}

const TMDB_GENRES: [(i64, &str); 21] = [
    (28, "action"), (12, "adventure"), (16, "animation"), (35, "comedy"), (80, "crime"), (99, "documentary"), (18, "drama"),
    (10751, "family"), (14, "fantasy"), (36, "history"), (27, "horror"), (10402, "music"), (9648, "thriller"), (10749, "romance"),
    (878, "scifi"), (53, "thriller"), (10752, "war"), (10759, "action"), (10762, "kids"), (10765, "scifi"), (10768, "war"),
];

/// `verifiedGenreIds`.
fn verified_genre_ids(genres: Option<&Value>) -> Vec<Value> {
    let Some(Value::Array(genres)) = genres else { return Vec::new() };
    genres
        .iter()
        .filter_map(|genre| {
            let id = genre.as_object()?.get("id")?;
            let number = match id {
                Value::Number(number) => number.as_f64()?,
                Value::String(text) => js::string_number(text),
                Value::Bool(flag) => f64::from(u8::from(*flag)),
                Value::Null => 0.0,
                _ => return None,
            };
            TMDB_GENRES.iter().find(|(key, _)| *key as f64 == number).map(|(_, genre)| Value::String((*genre).into()))
        })
        .collect()
}

/// What one batch did, for the app's metrics and the steps it keeps (word index, clocks, cursor).
#[derive(Default)]
struct Outcome {
    rows: usize,
    last_page_key: String,
    skipped: bool,
    processed: u32,
    unchanged: u32,
    created: u32,
    merged: u32,
    proposed: u32,
    unresolved: u32,
    channels: bool,
    channels_changed: bool,
    source_ids: Vec<String>,
}

/// A stored source row: its identity, fingerprint and `raw_hash`.
type Previous = (String, String, Option<i64>);

/// A page read, compared and normalized before its transaction (`prepare` of `rebuildBatches`): a page
/// whose sources are all unchanged then needs no transaction at all.
pub(crate) struct Prepared {
    cursor: String,
    outcome: Outcome,
    raws: Vec<Raw>,
    raw_hashes: Vec<i64>,
    fingerprints: Vec<String>,
    previous_by_id: HashMap<String, Previous>,
    unchanged: Vec<bool>,
    values: HashMap<String, Object>,
}

/// Reads the page after `cursor` and normalizes the sources that changed, without writing: outside any
/// transaction. Kept for the `aggregate_batch` of the same cursor. Returns the outcome so far as JSON
/// (`skipped` when nothing needs writing).
pub(crate) fn prepare_batch(connection: &Connection, pass: &mut Pass, cursor: &str) -> Result<String, DatabaseError> {
    let mut stages = Stages::default();
    pass.prepared = None;
    let mut prepared = prepare(connection, pass, cursor, &mut stages)?;
    let outcome = std::mem::take(&mut prepared.outcome);
    let json = outcome_json(&outcome, Vec::new(), stages);
    if !outcome.skipped && outcome.rows > 0 {
        prepared.outcome = outcome;
        pass.prepared = Some(prepared);
    }
    Ok(json)
}

/// One batch of the pass, in the app's transaction: the page `prepare_batch` read for `cursor` (read now
/// otherwise), whose changed sources are written. Returns the outcome as JSON.
pub(crate) fn aggregate_batch(connection: &Connection, pass: &mut Pass, cursor: &str, epoch: f64) -> Result<String, DatabaseError> {
    let mut stages = Stages::default();
    let mut search_ids = Vec::new();
    let prepared = match pass.prepared.take() {
        Some(prepared) if prepared.cursor == cursor => prepared,
        _ => prepare(connection, pass, cursor, &mut stages)?,
    };
    let Prepared { mut outcome, raws, raw_hashes, fingerprints, previous_by_id, unchanged, values, .. } = prepared;
    if outcome.rows > 0 && !outcome.skipped {
        persist(connection, pass, epoch, &raws, &raw_hashes, &fingerprints, &previous_by_id, &unchanged, values, &mut stages, &mut outcome, &mut search_ids)?;
    }
    Ok(outcome_json(&outcome, search_ids, stages))
}

fn outcome_json(outcome: &Outcome, search_ids: Vec<String>, stages: Stages) -> String {
    let mut out = Map::new();
    out.insert("rows".into(), Value::from(outcome.rows));
    out.insert("lastPageKey".into(), Value::String(outcome.last_page_key.clone()));
    out.insert("skipped".into(), Value::Bool(outcome.skipped));
    for (name, count) in [
        ("processed", outcome.processed),
        ("unchanged", outcome.unchanged),
        ("created", outcome.created),
        ("merged", outcome.merged),
        ("proposed", outcome.proposed),
        ("unresolved", outcome.unresolved),
    ] {
        out.insert(name.into(), Value::from(count));
    }
    out.insert("channels".into(), Value::Bool(outcome.channels));
    out.insert("channelsChanged".into(), Value::Bool(outcome.channels_changed));
    out.insert("sourceIds".into(), Value::Array(outcome.source_ids.iter().cloned().map(Value::String).collect()));
    out.insert("searchIds".into(), Value::Array(search_ids.into_iter().map(Value::String).collect()));
    let mut timings = Map::new();
    for (name, milliseconds) in stages.0 {
        timings.insert(name.into(), normalize::number_value(milliseconds.round()));
    }
    out.insert("stages".into(), Value::Object(timings));
    js::stringify(&Value::Object(out))
}

fn prepare(connection: &Connection, pass: &Pass, cursor: &str, stages: &mut Stages) -> Result<Prepared, DatabaseError> {
    let at = Instant::now();
    let rows = page(connection, cursor, pass.batch)?;
    stages.add("ingestion", at);
    let mut outcome = Outcome { rows: rows.len(), ..Outcome::default() };
    let Some(last) = rows.last() else {
        return Ok(Prepared {
            cursor: cursor.to_string(),
            outcome,
            raws: Vec::new(),
            raw_hashes: Vec::new(),
            fingerprints: Vec::new(),
            previous_by_id: HashMap::new(),
            unchanged: Vec::new(),
            values: HashMap::new(),
        });
    };
    outcome.last_page_key = last.page_key.clone();
    let at = Instant::now();
    let raws: Vec<Raw> = rows.iter().map(|row| raw_content(row, &pass.payload_fields)).collect();
    let raw_hashes: Vec<i64> = raws.iter().map(|raw| js::content_hash(&js::stringify(&Value::Object(raw.input.clone())))).collect();
    let corrections: Vec<String> = raws
        .iter()
        .map(|raw| {
            let correction = if raw.kind == "channel" { pass.corrections.get(&correction_key(&raw.playlist_id, &raw.id)) } else { None };
            js::stringify(correction.unwrap_or(&Value::Null))
        })
        .collect();
    let fingerprints: Vec<String> = corrections.iter().map(|correction| format!("[{},{}]", pass.versions, correction)).collect();
    let mut previous_by_id: HashMap<String, Previous> = HashMap::new();
    {
        let params: Vec<Sql> = raws.iter().map(|raw| text_sql(&raw.source_id)).collect();
        let sql = format!("SELECT id,canonical_id,fingerprint,raw_hash FROM aggregation_sources WHERE id IN({})", placeholders(params.len()));
        let mut statement = connection.prepare(&sql).map_err(sql_error)?;
        let mut found = statement.query(params_from_iter(params.iter())).map_err(sql_error)?;
        while let Some(row) = found.next().map_err(sql_error)? {
            let cell = |index: usize| row.get_ref(index).map(text_of).map_err(sql_error);
            let hash = row.get_ref(3).map_err(sql_error)?.as_i64().ok();
            previous_by_id.insert(cell(0)?.unwrap_or_default(), (cell(1)?.unwrap_or_default(), cell(2)?.unwrap_or_default(), hash));
        }
    }
    let unchanged: Vec<bool> = raws
        .iter()
        .enumerate()
        .map(|(index, raw)| {
            let Some((_, fingerprint, stored_hash)) = previous_by_id.get(&raw.source_id) else { return false };
            pass.same_source(fingerprint, *stored_hash, &raw.kind, raw_hashes[index], &corrections[index])
        })
        .collect();
    let changed: Vec<Object> = raws.iter().zip(&unchanged).filter(|(_, same)| !**same).map(|(raw, _)| raw.input.clone()).collect();
    stages.add("parsing", at);
    let at = Instant::now();
    let normalized = normalize::normalize_objects(&changed, &pass.config);
    stages.add("normalization", at);
    let mut values: HashMap<String, Object> = HashMap::new();
    {
        let mut contents = normalized.into_iter();
        for (raw, same) in raws.iter().zip(&unchanged) {
            if !same {
                values.insert(raw.source_id.clone(), contents.next().unwrap_or_default());
            }
        }
    }
    outcome.channels = raws.iter().any(|raw| raw.kind == "channel");
    outcome.channels_changed = raws.iter().zip(&unchanged).any(|(raw, same)| raw.kind == "channel" && !same);
    if pass.any_unavailable {
        outcome.source_ids = raws.iter().map(|raw| raw.source_id.clone()).collect();
    }
    if !pass.any_unavailable && unchanged.iter().all(|same| *same) {
        outcome.skipped = true;
        outcome.unchanged = raws.len() as u32;
    }
    Ok(Prepared { cursor: cursor.to_string(), outcome, raws, raw_hashes, fingerprints, previous_by_id, unchanged, values })
}

fn correction_key(playlist: &str, id: &str) -> String {
    js::stringify(&Value::Array(vec![Value::String(playlist.into()), Value::String(id.into())]))
}

#[allow(clippy::too_many_arguments)]
fn persist(
    connection: &Connection,
    pass: &mut Pass,
    epoch: f64,
    raws: &[Raw],
    raw_hashes: &[i64],
    fingerprints: &[String],
    previous_by_id: &HashMap<String, Previous>,
    unchanged: &[bool],
    mut values: HashMap<String, Object>,
    stages: &mut Stages,
    outcome: &mut Outcome,
    search_ids: &mut Vec<String>,
) -> Result<(), DatabaseError> {
    let at = Instant::now();
    let verified: HashSet<String> = {
        let mut statement = connection.prepare_cached("SELECT id FROM canonical_contents WHERE status='verified'").map_err(sql_error)?;
        let mut rows = statement.query([]).map_err(sql_error)?;
        let mut out = HashSet::new();
        while let Some(row) = rows.next().map_err(sql_error)? {
            out.extend(text_of(row.get_ref(0).map_err(sql_error)?));
        }
        out
    };
    let overrides: HashMap<String, String> = {
        let mut statement = connection.prepare_cached("SELECT canonical_id,value_json FROM canonical_overrides").map_err(sql_error)?;
        let mut rows = statement.query([]).map_err(sql_error)?;
        let mut out = HashMap::new();
        while let Some(row) = rows.next().map_err(sql_error)? {
            if let (Some(id), Some(json)) = (text_of(row.get_ref(0).map_err(sql_error)?), text_of(row.get_ref(1).map_err(sql_error)?)) {
                out.insert(id, json);
            }
        }
        out
    };
    let progress_ids: Vec<String> = raws
        .iter()
        .zip(unchanged)
        .filter(|(_, same)| !**same)
        .flat_map(|(raw, _)| {
            let mut ids = vec![raw.id.clone()];
            if raw.kind == "channel" {
                ids.extend(["movie", "series", "episode"].map(|kind| format!("m3u-{kind}:{}", raw.id)));
            }
            ids
        })
        .collect();
    let mut progress_keys = HashSet::new();
    if !progress_ids.is_empty() {
        let params: Vec<Sql> = progress_ids.iter().map(|id| text_sql(id)).collect();
        let sql = format!("SELECT media_id,media_kind FROM watch_progress WHERE media_id IN({})", placeholders(params.len()));
        let mut statement = connection.prepare(&sql).map_err(sql_error)?;
        let mut rows = statement.query(params_from_iter(params.iter())).map_err(sql_error)?;
        while let Some(row) = rows.next().map_err(sql_error)? {
            let media_id = text_of(row.get_ref(0).map_err(sql_error)?).unwrap_or_default();
            let media_kind = text_of(row.get_ref(1).map_err(sql_error)?).unwrap_or_default();
            progress_keys.insert(format!("{media_kind}:{media_id}"));
        }
    }
    stages.add("batchLookups", at);

    let at = Instant::now();
    let mut references: HashMap<String, Option<Reference>> = HashMap::new();
    let mut lookups: Vec<(String, String, Option<String>)> = Vec::new();
    let mut ids: Vec<String> = Vec::new();
    for (index, raw) in raws.iter().enumerate() {
        if unchanged[index] {
            continue;
        }
        let Some(value) = values.get_mut(&raw.source_id) else { continue };
        let reference = if text(value, "kind") == "live" { pass.lookup_channel(text(value, "title")) } else { None };
        if let Some(reference) = &reference {
            value.insert("title".into(), Value::String(reference.name.clone()));
            value.insert("key".into(), Value::String(normalize::words(&latin_key(&reference.name), true)));
            value.insert("edition".into(), Value::String(reference.id.clone()));
            if !truthy(value.get("country")) {
                if let Some(country) = &reference.country {
                    value.insert("country".into(), Value::String(country.clone()));
                    metadata_mut(value).insert("country".into(), meta(Value::String(country.clone()), "directory", 90, false));
                }
            }
            metadata_mut(value).insert("directory".into(), meta(Value::String(reference.id.clone()), "directory", 95, false));
            let mut genres = vec![reference.theme.clone()];
            if let Some(Value::Array(existing)) = value.get("genres") {
                genres.extend(existing.iter().filter(|genre| genre.as_str() != Some("other") && !strict(Some(genre), Some(&reference.theme))).cloned());
            }
            value.insert("genres".into(), Value::Array(genres));
            let title = value.get("title").cloned().unwrap_or(Value::Null);
            metadata_mut(value).insert("title".into(), meta(title, "directory", 95, false));
        }
        let live = text(value, "kind") == "live";
        if live && truthy(meta_field(value, "placeholder")) {
            value.insert("genres".into(), Value::Array(vec![Value::String("placeholder".into())]));
        } else if live && truthy(meta_field(value, "separator")) && reference.is_none() && !truthy(Some(&raw.tvg_id)) {
            value.insert("genres".into(), Value::Array(vec![Value::String("separator".into())]));
        }
        lookups.push((text(value, "kind").to_string(), text(value, "key").to_string(), provider_ref(value)));
        let separate = raw.kind == "channel" && truthy(pass.corrections.get(&correction_key(&raw.playlist_id, &raw.id)).and_then(|correction| correction.get("separate")));
        ids.push(format!("canonical:{}", raw.source_id));
        if separate {
            ids.push(format!("canonical-split:{}", raw.source_id));
        }
        if let Some((canonical, _, _)) = previous_by_id.get(&raw.source_id) {
            ids.push(canonical.clone());
        }
        references.insert(raw.source_id.clone(), reference);
    }
    let mut batch = Batch::new(connection, pass.any_unavailable, epoch);
    stages.add("references", at);
    let at = Instant::now();
    batch.prefetch(&lookups, &ids)?;
    stages.add("prefetch", at);

    let (high, medium) = (pass.high, pass.medium);
    for (index, raw) in raws.iter().enumerate() {
        if unchanged[index] {
            outcome.unchanged += 1;
            continue;
        }
        let head_at = Instant::now();
        let mut previous: Option<&Previous> = previous_by_id.get(&raw.source_id);
        let previous_canonical = previous.map(|(canonical, _, _)| canonical.clone());
        let mut is_favorite = raw.is_favorite;
        let mut value = values.remove(&raw.source_id).unwrap_or_default();
        let reference = references.get(&raw.source_id).cloned().flatten();
        let legacy_correction = if raw.kind == "channel" { pass.corrections.get(&correction_key(&raw.playlist_id, &raw.id)).cloned() } else { None };
        let mut parent: Option<String> = None;
        if text(&value, "kind") == "episode" {
            parent = match raw.parent_id.as_str() {
                Some(parent_id) if !parent_id.is_empty() => batch.series_source(&raw.playlist_id, parent_id)?,
                _ => None,
            };
            if parent.is_none() {
                let series_title = match value.get("seriesTitle") {
                    Some(Value::Null) | None => js_string(match &raw.parent_name {
                        Value::Null => value.get("title").unwrap_or(&Value::Null),
                        name => name,
                    }),
                    Some(title) => js_string(title),
                };
                let prior_episode = match previous {
                    Some((canonical, _, _)) => batch.row(canonical)?,
                    None => None,
                };
                let prior_parent = match prior_episode.and_then(|episode| episode.parent_id) {
                    Some(parent_id) => batch.row(&parent_id)?,
                    None => None,
                };
                let year = number(value.get("year"));
                parent = Some(match prior_parent {
                    Some(prior) if year.is_none() || prior.release_year.is_none() || year == prior.release_year => prior.id,
                    _ => format!(
                        "canonical-series:{}",
                        js::stringify(&Value::Array(vec![
                            Value::String(raw.playlist_id.clone()),
                            raw.category.clone(),
                            Value::String(series_title.clone()),
                            value.get("year").cloned().unwrap_or(Value::Null),
                        ]))
                    ),
                });
                let parent_id = parent.clone().unwrap_or_default();
                let personal: Object = overrides.get(&parent_id).and_then(|json| serde_json::from_str::<Value>(json).ok()).and_then(|value| value.as_object().cloned()).unwrap_or_default();
                let present = |key: &str| personal.get(key).filter(|value| !value.is_null());
                let mut parent_value = value.clone();
                parent_value.insert("kind".into(), Value::String("series".into()));
                parent_value.insert("title".into(), present("title").cloned().unwrap_or_else(|| Value::String(series_title.clone())));
                parent_value.insert("key".into(), value.get("key").cloned().unwrap_or(Value::Null));
                parent_value.insert("season".into(), Value::Null);
                parent_value.insert("episode".into(), Value::Null);
                parent_value.insert("episodeEnd".into(), Value::Null);
                parent_value.insert("genres".into(), present("genres").or(value.get("genres")).cloned().unwrap_or(Value::Null));
                parent_value.insert("adult".into(), present("adult").or(value.get("adult")).cloned().unwrap_or(Value::Null));
                if truthy(personal.get("title")) {
                    let title = personal.get("title").cloned().unwrap_or(Value::Null);
                    metadata_mut(&mut parent_value).insert("title".into(), meta(title, "user", 100, false));
                }
                batch.canonical(&parent_id, &mut parent_value, None, &verified, &mut pass.genres)?;
                let genres = parent_value.get("genres").and_then(Value::as_array).cloned().unwrap_or_default();
                let user = present("genres").is_some();
                batch.assign(&parent_id, AssignmentOp::Explicit { genres, origin: if user { "user" } else { "folder" }, confidence: if user { 100 } else { 60 } });
            }
        }
        let mut replacement_id: Option<String> = None;
        let mut holder: Option<Object> = None;
        if let Some((previous_id, _, _)) = previous {
            let old = batch.row(previous_id)?;
            let prior: Option<Object> = old.as_ref().and_then(|old| serde_json::from_str::<Value>(&old.metadata_json).ok()).and_then(|value| value.as_object().cloned());
            holder = prior.clone();
            let compatible = match (&prior, &old) {
                (Some(prior), Some(_)) => truthy(decide_match(&value, prior, previous_id, high, medium, Proof { same_persistent_source: true, ..Proof::default() }).get("apply")),
                _ => false,
            };
            let hint_conflict = prior.as_ref().is_some_and(|prior| {
                truthy(prior.get("tmdbHint")) && truthy(value.get("tmdbHint")) && !strict(prior.get("tmdbHint"), value.get("tmdbHint"))
            });
            if !compatible || hint_conflict {
                replacement_id = Some(format!(
                    "canonical-replacement:{}",
                    js::stringify(&Value::Array(vec![
                        Value::String(raw.source_id.clone()),
                        value.get("kind").cloned().unwrap_or(Value::Null),
                        value.get("year").cloned().unwrap_or(Value::Null),
                        value.get("season").cloned().unwrap_or(Value::Null),
                        value.get("episode").cloned().unwrap_or(Value::Null),
                        value.get("tmdbHint").cloned().unwrap_or(Value::Null),
                    ]))
                ));
                execute(connection, "DELETE FROM watch_progress WHERE media_id=? AND media_kind=?", &[text_sql(&raw.id), text_sql(&raw.kind)])?;
                if raw.kind == "movie" || raw.kind == "series" {
                    let table = if raw.kind == "movie" { "movies" } else { "series" };
                    execute(connection, &format!("UPDATE {table} SET is_favorite=0 WHERE id=?"), &[text_sql(&raw.id)])?;
                }
                is_favorite = false;
                previous = None;
                holder = None;
            }
        }
        let separate = truthy(legacy_correction.as_ref().and_then(|correction| correction.get("separate")));
        let mut canonical_id = replacement_id.clone().unwrap_or_else(|| {
            if separate {
                format!("canonical-split:{}", raw.source_id)
            } else {
                previous.map_or_else(|| format!("canonical:{}", raw.source_id), |(canonical, _, _)| canonical.clone())
            }
        });
        if Some(canonical_id.as_str()) != previous.map(|(canonical, _, _)| canonical.as_str()) {
            holder = None;
        }
        let mut decision = link_decision(previous.is_some());
        let identity_at = Instant::now();
        stages.add("loopHead", head_at);
        let kind = text(&value, "kind").to_string();
        let season = number(value.get("season"));
        let episode = number(value.get("episode"));
        let candidates = match (&parent, season, episode) {
            (Some(parent), Some(season), Some(episode)) if kind == "episode" => batch.episode_candidates(parent, season, episode, number(value.get("episodeEnd")))?,
            _ => {
                let reference_of = provider_ref(&value);
                batch.candidates(&kind, text(&value, "key"), number(value.get("year")), reference_of.as_deref())?
            }
        };
        stages.add("identification", identity_at);
        let match_at = Instant::now();
        if previous.is_none() && replacement_id.is_none() && !separate {
            for candidate in &candidates {
                if kind == "episode" && candidate.parent_id != parent {
                    continue;
                }
                let mut content: Object = serde_json::from_str::<Value>(&candidate.metadata_json).ok().and_then(|value| value.as_object().cloned()).unwrap_or_default();
                content.insert("id".into(), Value::String(candidate.id.clone()));
                content.insert("parentId".into(), candidate.parent_id.clone().map_or(Value::Null, Value::String));
                let known = kind == "live" && reference.is_some() && (truthy(value.get("country")) || truthy(value.get("language")));
                let guide = meta_value(&content, "epg");
                let equal_guide = truthy(Some(&raw.tvg_id)) && strict(guide, Some(&raw.tvg_id));
                let same_episode_coordinates = kind == "episode" && parent == candidate.parent_id && episode.is_some() && season.is_some();
                let guide_conflict = truthy(Some(&raw.tvg_id)) && truthy(guide) && !equal_guide;
                let same_directory_edition = known
                    && !guide_conflict
                    && strict(meta_value(&content, "directory"), reference.as_ref().map(|reference| Value::String(reference.id.clone())).as_ref())
                    && (equal_guide || batch.has_available_source(&candidate.id, &raw.playlist_id)?);
                let moved_endpoint = match &raw.url {
                    Some(url) if kind == "movie" && not_null(value.get("year")) && truthy(Some(url)) && strict(value.get("year"), content.get("year")) => {
                        batch.moved_endpoint(&candidate.id, &raw.playlist_id, url)?
                    }
                    _ => false,
                };
                let mut found = decide_match(
                    &value,
                    &content,
                    &candidate.id,
                    high,
                    medium,
                    Proof { same_persistent_source: moved_endpoint, same_episode_coordinates, same_directory_edition },
                );
                let apply = truthy(found.get("apply"));
                if moved_endpoint && apply {
                    found.insert("reasons".into(), Value::Array(vec![Value::String("unchanged-media-endpoint-title-year".into())]));
                }
                if apply {
                    canonical_id = candidate.id.clone();
                    decision = found;
                    holder = Some(content);
                    outcome.merged += 1;
                    break;
                }
                if found.get("level").and_then(Value::as_str) == Some("MEDIUM") {
                    decision = found;
                    outcome.proposed += 1;
                }
            }
        }
        stages.add("deduplication", match_at);
        let override_value: Option<Object> = match overrides.get(&canonical_id) {
            Some(json) => Some(serde_json::from_str::<Value>(json).ok().and_then(|value| value.as_object().cloned()).unwrap_or_default()),
            None => legacy_correction.as_ref().and_then(Value::as_object).map(|correction| {
                let mut out = Map::new();
                out.insert("title".into(), correction.get("name").cloned().unwrap_or(Value::Null));
                if truthy(correction.get("theme")) {
                    out.insert("genres".into(), Value::Array(vec![correction.get("theme").cloned().unwrap_or(Value::Null)]));
                }
                if let Some(language) = correction.get("language") {
                    out.insert("language".into(), language.clone());
                }
                if let Some(country) = correction.get("country") {
                    out.insert("country".into(), country.clone());
                }
                out
            }),
        };
        let override_genres = override_value.as_ref().and_then(|value| value.get("genres")).filter(|genres| truthy(Some(genres))).cloned();
        if let Some(override_value) = &override_value {
            if let Some(title) = override_value.get("title").filter(|title| truthy(Some(title))) {
                let title_text = js_string(title);
                value.insert("title".into(), title.clone());
                value.insert("key".into(), Value::String(title_text.nfkd().collect::<String>().to_lowercase()));
                metadata_mut(&mut value).insert("title".into(), meta(title.clone(), "user", 100, false));
            }
            if let Some(genres) = &override_genres {
                value.insert("genres".into(), genres.clone());
                metadata_mut(&mut value).insert("categories".into(), meta(genres.clone(), "user", 100, false));
            }
            if let Some(adult) = override_value.get("adult") {
                value.insert("adult".into(), adult.clone());
            }
            if let Some(language) = override_value.get("language") {
                value.insert("language".into(), language.clone());
                metadata_mut(&mut value).insert("language".into(), meta(language.clone(), "user", 100, false));
            }
            if let Some(country) = override_value.get("country") {
                value.insert("country".into(), country.clone());
                metadata_mut(&mut value).insert("country".into(), meta(country.clone(), "user", 100, false));
            }
        }
        if truthy(Some(&raw.tvg_id)) {
            metadata_mut(&mut value).insert("epg".into(), meta(raw.tvg_id.clone(), "provider", 90, false));
        }
        if previous.is_none() && canonical_id == format!("canonical:{}", raw.source_id) {
            outcome.created += 1;
        }
        if !truthy(decision.get("apply")) || previous.is_none() {
            outcome.unresolved += 1;
        }
        let serialize_at = Instant::now();
        let mut merged = merged_value(&value, holder.as_ref(), &pass.preferred);
        match &mut merged {
            Some(merged) => batch.canonical(&canonical_id, merged, parent.as_deref(), &verified, &mut pass.genres)?,
            None => batch.canonical(&canonical_id, &mut value, parent.as_deref(), &verified, &mut pass.genres)?,
        };
        let tail_at = Instant::now();
        stages.add("serialize", serialize_at);
        if reference.is_some() {
            batch.identify(&canonical_id);
        }
        let kind = text(&value, "kind").to_string();
        if raw.kind == "channel" && kind == "episode" {
            batch.flush(&pass.genres, stages)?;
        }
        let (legacy_kind, legacy_id) = materialize_m3u(connection, raw, &value, &canonical_id, parent.as_deref())?;
        if raw.kind == "channel" && kind == "episode" {
            if let Some(parent) = &parent {
                batch.search(parent);
            }
        }
        if raw.kind == "channel" {
            if let Some(parent) = &parent {
                pass.genres.leave(parent);
            }
        }
        let genres_of_source = value.get("genres").and_then(Value::as_array).cloned().unwrap_or_default();
        batch.source(
            vec![
                text_sql(&raw.source_id),
                text_sql(&raw.playlist_id),
                text_sql(&raw.kind),
                text_sql(&raw.id),
                text_sql(&legacy_kind),
                text_sql(&legacy_id),
                bind(Some(&raw.provider_id)),
                text_sql(&canonical_id),
                text_sql(""),
                text_sql(""),
                Sql::Integer(raw_hashes[index]),
                bind(Some(&raw.name)),
                bind(raw.url.as_ref()),
                bind(value.get("country")),
                bind(value.get("quality")),
                value.get("genres").map_or(Sql::Null, |genres| Sql::Text(js::stringify(genres))),
                Sql::Text(js::stringify(&Value::Object(decision))),
                text_sql(&fingerprints[index]),
                bind(value.get("language")),
            ],
            previous_canonical.as_deref(),
            &genres_of_source,
            &mut pass.genres,
            stages,
        )?;
        batch.assign(&canonical_id, AssignmentOp::Delete { keep_tmdb: override_genres.is_none() });
        let provided = truthy(Some(&raw.genre));
        match &override_genres {
            Some(genres) => batch.assign(
                &canonical_id,
                AssignmentOp::Explicit { genres: genres.as_array().cloned().unwrap_or_default(), origin: "user", confidence: if provided { 90 } else { 60 } },
            ),
            None => batch.assign(&canonical_id, AssignmentOp::Sources { origin: if provided { "provider" } else { "folder" }, confidence: if provided { 90 } else { 60 } }),
        }
        if override_genres.is_none() && truthy(meta_field(&value, "enrichment").and_then(|entry| entry.get("verified"))) {
            let genres = verified_genre_ids(meta_value(&value, "enrichment").and_then(|enriched| enriched.get("genres")));
            batch.assign(&canonical_id, AssignmentOp::Explicit { genres, origin: "tmdb", confidence: 100 });
        }
        let progress = progress_keys.contains(&format!("{legacy_kind}:{legacy_id}"));
        if is_favorite || progress {
            batch.flush(&pass.genres, stages)?;
        }
        if is_favorite {
            execute(
                connection,
                "INSERT INTO canonical_user_state(canonical_id,is_favorite) VALUES(?,?) ON CONFLICT(canonical_id) DO UPDATE SET is_favorite=MAX(canonical_user_state.is_favorite,excluded.is_favorite)",
                &[text_sql(&canonical_id), Sql::Integer(1)],
            )?;
        }
        if progress {
            execute(
                connection,
                "INSERT INTO canonical_user_state(canonical_id,position,duration,progress_updated_at)
            SELECT ?,position_seconds,duration_seconds,updated_at FROM watch_progress WHERE media_id=? AND media_kind=?
            ON CONFLICT(canonical_id) DO UPDATE SET
              position=CASE WHEN excluded.progress_updated_at>COALESCE(canonical_user_state.progress_updated_at,'') THEN excluded.position ELSE canonical_user_state.position END,
              duration=CASE WHEN excluded.progress_updated_at>COALESCE(canonical_user_state.progress_updated_at,'') THEN excluded.duration ELSE canonical_user_state.duration END,
              progress_updated_at=MAX(COALESCE(canonical_user_state.progress_updated_at,''),excluded.progress_updated_at)",
                &[text_sql(&canonical_id), text_sql(&legacy_id), text_sql(&legacy_kind)],
            )?;
        }
        stages.add("loopTail", tail_at);
        outcome.processed += 1;
    }
    batch.flush(&pass.genres, stages)?;
    *search_ids = std::mem::take(&mut batch.search_ids);
    Ok(())
}

/// A whole pass on a database file, with the steps `rebuildBatches` keeps in JavaScript (categories, one
/// transaction per batch, sources restored, materialized series): `scripts/verify-core-xtream.cjs` compares
/// its rows with those of the TypeScript pass. Returns the totals as JSON.
#[doc(hidden)]
/// NEXUS_FRAMES probe of `aggregate_database_file`: stage times and pages written per commit.
struct Probe<'a> {
    enabled: bool,
    path: &'a str,
    frames_total: i64,
    commits: i64,
    stage_totals: std::collections::BTreeMap<String, f64>,
}

impl Probe<'_> {
    fn add(&mut self, name: &str, since: Instant) {
        if self.enabled {
            *self.stage_totals.entry(name.into()).or_insert(0.0) += since.elapsed().as_secs_f64() * 1000.0;
        }
    }

    fn stages(&mut self, stages: &Object) {
        if self.enabled {
            for (name, value) in stages {
                *self.stage_totals.entry(name.clone()).or_insert(0.0) += value.as_f64().unwrap_or_default();
            }
        }
    }

    /// Ends the transaction; with the probe, checkpoints and counts the pages it wrote.
    fn commit(&mut self, connection: &Connection) -> Result<(), DatabaseError> {
        let commit_at = Instant::now();
        connection.execute_batch("UPDATE aggregation_bulk SET active=0 WHERE id=1; COMMIT").map_err(sql_error)?;
        self.add("commit", commit_at);
        if !self.enabled {
            return Ok(());
        }
        if let Ok(out) = std::env::var("NEXUS_PAGES") {
            use std::io::Write;
            let wal = std::fs::read(format!("{}-wal", self.path)).unwrap_or_default();
            let page_size = u32::from_be_bytes(wal.get(8..12).and_then(|b| b.try_into().ok()).unwrap_or([0, 0, 16, 0])) as usize;
            let mut pages = Vec::new();
            let mut at = 32;
            while at + 24 + page_size <= wal.len() {
                pages.push(u32::from_be_bytes(wal[at..at + 4].try_into().unwrap()).to_string());
                at += 24 + page_size;
            }
            let mut file = std::fs::OpenOptions::new().create(true).append(true).open(out).unwrap();
            writeln!(file, "{}", pages.join(" ")).unwrap();
        }
        let checkpoint_at = Instant::now();
        let frames: i64 = connection.query_row("PRAGMA wal_checkpoint(PASSIVE)", [], |row| row.get(1)).map_err(sql_error)?;
        self.add("probeCheckpoint", checkpoint_at);
        self.frames_total += frames;
        self.commits += 1;
        Ok(())
    }
}

pub fn aggregate_database_file(path: &str, options: &str) -> Result<String, DatabaseError> {
    let connection = Connection::open(path).map_err(sql_error)?;
    // The app's batch writer connection (`WRITE_CONNECTION_PRAGMAS`).
    connection
        .execute_batch("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA temp_store = MEMORY; PRAGMA cache_size = -16000; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA wal_autocheckpoint = 8192")
        .map_err(sql_error)?;
    // NEXUS_FRAMES=1: pages each commit writes to the journal (checkpointed after each commit, a time the
    // app spreads over its commits) and the time of each stage, summed over the pass, on stderr.
    let frames_probe = std::env::var("NEXUS_FRAMES").is_ok();
    if frames_probe {
        connection.execute_batch("PRAGMA wal_autocheckpoint = 0").map_err(sql_error)?;
    }
    let mut pass = Pass::parse(options)?;
    let parsed: Object = serde_json::from_str(options).map_err(input_error)?;
    let epoch = parsed.get("epoch").and_then(Value::as_f64).unwrap_or(0.0);
    let categories = parsed.get("rules").and_then(|rules| rules.get("categories")).and_then(Value::as_array).cloned().unwrap_or_default();
    for category in &categories {
        let field = |key: &str| bind(category.get(key));
        let hidden = Sql::Integer((category.get("axis").and_then(Value::as_str) == Some("system")).into());
        execute(
            &connection,
            "INSERT INTO canonical_categories(id,label_fr,label_en,axis,hidden) VALUES(?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
            &[field("id"), field("fr"), field("en"), field("axis"), hidden],
        )?;
    }
    // `PRESENTATION_INDEXES` of `AggregationRepository.ts`: built once at the end of the first pass.
    const PRESENTATION_INDEXES: [(&str, &str); 3] = [
        ("canonical_kind_recent", "canonical_contents(kind, adult, release_year DESC, updated_at DESC, search_key, id)"),
        ("canonical_kind_adult", "canonical_contents(kind, adult, search_key, id)"),
        ("canonical_category_contents", "canonical_assignments(category_id, canonical_id)"),
    ];
    let first_pass = connection.query_row("SELECT has_index FROM aggregation_jobs WHERE id=1", [], |row| row.get::<_, i64>(0)).unwrap_or(0) == 0;
    if first_pass {
        for (name, _) in PRESENTATION_INDEXES {
            connection.execute_batch(&format!("DROP INDEX IF EXISTS {name}")).map_err(sql_error)?;
        }
    }
    let mut cursor = String::new();
    let mut totals: Map<String, Value> = Map::new();
    let count = |result: &Object, name: &str| result.get(name).and_then(Value::as_u64).unwrap_or_default();
    // As the app does (`AGGREGATION_TRANSACTION_MS`): several pages per transaction. NEXUS_GROUP=n writes n
    // pages per transaction, 1 by default; the pass gives the same rows whatever the grouping.
    let group = std::env::var("NEXUS_GROUP").ok().and_then(|value| value.parse::<usize>().ok()).unwrap_or(1).max(1);
    let mut open = false;
    let mut pages_in_transaction = 0usize;
    let mut probe = Probe { enabled: frames_probe, path, frames_total: 0, commits: 0, stage_totals: std::collections::BTreeMap::new() };
    loop {
        // As the app does: the first page of a transaction is read outside it, which a page left unchanged skips.
        let prepare_at = Instant::now();
        let prepared: Object = serde_json::from_str(&prepare_batch(&connection, &mut pass, &cursor)?).map_err(input_error)?;
        probe.add("prepareWall", prepare_at);
        if count(&prepared, "rows") == 0 {
            break;
        }
        if prepared.get("skipped").and_then(Value::as_bool).unwrap_or_default() {
            let total = totals.get("unchanged").and_then(Value::as_u64).unwrap_or_default() + count(&prepared, "unchanged");
            totals.insert("unchanged".into(), Value::from(total));
            cursor = prepared.get("lastPageKey").and_then(Value::as_str).unwrap_or_default().to_string();
            continue;
        }
        if !open {
            connection.execute_batch("BEGIN IMMEDIATE; UPDATE aggregation_bulk SET active=1 WHERE id=1").map_err(sql_error)?;
            open = true;
        }
        let batch_at = Instant::now();
        let result = aggregate_batch(&connection, &mut pass, &cursor, epoch);
        probe.add("batchWall", batch_at);
        let result: Object = match result {
            Ok(json) => serde_json::from_str(&json).map_err(input_error)?,
            Err(error) => {
                let _ = connection.execute_batch("ROLLBACK");
                return Err(error);
            }
        };
        if result.get("rows").and_then(Value::as_u64).unwrap_or_default() == 0 {
            break;
        }
        let ids: Vec<Sql> = result.get("sourceIds").and_then(Value::as_array).into_iter().flatten().map(|id| bind(Some(id))).collect();
        if pass.any_unavailable && !ids.is_empty() {
            execute_uncached(&connection, &format!("UPDATE aggregation_sources SET available=1 WHERE available=0 AND id IN({})", placeholders(ids.len())), &ids)?;
        }
        for stages in [prepared.get("stages"), result.get("stages")].into_iter().flatten().filter_map(Value::as_object) {
            probe.stages(stages);
        }
        pages_in_transaction += 1;
        if pages_in_transaction == group {
            probe.commit(&connection)?;
            open = false;
            pages_in_transaction = 0;
        }
        for name in ["processed", "unchanged", "created", "merged", "proposed", "unresolved"] {
            let total = totals.get(name).and_then(Value::as_u64).unwrap_or_default() + count(&result, name);
            totals.insert(name.into(), Value::from(total));
        }
        cursor = result.get("lastPageKey").and_then(Value::as_str).unwrap_or_default().to_string();
    }
    if open {
        probe.commit(&connection)?;
    }
    let Probe { frames_total, commits, mut stage_totals, .. } = probe;
    let final_at = Instant::now();
    if first_pass {
        for (name, columns) in PRESENTATION_INDEXES {
            connection.execute_batch(&format!("CREATE INDEX IF NOT EXISTS {name} ON {columns}")).map_err(sql_error)?;
        }
    }
    connection
        .execute_batch("UPDATE aggregation_sources SET available=CASE WHEN EXISTS(SELECT 1 FROM canonical_contents ep JOIN aggregation_sources original ON original.canonical_id=ep.id WHERE ep.parent_id=aggregation_sources.canonical_id AND original.playlist_id=aggregation_sources.playlist_id AND original.legacy_kind='episode' AND original.available=1) THEN 1 ELSE 0 END WHERE origin_kind='materialized-series'")
        .map_err(sql_error)?;
    if frames_probe {
        stage_totals.insert("finalUpdate".into(), final_at.elapsed().as_secs_f64() * 1000.0);
        eprintln!("{commits} commits, {frames_total} pages written, {} per commit", frames_total / commits.max(1));
        eprintln!("{}", stage_totals.iter().map(|(name, ms)| format!("{name} {:.0}", ms)).collect::<Vec<_>>().join(", "));
    }
    Ok(js::stringify(&Value::Object(totals)))
}
