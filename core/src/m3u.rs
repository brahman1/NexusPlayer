//! An M3U playlist read as it downloads and turned into the rows the app stores, as `decodePlaylistBytes`
//! (`src/aggregation/encoding.ts`), `parseM3u` (`src/services/m3uParser.ts`) and
//! `M3uImportRepository.insertChannels` did in TypeScript. JavaScript hands over the bytes as they arrive;
//! the rows wait here until `Database::store_m3u` or `Database::replace_m3u` writes them in the app's
//! transaction.

#![cfg_attr(not(feature = "database"), allow(dead_code))]

use std::collections::{HashMap, HashSet};
use std::fmt;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::sync::{Arc, LazyLock, Mutex};

use regex::Regex;
use serde_json::{Map, Value};

use crate::js;
use crate::presentation::{self, CategoryKind};
use crate::xtream::Rows;

/// Largest playlist, as `MAX_PLAYLIST_BYTES`.
const MAX_BYTES: usize = 25 * 1024 * 1024;
/// Longest provider record, in UTF-16 code units (`serializeProviderPayload`).
const MAX_RECORD: usize = 128_000;
const DEFAULT_GROUP: &str = "Sans catégorie";
const NO_NAME: &str = "Chaîne sans nom";

#[derive(Debug, PartialEq, uniffi::Error)]
#[uniffi(flat_error)]
pub enum M3uError {
    /// Not text in the playlist's encoding, or an encoding the app does not read.
    Unreadable,
    /// More than 25 MB.
    TooLarge,
    /// A channel's record longer than the app keeps.
    RecordTooLarge,
    Usage(String),
}

impl fmt::Display for M3uError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            M3uError::Unreadable => f.write_str("Unreadable playlist"),
            M3uError::TooLarge => f.write_str("Playlist exceeds 25 MB"),
            M3uError::RecordTooLarge => f.write_str("Provider metadata record exceeds limit"),
            M3uError::Usage(message) => f.write_str(message),
        }
    }
}

impl std::error::Error for M3uError {}

/// What a playlist held, for the app's report and the source row.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct M3uSummary {
    pub channels: u32,
    pub duplicates: u32,
    pub ignored: u32,
    pub epg_urls: Vec<String>,
    /// `stableId('source', content)`: a local file's identity.
    pub fingerprint: String,
}

#[derive(Clone, Copy, PartialEq)]
enum Encoding {
    Utf8,
    Utf16 { big: bool },
    Windows1252,
    Latin1,
}

/// Code points of bytes 0x80 to 0x9F in Windows-1252, as `playlistDecoder` has them.
const WINDOWS_1252: [u32; 32] = [
    0x20ac, 0x81, 0x201a, 0x192, 0x201e, 0x2026, 0x2020, 0x2021, 0x2c6, 0x2030, 0x160, 0x2039, 0x152, 0x8d, 0x17d, 0x8f, 0x90, 0x2018,
    0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x2dc, 0x2122, 0x161, 0x203a, 0x153, 0x9d, 0x17e, 0x178,
];

fn encoding_of(charset: Option<&str>) -> Result<Encoding, M3uError> {
    let label = charset.map(|label| js::trim(label).to_lowercase()).filter(|label| !label.is_empty()).unwrap_or_else(|| "utf-8".into());
    Ok(match label.as_str() {
        "utf-8" | "utf8" => Encoding::Utf8,
        "utf-16" | "utf-16le" => Encoding::Utf16 { big: false },
        "utf-16be" => Encoding::Utf16 { big: true },
        "windows-1252" => Encoding::Windows1252,
        "iso-8859-1" => Encoding::Latin1,
        _ => return Err(M3uError::Unreadable),
    })
}

/// A channel's details from its `#EXTINF` line (`metadataFromExtinf`).
struct Pending {
    from_extinf: bool,
    raw_line: String,
    attributes: Map<String, Value>,
    name: String,
    group: String,
    tvg_id: Option<String>,
    tvg_name: Option<String>,
    logo: Option<String>,
    language: Option<String>,
    country: Option<String>,
}

struct State {
    playlist_id: String,
    region: Option<String>,
    // Decoding.
    charset: Encoding,
    charset_error: Option<M3uError>,
    encoding: Option<Encoding>,
    bytes: usize,
    carry: Vec<u8>,
    high: Option<u16>,
    first: bool,
    fingerprint: u32,
    // Lines.
    started: bool,
    line: String,
    // Parsing (`parseM3u`).
    pending: Option<Pending>,
    stream_urls: HashSet<String>,
    entries: HashSet<String>,
    duplicates: u32,
    ignored: u32,
    epg_urls: Vec<String>,
    // Rows.
    category_ids: HashMap<String, String>,
    staged: Option<StagedM3u>,
    finished: bool,
}

/// What `store_m3u` and `replace_m3u` write.
pub(crate) struct StagedM3u {
    pub(crate) playlist_id: String,
    /// id, playlist, name, display name, sort key, `live`, position.
    pub(crate) categories: Rows,
    /// The 15 columns of `insertChannels`, favorite and last watched to fill from the stored channel.
    pub(crate) channels: Rows,
    pub(crate) payloads: Rows,
    /// Per channel: its address, and a digest of what `createPlaylistSyncReport` compares.
    pub(crate) compared: Rows,
}

pub(crate) const CHANNEL_WIDTH: usize = 15;

/// `createPlaylistSyncReport` compares name, group, tvg-id, tvg-name, logo, language and country.
pub(crate) fn comparable(fields: [Option<&str>; 7]) -> String {
    let mut hasher = DefaultHasher::new();
    fields.hash(&mut hasher);
    format!("{:016x}", hasher.finish())
}

/// Reads an M3U playlist from its bytes.
#[derive(uniffi::Object)]
pub struct M3uReader {
    state: Mutex<State>,
}

#[uniffi::export]
impl M3uReader {
    /// `charset` from the response's `Content-Type` (a byte order mark wins); `region` the device's
    /// (`viewerRegion`), which sorts its country's categories first.
    #[uniffi::constructor]
    pub fn new(playlist_id: String, charset: Option<String>, region: Option<String>) -> Result<Arc<Self>, M3uError> {
        // A label the app does not read fails like a bad byte would, unless a byte order mark decides.
        let (charset, charset_error) = match encoding_of(charset.as_deref()) {
            Ok(encoding) => (encoding, None),
            Err(error) => (Encoding::Utf8, Some(error)),
        };
        let state = State {
            playlist_id: playlist_id.clone(),
            region,
            charset,
            charset_error,
            encoding: None,
            bytes: 0,
            carry: Vec::new(),
            high: None,
            first: true,
            fingerprint: 2_166_136_261,
            started: false,
            line: String::new(),
            pending: None,
            stream_urls: HashSet::new(),
            entries: HashSet::new(),
            duplicates: 0,
            ignored: 0,
            epg_urls: Vec::new(),
            category_ids: HashMap::new(),
            staged: Some(StagedM3u { playlist_id, categories: Rows::default(), channels: Rows::default(), payloads: Rows::default(), compared: Rows::default() }),
            finished: false,
        };
        Ok(Arc::new(M3uReader { state: Mutex::new(state) }))
    }

    /// The next bytes of the playlist, cut anywhere.
    pub fn push(&self, chunk: Vec<u8>) -> Result<(), M3uError> {
        let mut state = self.lock()?;
        if state.finished {
            return Err(M3uError::Usage("M3U playlist already finished".into()));
        }
        state.bytes += chunk.len();
        if state.bytes > MAX_BYTES {
            return Err(M3uError::TooLarge);
        }
        state.carry.extend_from_slice(&chunk);
        state.decode(false)
    }

    /// The playlist is complete: what it held.
    pub fn finish(&self) -> Result<M3uSummary, M3uError> {
        let mut state = self.lock()?;
        if state.finished {
            return Err(M3uError::Usage("M3U playlist already finished".into()));
        }
        state.decode(true)?;
        let last = std::mem::take(&mut state.line);
        state.read_line(&last)?;
        if state.pending.take().is_some() {
            state.ignored += 1;
        }
        state.finished = true;
        Ok(M3uSummary {
            channels: state.staged.as_ref().map_or(0, |staged| staged.channels.count) as u32,
            duplicates: state.duplicates,
            ignored: state.ignored,
            epg_urls: state.epg_urls.clone(),
            fingerprint: js::stable_id_of_hash("source", state.fingerprint),
        })
    }
}

impl M3uReader {
    fn lock(&self) -> Result<std::sync::MutexGuard<'_, State>, M3uError> {
        self.state.lock().map_err(|_| M3uError::Usage("M3U reader failed earlier".into()))
    }

    /// The rows of a finished playlist, once.
    pub(crate) fn take(&self) -> Result<StagedM3u, M3uError> {
        let mut state = self.lock()?;
        if !state.finished {
            return Err(M3uError::Usage("M3U playlist not finished".into()));
        }
        state.staged.take().ok_or_else(|| M3uError::Usage("M3U rows already stored".into()))
    }
}

static ATTRIBUTE: LazyLock<Regex> = LazyLock::new(|| {
    let spaces = js::SPACE_CLASS;
    let inner = &spaces[1..spaces.len() - 1];
    Regex::new(&format!(r#"([0-9A-Za-z_-]+){spaces}*={spaces}*(?:"([^"]*)"|'([^']*)'|([^{inner},]+))"#)).expect("attribute pattern")
});
static URL_FORBIDDEN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"[\x00-\x20<>"{}|\\^`]"#).expect("forbidden pattern"));
static URL: LazyLock<Regex> = LazyLock::new(|| {
    let spaces = js::SPACE_CLASS;
    let inner = &spaces[1..spaces.len() - 1];
    Regex::new(&format!(
        r"(?i)^https?://(?:[^{inner}@/?#]+@)?(?:\[[a-f0-9:]+\]|[\p{{L}}\p{{N}}._%-]+)(?::([0-9]{{1,5}}))?(?:[/?#][^\n\r\x{{2028}}\x{{2029}}]*)?$"
    ))
    .expect("url pattern")
});
static ORIGIN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^https?://[^/?#]+").expect("origin pattern"));

/// `readAttributes`: names in lower case, the last value of a name kept at its first place.
fn read_attributes(line: &str) -> Map<String, Value> {
    let mut attributes = Map::new();
    for captures in ATTRIBUTE.captures_iter(line) {
        let value = captures.get(2).or(captures.get(3)).or(captures.get(4)).map_or("", |m| m.as_str());
        attributes.insert(captures[1].to_ascii_lowercase(), Value::String(value.to_string()));
    }
    attributes
}

fn attribute<'a>(attributes: &'a Map<String, Value>, name: &str) -> Option<&'a str> {
    attributes.get(name).and_then(Value::as_str)
}

/// `attributes.get(name)?.trim() || null`.
fn trimmed(attributes: &Map<String, Value>, name: &str) -> Option<String> {
    attribute(attributes, name).map(js::trim).filter(|value| !value.is_empty()).map(str::to_string)
}

/// `titleAfterComma`: the text after the first comma outside quotes.
fn title_after_comma(line: &str) -> &str {
    let mut quote: Option<char> = None;
    for (index, c) in line.char_indices() {
        if c == '"' || c == '\'' {
            quote = if quote == Some(c) { None } else { quote.or(Some(c)) };
        } else if c == ',' && quote.is_none() {
            return js::trim(&line[index + 1..]);
        }
    }
    ""
}

fn is_supported_stream_url(value: &str) -> bool {
    if URL_FORBIDDEN.is_match(value) {
        return false;
    }
    URL.captures(value).is_some_and(|captures| captures.get(1).is_none_or(|port| port.as_str().parse::<u32>().is_ok_and(|port| port <= 65535)))
}

/// `decodeURIComponent`, or `None` where it throws.
fn decode_uri_component(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    let hex = |at: usize| -> Option<u8> {
        let pair = bytes.get(at + 1..at + 3)?;
        u8::from_str_radix(std::str::from_utf8(pair).ok()?, 16).ok().filter(|_| pair.iter().all(u8::is_ascii_hexdigit))
    };
    while index < bytes.len() {
        if bytes[index] != b'%' {
            out.push(bytes[index]);
            index += 1;
            continue;
        }
        let lead = hex(index)?;
        index += 3;
        let length = match lead {
            0x00..=0x7F => 1,
            0xC0..=0xDF => 2,
            0xE0..=0xEF => 3,
            0xF0..=0xF7 => 4,
            _ => return None,
        };
        let mut sequence = vec![lead];
        for _ in 1..length {
            if bytes.get(index) != Some(&b'%') {
                return None;
            }
            let next = hex(index)?;
            if next & 0xC0 != 0x80 {
                return None;
            }
            sequence.push(next);
            index += 3;
        }
        // Overlong forms, surrogates and code points past U+10FFFF are refused, as in JavaScript.
        std::str::from_utf8(&sequence).ok()?;
        out.extend_from_slice(&sequence);
    }
    String::from_utf8(out).ok()
}

/// The last part of the address' path, for a channel without `#EXTINF`.
fn fallback_name(line: &str) -> String {
    let tail = ORIGIN.replace(line, "");
    let tail: &str = &tail;
    let pathname = if tail.starts_with('/') { tail.split(['?', '#']).next().unwrap_or_default() } else { "" };
    let last = pathname.split('/').rfind(|part| !part.is_empty()).unwrap_or(NO_NAME);
    decode_uri_component(last).unwrap_or_else(|| NO_NAME.into())
}

fn text_value(value: Option<&str>) -> Value {
    value.map_or(Value::Null, |text| Value::String(text.to_string()))
}

impl State {
    fn decode(&mut self, end: bool) -> Result<(), M3uError> {
        if let Some(error) = self.charset_error.take() {
            // Only a byte order mark could still give an encoding.
            if self.carry.len() < 2 && !end {
                self.charset_error = Some(error);
                return Ok(());
            }
            if !matches!(self.carry.get(..2), Some([0xFF, 0xFE] | [0xFE, 0xFF])) {
                return Err(error);
            }
        }
        if self.encoding.is_none() {
            if self.carry.len() < 2 && !end {
                return Ok(());
            }
            self.encoding = Some(match self.carry.get(..2) {
                Some([0xFF, 0xFE]) => Encoding::Utf16 { big: false },
                Some([0xFE, 0xFF]) => Encoding::Utf16 { big: true },
                _ => self.charset,
            });
        }
        let carry = std::mem::take(&mut self.carry);
        let mut text = String::new();
        match self.encoding.unwrap_or(Encoding::Utf8) {
            Encoding::Utf8 => {
                let valid = match std::str::from_utf8(&carry) {
                    Ok(_) => carry.len(),
                    Err(error) if error.error_len().is_none() && !end => error.valid_up_to(),
                    Err(_) => return Err(M3uError::Unreadable),
                };
                text.push_str(std::str::from_utf8(&carry[..valid]).map_err(|_| M3uError::Unreadable)?);
                self.carry = carry[valid..].to_vec();
            }
            Encoding::Utf16 { big } => {
                let (pairs, _) = carry.as_chunks::<2>();
                for &pair in pairs {
                    let unit = if big { u16::from_be_bytes(pair) } else { u16::from_le_bytes(pair) };
                    match (self.high.take(), unit) {
                        (Some(high), 0xDC00..=0xDFFF) => {
                            let point = 0x10000 + ((u32::from(high) - 0xD800) << 10) + (u32::from(unit) - 0xDC00);
                            text.push(char::from_u32(point).ok_or(M3uError::Unreadable)?);
                        }
                        (Some(_), _) => return Err(M3uError::Unreadable),
                        (None, 0xD800..=0xDBFF) => self.high = Some(unit),
                        (None, 0xDC00..=0xDFFF) => return Err(M3uError::Unreadable),
                        (None, unit) => text.push(char::from_u32(u32::from(unit)).ok_or(M3uError::Unreadable)?),
                    }
                }
                self.carry = carry[pairs.len() * 2..].to_vec();
                if end && (!self.carry.is_empty() || self.high.is_some()) {
                    return Err(M3uError::Unreadable);
                }
            }
            encoding @ (Encoding::Windows1252 | Encoding::Latin1) => {
                for &byte in &carry {
                    let point = if encoding == Encoding::Windows1252 && (0x80..=0x9F).contains(&byte) { WINDOWS_1252[usize::from(byte - 0x80)] } else { u32::from(byte) };
                    text.push(char::from_u32(point).ok_or(M3uError::Unreadable)?);
                }
            }
        }
        self.read_text(&text)
    }

    /// Decoded text: the fingerprint, then whole lines.
    fn read_text(&mut self, text: &str) -> Result<(), M3uError> {
        let mut text = text;
        if self.first && !text.is_empty() {
            self.first = false;
            // The decoder drops a byte order mark.
            text = text.strip_prefix('\u{FEFF}').unwrap_or(text);
        }
        for unit in text.encode_utf16() {
            self.fingerprint ^= u32::from(unit);
            self.fingerprint = self.fingerprint.wrapping_mul(16_777_619);
        }
        if !self.started && !text.is_empty() {
            self.started = true;
            // `parseM3u` drops one more.
            text = text.strip_prefix('\u{FEFF}').unwrap_or(text);
        }
        let mut rest = text;
        while let Some(end) = rest.find('\n') {
            let mut line = std::mem::take(&mut self.line);
            line.push_str(&rest[..end]);
            self.read_line(&line)?;
            rest = &rest[end + 1..];
        }
        self.line.push_str(rest);
        Ok(())
    }

    /// One line, `\r` at its end dropped (`forEachLine`), as `parseM3u` reads it.
    fn read_line(&mut self, original: &str) -> Result<(), M3uError> {
        let original = original.strip_suffix('\r').unwrap_or(original);
        let line = js::trim(original);
        if line.is_empty() {
            return Ok(());
        }
        if line.starts_with("#EXTM3U") {
            let attributes = read_attributes(line);
            let raw = attribute(&attributes, "x-tvg-url").filter(|raw| !raw.is_empty()).or_else(|| attribute(&attributes, "url-tvg")).unwrap_or_default();
            if !raw.is_empty() {
                for candidate in raw.split(',').map(js::trim) {
                    if is_supported_stream_url(candidate) && !self.epg_urls.iter().any(|url| url == candidate) {
                        self.epg_urls.push(candidate.to_string());
                    }
                }
            }
            return Ok(());
        }
        if line.starts_with("#EXTINF:") {
            if self.pending.is_some() {
                self.ignored += 1;
            }
            let attributes = read_attributes(line);
            let tvg_name = trimmed(&attributes, "tvg-name");
            let title = title_after_comma(line);
            let name = if !title.is_empty() { title.to_string() } else { tvg_name.clone().unwrap_or_else(|| NO_NAME.into()) };
            self.pending = Some(Pending {
                from_extinf: true,
                raw_line: original.to_string(),
                name,
                group: trimmed(&attributes, "group-title").unwrap_or_else(|| DEFAULT_GROUP.into()),
                tvg_id: trimmed(&attributes, "tvg-id"),
                tvg_name,
                logo: trimmed(&attributes, "tvg-logo"),
                language: trimmed(&attributes, "tvg-language").or_else(|| trimmed(&attributes, "language")),
                country: trimmed(&attributes, "tvg-country").or_else(|| trimmed(&attributes, "country")),
                attributes,
            });
            return Ok(());
        }
        if line.starts_with('#') {
            return Ok(());
        }
        if !is_supported_stream_url(line) {
            self.ignored += 1;
            self.pending = None;
            return Ok(());
        }
        let pending = self.pending.take();
        let signature = js::stringify(&Value::Array(vec![
            Value::String(line.to_string()),
            Value::String(pending.as_ref().map_or("", |p| p.name.as_str()).to_string()),
            Value::String(pending.as_ref().and_then(|p| p.tvg_id.as_deref()).unwrap_or_default().to_string()),
            Value::String(pending.as_ref().map_or("", |p| p.group.as_str()).to_string()),
        ]));
        if self.entries.contains(&signature) {
            self.duplicates += 1;
            return Ok(());
        }
        let repeated = !self.stream_urls.insert(line.to_string());
        let pending = pending.unwrap_or_else(|| Pending {
            from_extinf: false,
            raw_line: String::new(),
            attributes: Map::new(),
            name: fallback_name(line),
            group: DEFAULT_GROUP.into(),
            tvg_id: None,
            tvg_name: None,
            logo: None,
            language: None,
            country: None,
        });
        self.add_channel(line, &pending, repeated.then_some(signature.as_str()))?;
        self.entries.insert(signature);
        Ok(())
    }

    /// `insertChannels` for one channel: its category when new, its row and its provider record.
    fn add_channel(&mut self, url: &str, channel: &Pending, entry_key: Option<&str>) -> Result<(), M3uError> {
        let had_extinf = channel.from_extinf;
        // The record the app keeps: the line's attributes, the line, and the channel as parsed.
        let mut original = Map::new();
        if had_extinf {
            original.insert("rawLine".into(), Value::String(channel.raw_line.clone()));
            original.insert("attributes".into(), Value::Object(channel.attributes.clone()));
        }
        original.insert("name".into(), Value::String(channel.name.clone()));
        original.insert("groupTitle".into(), Value::String(channel.group.clone()));
        original.insert("tvgId".into(), text_value(channel.tvg_id.as_deref()));
        original.insert("tvgName".into(), text_value(channel.tvg_name.as_deref()));
        original.insert("logoUrl".into(), text_value(channel.logo.as_deref()));
        original.insert("language".into(), text_value(channel.language.as_deref()));
        original.insert("country".into(), text_value(channel.country.as_deref()));
        original.insert("streamUrl".into(), Value::String(url.to_string()));
        if let Some(key) = entry_key {
            original.insert("entryKey".into(), Value::String(key.to_string()));
        }
        let mut record = channel.attributes.clone();
        if had_extinf {
            record.insert("rawLine".into(), Value::String(channel.raw_line.clone()));
        }
        record.insert("original".into(), Value::Object(original));
        let record = js::stringify(&Value::Object(record));
        if js::length(&record) > MAX_RECORD {
            return Err(M3uError::RecordTooLarge);
        }

        let Some(staged) = self.staged.as_mut() else { return Ok(()) };
        let playlist = self.playlist_id.as_str();
        let category_id = match self.category_ids.get(&channel.group) {
            Some(id) => id.clone(),
            None => {
                let id = js::stable_id("category", &format!("{playlist}:{}", channel.group));
                let rows = &mut staged.categories;
                rows.text(&id);
                rows.text(playlist);
                rows.text(&channel.group);
                rows.text(&presentation::category_display_name(&channel.group, CategoryKind::Live));
                rows.text(&presentation::category_sort_key(&channel.group, CategoryKind::Live, self.region.as_deref()));
                rows.text("live");
                rows.number(self.category_ids.len() as f64);
                rows.end_row();
                self.category_ids.insert(channel.group.clone(), id.clone());
                id
            }
        };
        let id = js::stable_id("channel", &format!("{playlist}:{}", entry_key.unwrap_or(url)));
        let display = presentation::channel_display_name(&channel.name);
        let (country, language) = presentation::channel_country_and_language_given(&channel.name, &channel.group, channel.language.as_deref(), channel.country.as_deref());
        let order = staged.channels.count + 1;
        let rows = &mut staged.channels;
        rows.text(&id);
        rows.text(playlist);
        rows.text(&category_id);
        rows.text(&channel.name);
        rows.text(&display);
        rows.text(&presentation::natural_sort_key(&display));
        rows.text(url);
        rows.optional(channel.tvg_id.as_deref());
        rows.optional(channel.tvg_name.as_deref());
        rows.optional(channel.logo.as_deref());
        rows.optional(language.as_deref());
        rows.optional(country.as_deref());
        rows.number(0.0);
        rows.null();
        rows.number(order as f64);
        rows.end_row();

        let payloads = &mut staged.payloads;
        payloads.text(playlist);
        payloads.text("channel");
        payloads.text(&id);
        payloads.text(&record);
        payloads.end_row();

        let compared = &mut staged.compared;
        compared.text(url);
        compared.text(&comparable([
            Some(&channel.name),
            Some(&channel.group),
            channel.tvg_id.as_deref(),
            channel.tvg_name.as_deref(),
            channel.logo.as_deref(),
            // As the row holds them: given by the playlist, else inferred (`asStored` in playlistSync.ts).
            language.as_deref(),
            country.as_deref(),
        ]));
        compared.end_row();
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(bytes: &[u8], charset: Option<&str>, cut: usize) -> Result<(M3uSummary, StagedM3u), M3uError> {
        let reader = M3uReader::new("p".into(), charset.map(str::to_string), Some("FR".into()))?;
        for piece in bytes.chunks(cut) {
            reader.push(piece.to_vec())?;
        }
        let summary = reader.finish()?;
        Ok((summary, reader.take()?))
    }

    fn cells(rows: &Rows, width: usize) -> Vec<Vec<String>> {
        let mut out = Vec::new();
        rows.each(width, |row| {
            out.push(row.iter().map(|cell| format!("{cell:?}")).collect());
            Ok::<(), ()>(())
        })
        .unwrap();
        out
    }

    const PLAYLIST: &str = "\u{FEFF}#EXTM3U x-tvg-url=\"http://epg.test/a.xml, ftp://no, http://epg.test/a.xml\"\r\n\
        #EXTINF:-1 tvg-id=\"tf1.fr\" tvg-name=\"TF1\" tvg-country=\"france\" group-title=\"FR | Généraliste\",TF1, \"HD\"\r\n\
        http://srv.test:8080/live/1.ts\r\n\
        #EXTINF:-1 tvg-id=\"tf1.fr\" group-title=\"FR | Généraliste\",TF1, \"HD\"\n\
        http://srv.test:8080/live/1.ts\n\
        #EXTINF:-1 group-title=\"Autre\",TF1 bis\n\
        http://srv.test:8080/live/1.ts\n\
        https://srv.test/films/Le%20Film%C3%A9.mp4?x=1\n\
        http://srv.test:70000/x\n\
        #EXTINF:-1,Orpheline\n";

    #[test]
    fn reads_a_playlist_cut_anywhere_like_the_app() {
        for cut in [1, 2, 3, 5, 64, 4096] {
            let (summary, staged) = read(PLAYLIST.as_bytes(), None, cut).unwrap();
            assert_eq!(summary.channels, 3, "cut {cut}");
            assert_eq!((summary.duplicates, summary.ignored), (1, 2));
            assert_eq!(summary.epg_urls, ["http://epg.test/a.xml"]);
            let channels = cells(&staged.channels, CHANNEL_WIDTH);
            assert_eq!(channels[0][3], "Text(\"TF1, \\\"HD\\\"\")", "a comma inside quotes stays in the title");
            assert_eq!(channels[0][11], "Text(\"FR\")", "tvg-country named in full");
            assert_eq!(channels[1][0], format!("Text({:?})", js::stable_id("channel", &format!("p:{}", r#"["http://srv.test:8080/live/1.ts","TF1 bis","","Autre"]"#))), "a repeated address is keyed by its entry");
            assert_eq!(channels[2][3], "Text(\"Le Filmé.mp4\")", "the name from the address");
            assert_eq!(channels[2][14], "Integer(3)");
            assert_eq!(cells(&staged.categories, 7).len(), 3);
            let payloads = cells(&staged.payloads, 4);
            assert!(payloads[0][3].starts_with(r#"Text("{\"tvg-id\":\"tf1.fr\",\"tvg-name\":\"TF1\",\"tvg-country\":\"france\",\"group-title\":\"FR | Généraliste\",\"rawLine\":"#));
            assert!(payloads[2][3].starts_with(r#"Text("{\"original\":{\"name\":\"Le Filmé.mp4\",\"groupTitle\":\"Sans catégorie\""#));
        }
    }

    #[test]
    fn decodes_as_the_app_does() {
        let utf16: Vec<u8> = [0xFF, 0xFE].into_iter().chain("#EXTINF:-1,Été\nhttp://a.test/1\n".encode_utf16().flat_map(u16::to_le_bytes)).collect();
        for cut in [1, 2, 3] {
            let (summary, staged) = read(&utf16, Some("nonsense"), cut).unwrap();
            assert_eq!(summary.channels, 1);
            assert_eq!(cells(&staged.channels, CHANNEL_WIDTH)[0][3], "Text(\"Été\")");
        }
        let (_, staged) = read(b"#EXTINF:-1,Caf\xe9 \x80\nhttp://a.test/1\n", Some(" Windows-1252 "), 4).unwrap();
        assert_eq!(cells(&staged.channels, CHANNEL_WIDTH)[0][3], "Text(\"Café €\")");
        assert_eq!(read(b"#EXTINF:-1,Caf\xe9\nhttp://a.test/1\n", None, 3).err(), Some(M3uError::Unreadable));
        assert_eq!(read(b"#EXTINF:-1,Cafe\nhttp://a.test/1\n", Some("koi8-r"), 3).err(), Some(M3uError::Unreadable));
        assert_eq!(read(b"#EXTINF:-1,Caf\xc3", None, 3).err(), Some(M3uError::Unreadable), "cut inside a character");
        // The fingerprint is `stableId('source', content)` without the byte order mark.
        let (summary, _) = read("\u{FEFF}#EXTM3U\nhttp://a.test/1".as_bytes(), None, 2).unwrap();
        assert_eq!(summary.fingerprint, js::stable_id("source", "#EXTM3U\nhttp://a.test/1"));
    }

    #[test]
    fn decodes_addresses_like_decode_uri_component() {
        assert_eq!(decode_uri_component("a%20b%C3%A9").as_deref(), Some("a bé"));
        assert_eq!(decode_uri_component("100%"), None);
        assert_eq!(decode_uri_component("%C0%AF"), None, "overlong");
        assert_eq!(decode_uri_component("%ED%A0%80"), None, "surrogate");
        assert_eq!(decode_uri_component("%+1"), None);
        assert_eq!(fallback_name("http://a.test"), NO_NAME);
        assert_eq!(fallback_name("http://a.test/dir/%E0%A4%A"), NO_NAME);
    }
}
