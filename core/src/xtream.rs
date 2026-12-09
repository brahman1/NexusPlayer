//! An Xtream section (Live, movies or series) read as it downloads and turned into the rows the app
//! stores, as `readCatalogJson`, `readCatalogItems` and `XtreamImportRepository.persistSection` did in
//! TypeScript. JavaScript hands over the bytes as they arrive and keeps no list; the rows wait here,
//! compactly, until `Database::store_xtream_section` writes them in the app's transaction.

// Without the database (the WebAssembly build so far), the rows are read but nothing writes them.
#![cfg_attr(not(feature = "database"), allow(dead_code))]

use std::collections::{HashMap, HashSet};
use std::fmt;
use std::sync::{Arc, Mutex};

use serde_json::{Map, Value};

use crate::js;
use crate::presentation::{self, CategoryKind};

/// Longest entry, in UTF-16 code units of its JSON text (as in `readCatalogJson`).
const MAX_ENTRY: usize = 128 * 1024;
const MAX_ENTRIES: usize = 250_000;
/// Longest provider record kept (`serializeProviderPayload`).
const MAX_RECORD: usize = 128_000;

/// Fields of a provider record that something reads back (`PROVIDER_PAYLOAD_FIELDS` in TypeScript):
/// classification (`NORMALIZE_PAYLOAD_FIELDS`), the provider's channel order and the days of replay. The
/// rest (artwork, trailers, direct addresses that can carry the account) is not kept.
pub(crate) const PROVIDER_PAYLOAD_FIELDS: [&str; 24] = [
    "tvg-language", "language", "tvg-country", "country", "stream_type", "tvg-type", "type", "is_adult", "edition", "tmdb_id", "tmdb-id", "tmdb",
    "original_title", "original_name", "plot", "director", "cast", "production_countries", "duration", "rating", "releaseDate", "num", "tv_archive",
    "tv_archive_duration",
];

/// `providerPayload`: the kept fields of a record, in the record's own order, as JSON text.
pub(crate) fn provider_payload(record: &Map<String, Value>) -> String {
    let kept: Map<String, Value> = record.iter().filter(|(key, _)| PROVIDER_PAYLOAD_FIELDS.contains(&key.as_str())).map(|(key, value)| (key.clone(), value.clone())).collect();
    js::stringify(&Value::Object(kept))
}

#[derive(Debug, PartialEq, uniffi::Error)]
#[uniffi(flat_error)]
pub enum XtreamError {
    /// Not a JSON list of objects, or cut short.
    Malformed,
    /// An entry without a numeric id or a name, or with an odd file extension.
    InvalidEntry,
    /// More than 250 000 entries.
    TooManyEntries,
    /// One entry's provider record is over 128 000 characters.
    RecordTooLarge,
    /// The reader was used in the wrong order (bytes after `finish`, rows taken twice).
    Usage(String),
}

impl fmt::Display for XtreamError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            XtreamError::Malformed => f.write_str("Xtream list is incomplete or invalid"),
            XtreamError::InvalidEntry => f.write_str("Xtream list has an invalid entry"),
            XtreamError::TooManyEntries => f.write_str("Xtream list has more than 250000 entries"),
            XtreamError::RecordTooLarge => f.write_str("Provider metadata record exceeds limit"),
            XtreamError::Usage(message) => f.write_str(message),
        }
    }
}

impl std::error::Error for XtreamError {}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum Section {
    Live,
    Movies,
    Series,
}

impl Section {
    fn kind(self) -> CategoryKind {
        match self {
            Section::Live => CategoryKind::Live,
            Section::Movies => CategoryKind::Movie,
            Section::Series => CategoryKind::Series,
        }
    }
    fn id_key(self) -> &'static str {
        if self == Section::Series { "series_id" } else { "stream_id" }
    }
    pub(crate) fn entity_insert(self) -> &'static str {
        match self {
            Section::Live => "INSERT INTO channels (id, playlist_id, category_id, name, display_name, sort_name, stream_url, tvg_id, tvg_name, logo_url, language, country, provider_order) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
            Section::Movies => "INSERT INTO movies (id, playlist_id, category_id, name, display_name, sort_name, stream_url, poster_url, plot, release_year, external_id, genre, rating, backdrop_url, added_at, list_signature) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            Section::Series => "INSERT INTO series (id, playlist_id, category_id, name, display_name, sort_name, poster_url, plot, external_id, genre, rating, backdrop_url, release_year, added_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        }
    }
}

pub(crate) const CATEGORY_INSERT: &str = "INSERT INTO categories (id, playlist_id, name, display_name, sort_name, kind, position) VALUES (?,?,?,?,?,?,?)";
pub(crate) const PAYLOAD_INSERT: &str = "INSERT INTO aggregation_payloads(playlist_id,kind,legacy_id,payload) VALUES (?,?,?,?) ON CONFLICT(playlist_id,kind,legacy_id) DO UPDATE SET payload=excluded.payload WHERE aggregation_payloads.payload IS NOT excluded.payload";

/// One SQL value, as expo-sqlite binds a JavaScript value.
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Cell<'a> {
    Null,
    Integer(i64),
    Real(f64),
    Text(&'a str),
}

/// Rows of a fixed width, packed: a tag byte per cell, then 8 bytes or a length and the text. Whole rows
/// fill a block of 4 MB, which is then compressed (LZ4): the provider records are JSON and shrink several
/// times, so a large source's movies wait in a few tens of MB rather than 130.
#[derive(Default)]
pub(crate) struct Rows {
    sealed: Vec<Vec<u8>>,
    open: Vec<u8>,
    row: Vec<u8>,
    pub(crate) count: usize,
}

const BLOCK: usize = 4 * 1024 * 1024;

impl Rows {
    pub(crate) fn null(&mut self) {
        self.row.push(0);
    }
    pub(crate) fn text(&mut self, value: &str) {
        self.row.push(3);
        self.row.extend_from_slice(&(value.len() as u32).to_le_bytes());
        self.row.extend_from_slice(value.as_bytes());
    }
    pub(crate) fn optional(&mut self, value: Option<&str>) {
        match value {
            Some(value) => self.text(value),
            None => self.null(),
        }
    }
    /// A JavaScript number: an integer when it has no fractional part.
    pub(crate) fn number(&mut self, value: f64) {
        if value.fract() == 0.0 && value.abs() < 9.2e18 {
            self.row.push(1);
            self.row.extend_from_slice(&(value as i64).to_le_bytes());
        } else {
            self.row.push(2);
            self.row.extend_from_slice(&value.to_le_bytes());
        }
    }
    pub(crate) fn optional_number(&mut self, value: Option<f64>) {
        match value {
            Some(value) => self.number(value),
            None => self.null(),
        }
    }
    pub(crate) fn end_row(&mut self) {
        if !self.open.is_empty() && self.open.len() + self.row.len() > BLOCK {
            self.sealed.push(lz4_flex::compress_prepend_size(&self.open));
            self.open.clear();
        }
        if self.open.capacity() == 0 {
            self.open.reserve_exact(BLOCK);
        }
        self.open.extend_from_slice(&self.row);
        self.row.clear();
        self.count += 1;
    }

    /// Each row's cells, `width` at a time.
    pub(crate) fn each<E>(&self, width: usize, mut row: impl FnMut(&[Cell<'_>]) -> Result<(), E>) -> Result<(), E> {
        for index in 0..=self.sealed.len() {
            let unpacked;
            let mut cells = Vec::with_capacity(width);
            let data: &[u8] = match self.sealed.get(index) {
                // Compressed by `end_row` just above: it always reads back.
                Some(block) => {
                    unpacked = lz4_flex::decompress_size_prepended(block).unwrap_or_default();
                    &unpacked
                }
                None => &self.open,
            };
            let mut at = 0;
            let read = |at: &mut usize, size: usize| {
                let bytes = &data[*at..*at + size];
                *at += size;
                bytes
            };
            while at < data.len() {
                cells.clear();
                for _ in 0..width {
                    let tag = data[at];
                    at += 1;
                    cells.push(match tag {
                        1 => Cell::Integer(i64::from_le_bytes(read(&mut at, 8).try_into().unwrap_or_default())),
                        2 => Cell::Real(f64::from_le_bytes(read(&mut at, 8).try_into().unwrap_or_default())),
                        3 => {
                            let length = u32::from_le_bytes(read(&mut at, 4).try_into().unwrap_or_default()) as usize;
                            // Only whole UTF-8 texts are written in.
                            Cell::Text(std::str::from_utf8(read(&mut at, length)).unwrap_or_default())
                        }
                        _ => Cell::Null,
                    });
                }
                row(&cells)?;
            }
        }
        Ok(())
    }
}

/// What `store_xtream_section` writes: categories, provider records, then the section's own rows.
pub(crate) struct Staged {
    pub(crate) section: Section,
    pub(crate) playlist_id: String,
    pub(crate) categories: Rows,
    pub(crate) payloads: Rows,
    pub(crate) entities: Rows,
}

impl Section {
    pub(crate) fn width(self) -> usize {
        match self {
            Section::Live => 13,
            Section::Movies => 16,
            Section::Series => 14,
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Scan {
    Start,
    Value,
    Object,
    Separator,
    End,
}

struct Reader {
    section: Section,
    playlist_id: String,
    local_offset_minutes: i32,
    category_ids: HashMap<String, (String, String)>,
    // Scanner of the JSON list.
    scan: Scan,
    allow_end: bool,
    depth: u32,
    quoted: bool,
    escaped: bool,
    entry: Vec<u8>,
    entry_units: usize,
    partial: Vec<u8>,
    entries: usize,
    // Entries kept (first of each id) and their rows.
    seen: HashSet<String>,
    invalid: bool,
    staged: Option<Staged>,
    finished: bool,
}

/// Reads one section of an Xtream catalog from the bytes of its list.
#[derive(uniffi::Object)]
pub struct XtreamSectionReader {
    reader: Mutex<Reader>,
}

#[uniffi::export]
impl XtreamSectionReader {
    /// `section` is `live`, `vod` or `series`; `categories` the JSON text of the section's category list;
    /// `region` the device's region (`viewerRegion`), which sorts its country's categories first;
    /// `local_offset_minutes` its `getTimezoneOffset()`, for dates written without a zone.
    #[uniffi::constructor]
    pub fn new(section: String, playlist_id: String, categories: String, region: Option<String>, local_offset_minutes: i32) -> Result<Arc<Self>, XtreamError> {
        let section = match section.as_str() {
            "live" => Section::Live,
            "vod" => Section::Movies,
            "series" => Section::Series,
            other => return Err(XtreamError::Usage(format!("unknown Xtream section {other}"))),
        };
        let mut reader = Reader {
            section,
            playlist_id: playlist_id.clone(),
            local_offset_minutes,
            category_ids: HashMap::new(),
            scan: Scan::Start,
            allow_end: true,
            depth: 0,
            quoted: false,
            escaped: false,
            entry: Vec::new(),
            entry_units: 0,
            partial: Vec::new(),
            entries: 0,
            seen: HashSet::new(),
            invalid: false,
            staged: Some(Staged { section, playlist_id, categories: Rows::default(), payloads: Rows::default(), entities: Rows::default() }),
            finished: false,
        };
        reader.read_categories(&categories, region.as_deref())?;
        Ok(Arc::new(XtreamSectionReader { reader: Mutex::new(reader) }))
    }

    /// The next bytes of the list, cut anywhere.
    pub fn push(&self, chunk: Vec<u8>) -> Result<(), XtreamError> {
        let mut reader = self.lock()?;
        if reader.finished {
            return Err(XtreamError::Usage("Xtream list already finished".into()));
        }
        reader.push(chunk)
    }

    /// The list is complete: checks its end, and returns how many entries are kept (one per id).
    pub fn finish(&self) -> Result<u32, XtreamError> {
        let mut reader = self.lock()?;
        if !reader.partial.is_empty() || reader.scan != Scan::End {
            return Err(XtreamError::Malformed);
        }
        if reader.invalid {
            return Err(XtreamError::InvalidEntry);
        }
        reader.finished = true;
        Ok(reader.staged.as_ref().map_or(0, |staged| staged.entities.count) as u32)
    }

    /// A finished series list: each series' id and its date in the list (`last_modified`), from which a
    /// refresh picks the series whose episodes it reads again (`seriesToReadAgain`).
    pub fn listed_series(&self) -> Result<Vec<XtreamListedSeries>, XtreamError> {
        let reader = self.lock()?;
        let staged = reader.staged.as_ref().filter(|_| reader.finished).ok_or_else(|| XtreamError::Usage("Xtream list not finished".into()))?;
        if staged.section != Section::Series {
            return Err(XtreamError::Usage("not a series list".into()));
        }
        let mut listed = Vec::with_capacity(staged.entities.count);
        staged.entities.each(staged.section.width(), |cells| {
            let text = |cell: &Cell<'_>| if let Cell::Text(text) = cell { Some(text.to_string()) } else { None };
            listed.push(XtreamListedSeries { id: text(&cells[0]).unwrap_or_default(), added_at: text(&cells[13]) });
            Ok::<_, XtreamError>(())
        })?;
        Ok(listed)
    }
}

/// The same reading, off the app's JavaScript thread: Android, iOS and Apple TV hand each piece of a large list
/// (the movies, the series) to a thread of the core, so that the screens stay smooth while it is read.
/// The app awaits each piece before the next, which keeps them in order.
#[cfg(feature = "database")]
#[uniffi::export]
impl XtreamSectionReader {
    pub async fn push_async(self: Arc<Self>, chunk: Vec<u8>) -> Result<(), XtreamError> {
        crate::off_thread::run("nexus-xtream-read", move || self.push(chunk)).await.unwrap_or_else(|| Err(XtreamError::Usage("Xtream reader thread stopped".into())))
    }
}

/// A series of a list, for `XtreamSectionReader::listed_series`.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct XtreamListedSeries {
    pub id: String,
    pub added_at: Option<String>,
}

impl XtreamSectionReader {
    fn lock(&self) -> Result<std::sync::MutexGuard<'_, Reader>, XtreamError> {
        self.reader.lock().map_err(|_| XtreamError::Usage("Xtream reader failed earlier".into()))
    }

    /// The rows of a finished list, once.
    pub(crate) fn take(&self) -> Result<Staged, XtreamError> {
        let mut reader = self.lock()?;
        if !reader.finished {
            return Err(XtreamError::Usage("Xtream list not finished".into()));
        }
        reader.staged.take().ok_or_else(|| XtreamError::Usage("Xtream rows already stored".into()))
    }
}

/// `isId`: a non-negative safe integer, or digits.
fn id_text(value: Option<&Value>) -> Option<String> {
    match value? {
        Value::Number(number) => number.as_f64().filter(|id| js::is_safe_integer(*id) && *id >= 0.0).map(js::number_text),
        Value::String(text) if !text.is_empty() && text.bytes().all(|b| b.is_ascii_digit()) => Some(text.clone()),
        _ => None,
    }
}

/// `optionalText`: a text, or a finite number written as JavaScript writes it.
fn optional_text(item: &Map<String, Value>, key: &str) -> Option<String> {
    match item.get(key)? {
        Value::String(text) => Some(text.clone()),
        Value::Number(number) => number.as_f64().filter(|value| value.is_finite()).map(js::number_text),
        _ => None,
    }
}

/// `value || null` for an optional text.
fn present(value: Option<String>) -> Option<String> {
    value.filter(|text| !text.is_empty())
}

fn artwork(value: Option<&Value>) -> Option<String> {
    match value? {
        Value::Array(items) => items.iter().find_map(|item| item.as_str().map(js::trim).filter(|text| !text.is_empty())).map(str::to_string),
        Value::String(text) => Some(js::trim(text)).filter(|text| !text.is_empty()).map(str::to_string),
        _ => None,
    }
}

fn rating(value: Option<&Value>) -> Option<f64> {
    Some(js::value_number(value)).filter(|rating| rating.is_finite() && (0.0..=10.0).contains(rating))
}

fn release_year(text: Option<String>) -> Option<f64> {
    let year = js::parse_int(js::prefix_units(text.as_deref().unwrap_or(""), 4));
    (!year.is_nan() && year != 0.0).then_some(year)
}

fn timestamp(text: Option<String>, local_offset_minutes: i32) -> Option<String> {
    let text = text?;
    let text = js::trim(&text);
    if text.is_empty() {
        return None;
    }
    let milliseconds = if text.bytes().all(|b| b.is_ascii_digit()) {
        js::string_number(text) * 1000.0
    } else {
        js::parse_iso_date(text, local_offset_minutes)?
    };
    js::iso_date(milliseconds)
}

fn provider_order(value: Option<&Value>, index: usize) -> f64 {
    let number = match value {
        Some(Value::Number(number)) => number.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(text)) if !js::trim(text).is_empty() => js::string_number(text),
        _ => f64::NAN,
    };
    if js::is_safe_integer(number) && number > 0.0 { number } else { (index + 1) as f64 }
}

pub(crate) fn number_value(value: Option<f64>) -> Value {
    value.and_then(serde_json::Number::from_f64).map_or(Value::Null, Value::Number)
}

pub(crate) fn text_value(value: Option<&str>) -> Value {
    value.map_or(Value::Null, |text| Value::String(text.to_string()))
}

impl Reader {
    fn read_categories(&mut self, json: &str, region: Option<&str>) -> Result<(), XtreamError> {
        let Ok(Value::Array(items)) = serde_json::from_str::<Value>(json) else { return Err(XtreamError::InvalidEntry) };
        let kind = self.section.kind();
        let mut position = 0;
        let staged = self.staged.as_mut().ok_or(XtreamError::Malformed)?;
        let mut checked = Vec::with_capacity(items.len());
        for item in &items {
            let Value::Object(item) = item else { return Err(XtreamError::InvalidEntry) };
            let (Some(id), Some(Value::String(name))) = (id_text(item.get("category_id")), item.get("category_name")) else {
                return Err(XtreamError::InvalidEntry);
            };
            checked.push((id, name.as_str()));
        }
        for (provider_id, name) in checked {
            if self.category_ids.contains_key(&provider_id) {
                continue;
            }
            let id = js::xtream_id("category", &format!("{}:{}:{provider_id}", self.playlist_id, kind.name()));
            let name = if name.is_empty() { "Sans catégorie" } else { name };
            let rows = &mut staged.categories;
            rows.text(&id);
            rows.text(&self.playlist_id);
            rows.text(name);
            rows.text(&presentation::category_display_name(name, kind));
            rows.text(&presentation::category_sort_key(name, kind, region));
            rows.text(kind.name());
            rows.number(f64::from(position));
            rows.end_row();
            position += 1;
            self.category_ids.insert(provider_id, (id, name.to_string()));
        }
        Ok(())
    }

    fn push(&mut self, chunk: Vec<u8>) -> Result<(), XtreamError> {
        let bytes = if self.partial.is_empty() {
            chunk
        } else {
            let mut joined = std::mem::take(&mut self.partial);
            joined.extend_from_slice(&chunk);
            joined
        };
        let mut index = 0;
        while index < bytes.len() {
            if self.scan == Scan::Object {
                // Only quotes, escapes and brackets matter inside an entry; the bytes are kept whole.
                let start = index;
                while index < bytes.len() {
                    let byte = bytes[index];
                    index += 1;
                    if byte & 0xC0 != 0x80 {
                        self.entry_units += if byte >= 0xF0 { 2 } else { 1 };
                    }
                    if self.escaped {
                        self.escaped = false;
                    } else if self.quoted {
                        match byte {
                            b'\\' => self.escaped = true,
                            b'"' => self.quoted = false,
                            _ => {}
                        }
                    } else {
                        match byte {
                            b'"' => self.quoted = true,
                            b'{' | b'[' => self.depth += 1,
                            b'}' | b']' => {
                                self.depth -= 1;
                                if self.depth == 0 {
                                    break;
                                }
                            }
                            _ => {}
                        }
                    }
                }
                self.entry.extend_from_slice(&bytes[start..index]);
                if self.entry_units > MAX_ENTRY {
                    return Err(XtreamError::Malformed);
                }
                if self.depth == 0 {
                    self.scan = Scan::Separator;
                    let entry = std::mem::take(&mut self.entry);
                    self.entry_units = 0;
                    self.accept(&entry)?;
                }
                continue;
            }
            let byte = bytes[index];
            if matches!(byte, b' ' | b'\n' | b'\r' | b'\t') {
                index += 1;
                continue;
            }
            if byte >= 0x80 {
                // Between entries a non-ASCII character may only be a space (`\s`, the byte order mark…).
                let length = match byte {
                    0xC0..=0xDF => 2,
                    0xE0..=0xEF => 3,
                    0xF0..=0xF7 => 4,
                    _ => return Err(XtreamError::Malformed),
                };
                if index + length > bytes.len() {
                    self.partial = bytes[index..].to_vec();
                    return Ok(());
                }
                let character = std::str::from_utf8(&bytes[index..index + length]).map_err(|_| XtreamError::Malformed)?;
                if !character.chars().all(js::is_space) {
                    return Err(XtreamError::Malformed);
                }
                index += length;
                continue;
            }
            index += 1;
            self.scan = match (self.scan, byte) {
                (Scan::Start, b'[') => Scan::Value,
                (Scan::Value, b']') if self.allow_end => Scan::End,
                (Scan::Value, b'{') => {
                    self.depth = 1;
                    self.quoted = false;
                    self.escaped = false;
                    self.entry.push(b'{');
                    self.entry_units = 1;
                    Scan::Object
                }
                (Scan::Separator, b',') => {
                    self.allow_end = false;
                    Scan::Value
                }
                (Scan::Separator, b']') => Scan::End,
                _ => return Err(XtreamError::Malformed),
            };
        }
        Ok(())
    }

    fn accept(&mut self, entry: &[u8]) -> Result<(), XtreamError> {
        let Ok(Value::Object(item)) = serde_json::from_slice::<Value>(entry) else { return Err(XtreamError::Malformed) };
        self.entries += 1;
        if self.entries > MAX_ENTRIES {
            return Err(XtreamError::TooManyEntries);
        }
        if self.invalid {
            return Ok(());
        }
        let extension = optional_text(&item, "container_extension");
        let valid_extension = extension.as_deref().is_none_or(|text| text.is_empty() || (text.len() <= 10 && text.bytes().all(|b| b.is_ascii_alphanumeric())));
        let (Some(provider_id), Some(Value::String(name)), true) = (id_text(item.get(self.section.id_key())), item.get("name"), valid_extension) else {
            // The list is still read to its end: a cut list says so rather than this entry.
            self.invalid = true;
            self.staged = None;
            return Ok(());
        };
        if !self.seen.insert(provider_id.clone()) {
            return Ok(());
        }
        let record = provider_payload(&item);
        if js::length(&record) > MAX_RECORD {
            return Err(XtreamError::RecordTooLarge);
        }
        let Some(staged) = self.staged.as_mut() else { return Ok(()) };
        let index = staged.entities.count;
        let playlist = self.playlist_id.as_str();
        let category = optional_text(&item, "category_id").and_then(|id| self.category_ids.get(&id));
        let category_id = category.map(|(id, _)| id.as_str());
        let (payload_kind, id) = match self.section {
            Section::Live => ("channel", js::xtream_id("channel", &format!("{playlist}:live:{provider_id}"))),
            Section::Movies => ("movie", js::xtream_id("movie", &format!("{playlist}:{provider_id}"))),
            Section::Series => ("series", js::xtream_id("series", &format!("{playlist}:{provider_id}"))),
        };
        let payloads = &mut staged.payloads;
        payloads.text(playlist);
        payloads.text(payload_kind);
        payloads.text(&id);
        payloads.text(&record);
        payloads.end_row();

        let rows = &mut staged.entities;
        rows.text(&id);
        rows.text(playlist);
        rows.optional(category_id);
        rows.text(name);
        let extension = present(extension);
        match self.section {
            Section::Live => {
                let display = presentation::channel_display_name(name);
                let (country, language) = presentation::channel_country_and_language(name, category.map_or("", |(_, name)| name.as_str()));
                rows.text(&display);
                rows.text(&presentation::natural_sort_key(&display));
                rows.text(&format!("xtream://live/{provider_id}.{}", extension.as_deref().unwrap_or("ts")));
                rows.optional(present(optional_text(&item, "epg_channel_id")).as_deref());
                rows.text(name);
                rows.optional(present(optional_text(&item, "stream_icon")).as_deref());
                rows.optional(language);
                rows.optional(country);
                rows.number(provider_order(item.get("num"), index));
            }
            Section::Movies => {
                let display = presentation::media_display_name(name);
                let marker = format!("xtream://movie/{provider_id}.{}", extension.as_deref().unwrap_or("mp4"));
                let poster = present(optional_text(&item, "stream_icon"));
                let plot = present(optional_text(&item, "plot"));
                let year = release_year(optional_text(&item, "releaseDate"));
                let genre = optional_text(&item, "genre").map(|genre| js::trim(&genre).to_string()).filter(|genre| !genre.is_empty());
                let rating = rating(item.get("rating"));
                let backdrop = artwork(item.get("backdrop_path"));
                let added = timestamp(optional_text(&item, "added"), self.local_offset_minutes);
                // `listDigest`: the list's fields in the order a refresh compares them.
                let digest = Value::Array(vec![
                    text_value(category_id),
                    text_value(Some(name)),
                    text_value(Some(&marker)),
                    text_value(poster.as_deref()),
                    text_value(plot.as_deref()),
                    number_value(year),
                    text_value(Some(&provider_id)),
                    text_value(genre.as_deref()),
                    number_value(rating),
                    text_value(backdrop.as_deref()),
                    text_value(added.as_deref()),
                ]);
                rows.text(&display);
                rows.text(&presentation::natural_sort_key(&display));
                rows.text(&marker);
                rows.optional(poster.as_deref());
                rows.optional(plot.as_deref());
                rows.optional_number(year);
                rows.text(&provider_id);
                rows.optional(genre.as_deref());
                rows.optional_number(rating);
                rows.optional(backdrop.as_deref());
                rows.optional(added.as_deref());
                rows.text(&js::stable_id("l", &js::stringify(&digest)));
            }
            Section::Series => {
                let display = presentation::media_display_name(name);
                rows.text(&display);
                rows.text(&presentation::natural_sort_key(&display));
                rows.optional(present(optional_text(&item, "cover")).as_deref());
                rows.optional(present(optional_text(&item, "plot")).as_deref());
                rows.text(&provider_id);
                rows.optional(optional_text(&item, "genre").map(|genre| js::trim(&genre).to_string()).filter(|genre| !genre.is_empty()).as_deref());
                rows.optional_number(rating(item.get("rating")));
                rows.optional(artwork(item.get("backdrop_path")).as_deref());
                rows.optional_number(release_year(optional_text(&item, "releaseDate")));
                rows.optional(timestamp(optional_text(&item, "last_modified"), self.local_offset_minutes).as_deref());
            }
        }
        rows.end_row();
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cells(rows: &Rows, width: usize) -> Vec<Vec<String>> {
        let mut out = Vec::new();
        rows.each(width, |row| {
            out.push(row.iter().map(|cell| format!("{cell:?}")).collect());
            Ok::<(), ()>(())
        })
        .unwrap();
        out
    }

    fn read(section: &str, categories: &str, list: &str, cut: usize) -> Result<(u32, Staged), XtreamError> {
        let reader = XtreamSectionReader::new(section.into(), "playlist2_test".into(), categories.into(), Some("FR".into()), 0)?;
        for piece in list.as_bytes().chunks(cut) {
            reader.push(piece.to_vec())?;
        }
        let count = reader.finish()?;
        Ok((count, reader.take()?))
    }

    #[test]
    fn reads_a_list_cut_anywhere_and_keeps_the_first_of_each_id() {
        let list = "\u{FEFF} [ {\"stream_id\":1,\"name\":\"FR: TF1 HD\",\"category_id\":\"5\",\"num\":\"3\",\"epg_channel_id\":\"\",\"container_extension\":\"m3u8\"},\n {\"stream_id\":\"1\",\"name\":\"double\"}, {\"stream_id\":2,\"name\":\"é \\\"x\\\" }{\",\"category_id\":9,\"plot\":\"é \\\"y\\\" }{\",\"tv_archive\":1} ]";
        for cut in [1, 2, 3, 7, 4096] {
            let (count, staged) = read("live", r#"[{"category_id":"5","category_name":"FR| SPORTS"},{"category_id":5,"category_name":"again"}]"#, list, cut).unwrap();
            assert_eq!(count, 2, "cut {cut}");
            assert_eq!(staged.categories.count, 1);
            let channels = cells(&staged.entities, 13);
            assert_eq!(channels[0][6], "Text(\"xtream://live/1.m3u8\")");
            assert_eq!(channels[0][2], "Text(\"category_v2_playlist2_test:live:5\")");
            assert_eq!(channels[0][7], "Null", "empty EPG id");
            assert_eq!(channels[0][12], "Integer(3)", "provider number");
            assert_eq!(channels[1][2], "Null", "unknown category");
            assert_eq!(channels[1][12], "Integer(2)", "place in the list");
            let payloads = cells(&staged.payloads, 4);
            // Only the fields something reads back, in the record's order.
            assert_eq!(payloads[0][3], r#"Text("{\"num\":\"3\"}")"#);
            assert_eq!(payloads[1][3], r#"Text("{\"plot\":\"é \\\"y\\\" }{\",\"tv_archive\":1}")"#);
        }
    }

    #[cfg(feature = "database")]
    #[test]
    fn reads_the_same_list_off_the_javascript_thread() {
        let list = "[{\"stream_id\":1,\"name\":\"FR: A\",\"category_id\":\"5\"},{\"stream_id\":2,\"name\":\"AR: B\"},{\"stream_id\":1,\"name\":\"again\"}]";
        let categories = r#"[{"category_id":"5","category_name":"FR| SPORTS"}]"#;
        let (count, expected) = read("live", categories, list, 5).unwrap();
        let reader = XtreamSectionReader::new("live".into(), "playlist2_test".into(), categories.into(), Some("FR".into()), 0).unwrap();
        for piece in list.as_bytes().chunks(5) {
            futures_executor::block_on(reader.clone().push_async(piece.to_vec())).unwrap();
        }
        assert_eq!(reader.finish().unwrap(), count);
        let staged = reader.take().unwrap();
        assert_eq!(cells(&staged.entities, 13), cells(&expected.entities, 13));
        assert_eq!(cells(&staged.payloads, 4), cells(&expected.payloads, 4));
        // Bytes after the end are refused there too.
        assert!(futures_executor::block_on(reader.clone().push_async(b"[]".to_vec())).is_err());
    }

    #[test]
    fn refuses_cut_or_invalid_lists_like_the_app() {
        let categories = "[]";
        assert_eq!(read("vod", categories, "[{\"stream_id\":1,\"name\":\"a\"}", 3).err(), Some(XtreamError::Malformed));
        assert_eq!(read("vod", categories, "[{\"stream_id\":1,\"name\":\"a\"},]", 3).err(), Some(XtreamError::Malformed));
        assert_eq!(read("vod", categories, "{}", 3).err(), Some(XtreamError::Malformed));
        assert_eq!(read("vod", categories, "[1]", 3).err(), Some(XtreamError::Malformed));
        assert_eq!(read("vod", categories, "[{\"stream_id\":-1,\"name\":\"a\"}]", 3).err(), Some(XtreamError::InvalidEntry));
        assert_eq!(read("vod", categories, "[{\"stream_id\":1,\"name\":\"a\",\"container_extension\":\"m p4\"}]", 3).err(), Some(XtreamError::InvalidEntry));
        // An invalid entry in a list cut short: the cut is what is reported, as JSON.parse fails first in the app.
        assert_eq!(read("vod", categories, "[{\"stream_id\":\"x\",\"name\":\"a\"},{", 3).err(), Some(XtreamError::Malformed));
        assert_eq!(read("vod", "[{\"category_id\":\"a\",\"category_name\":\"x\"}]", "[]", 3).err(), Some(XtreamError::InvalidEntry));
        assert_eq!(read("vod", categories, "[]", 3).map(|(count, _)| count), Ok(0));
    }

    #[test]
    fn movie_rows_follow_the_app() {
        let list = r#"[{"stream_id":"7","name":"VOD | THE MATRIX (1999) [4K]","stream_icon":"","rating":"8.5","added":"1700000000","releaseDate":"1999-03-31","genre":" Action ","backdrop_path":[" ","https://img/b.jpg "],"category_id":"3"}]"#;
        let (_, staged) = read("vod", r#"[{"category_id":3,"category_name":"ACTION"}]"#, list, 5).unwrap();
        let movie = cells(&staged.entities, 16);
        assert_eq!(movie[0][0], "Text(\"movie_v2_playlist2_test:7\")");
        assert_eq!(movie[0][4], "Text(\"The Matrix (1999)\")");
        assert_eq!(movie[0][7], "Null");
        assert_eq!(movie[0][9], "Integer(1999)");
        assert_eq!(movie[0][11], "Text(\"Action\")");
        assert_eq!(movie[0][12], "Real(8.5)");
        assert_eq!(movie[0][13], "Text(\"https://img/b.jpg\")");
        assert_eq!(movie[0][14], "Text(\"2023-11-14T22:13:20.000Z\")");
        assert_eq!(cells(&staged.categories, 7)[0][3], "Text(\"Action\")");
    }
}
