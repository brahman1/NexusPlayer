//! Normalization and classification of catalog sources, ported from `src/aggregation/normalize.ts`
//! (`normalizeBatch`) and `src/aggregation/classify.ts` (`classifyBatch`). The output must be the very
//! JSON the TypeScript worker gives (`processBatchJson`), byte for byte: `scripts/verify-core-xtream.cjs`
//! compares both on every batch of a classification pass.
//!
//! JavaScript semantics kept on purpose: `\s` and `trim` (see `js.rs`), `\d` and `\b` in ASCII,
//! case-insensitive patterns that never match a non-ASCII letter to an ASCII one (no `u` flag), indices
//! counted in UTF-16 units where two strings of different lengths share them (the suffix scan), and the
//! order in which keys enter the `metadata` object.

use std::borrow::Cow;
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

use regex::Regex;
use serde_json::{Map, Value};
use unicode_normalization::UnicodeNormalization;

use crate::js;

/// Records or rules that are not the JSON the app sends.
#[derive(Debug, PartialEq, uniffi::Error)]
#[uniffi(flat_error)]
pub enum NormalizeError {
    Input(String),
}

impl std::error::Error for NormalizeError {}

impl std::fmt::Display for NormalizeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            NormalizeError::Input(message) => write!(f, "{message}"),
        }
    }
}

fn re(pattern: &str) -> Regex {
    Regex::new(&pattern.replace(r"\s", js::SPACE_CLASS)).expect("valid pattern")
}

macro_rules! pattern {
    ($name:ident, $source:expr) => {
        static $name: LazyLock<Regex> = LazyLock::new(|| re($source));
    };
}

pattern!(LANGUAGE_CODE, r"(?i)^[a-z]{2,3}(?:-[a-z]{2})?$");
pattern!(COUNTRY_CODE, r"(?i)^[a-z]{2}$");
pattern!(MOVIE_FOLDER, r"(?i)(?:^|[|:/\s])(?:MOVIES|FILMS|VOD)(?:$|[|:/\s])");
pattern!(VIDEO_FILE, r"(?i)\.(?:mp4|mkv|avi|mov|m4v|webm)(?:[?#]|$)");
pattern!(NAME_YEAR, r"(?-u:\b)(?:19|20)[0-9]{2}(?-u:\b)");
pattern!(MOVIE_PATH, r"(?i)/(?:movie|vod)/");
pattern!(FOLDER_LOCALE, r"^\s*[#*|\s]*(?:\[([A-Z]{2})\]|([A-Z]{2})\s*[|:]|([A-Z]{2})\s+-\s)");
pattern!(NOT_WORD, r"[^\p{L}\p{N}]+");
pattern!(NOT_WORD_PLUS, r"[^\p{L}\p{N}+]+");
pattern!(PLACEHOLDER, r"(?i)(?-u:\b)NO (?:EVENTS?|STREAMING)(?-u:\b)|(?-u:\b)OFF AIR(?-u:\b)");
// The prefix, without its lookahead `(?=\s|\p{Lu}|\d+[\s.]+\S)` after a dash: checked by `dash_follows`.
pattern!(PREFIX, r"^\s*[#*|\s]*(?:\[([^\]\s]{2,12})\]|([A-Z0-9][A-Z0-9&+/]{0,6}(?:-[A-Z0-9&+/]{1,6}){0,3})(?:\s*[|:]|(\s+[-–])))\s*");
pattern!(DASH_FOLLOWS, r"^(?:\s|\p{Lu}|[0-9]+[\s.]+[^\t\n\x0B\x0C\r \x{A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}])");
pattern!(ENDS_WITH_BAR, r"[|:]\s*$");
pattern!(TWO_UPPER, r"^[A-Z]{2}$");
pattern!(TWO_OR_THREE_UPPER, r"^[A-Z]{2,3}$");
pattern!(HDR, r"^HDR(?:10\+?)?$");
pattern!(RELEASE_FILE, r"(?i)\.(?:[0-9]{4}|S[0-9]+E[0-9]+|MULTI|FRENCH|2160p|1080p|720p)(?:\.|$)");
pattern!(EPISODE, r"(?i)(?-u:\b)(?:S([0-9]{1,3})\s*E([0-9]{1,5})(?:\s*(?:E|-E?)([0-9]{1,5}))?|([0-9]{1,3})x([0-9]{1,5})|(?:Season|Saison)\s+([0-9]{1,3})\s+(?:Episode|Épisode)\s+([0-9]{1,5}))(?-u:\b)");
pattern!(SERIES_TAIL, r"[.\s_-]+$");
pattern!(ORIGIN, r"\s*\(([A-Z]{2})\)\s*$");
pattern!(YEAR_START, r"(?i)(?:\s|[.(\[])((?:18|19|20|21)[0-9]{2})");
pattern!(YEAR_TAIL, r"(?i)^[.\s]*(?:MULTI|VF|VOSTFR|FRENCH|[0-9]{3,4}p|HD|FHD|UHD|4K|HEVC|$)");
pattern!(END_DECORATION, r"[\s\])#|]+$");
pattern!(SUFFIX_TAIL, r"[\s.(\[_/-]+$");
pattern!(TWO_LETTERS, r"\p{L}{2}");
pattern!(LETTER, r"^\p{L}$");
pattern!(LETTER_OR_NUMBER, r"^[\p{L}\p{N}]$");
pattern!(DANGLING, r"(?:\s+[-–—]+|\s*[|:]+)\s*$");
pattern!(SPACES, r"\s+");
pattern!(ADULT_FOLDER, r"(?i)(?:^|[\s|:/_-])(?:XXX|ADULTS?|ADULTES?|18\+)(?:$|[\s|:/_-])");
pattern!(TMDB_DIGITS, r"^[0-9]{1,10}$");

/// A case-insensitive JavaScript pattern without the `u` flag never matches the Kelvin sign to `k` nor the
/// long s to `s`, as Unicode folding does: those two become letters of the same length that fold to nothing.
fn ascii_fold(text: &str) -> Cow<'_, str> {
    if text.contains(['\u{212A}', '\u{17F}']) {
        Cow::Owned(text.chars().map(|c| match c { '\u{212A}' => '\u{2129}', '\u{17F}' => '\u{180}', c => c }).collect())
    } else {
        Cow::Borrowed(text)
    }
}

fn is_letter(c: char) -> bool {
    let mut buffer = [0; 4];
    LETTER.is_match(c.encode_utf8(&mut buffer))
}

fn is_letter_or_number(c: char) -> bool {
    let mut buffer = [0; 4];
    LETTER_OR_NUMBER.is_match(c.encode_utf8(&mut buffer))
}

/// `value.normalize('NFKD').replace(marks, '')…`: the identity key of a title.
fn comparable(value: &str) -> String {
    if value.is_ascii() {
        return words(&value.to_ascii_lowercase(), true);
    }
    let stripped: String = value
        .nfkd()
        .filter(|c| !matches!(c, '\u{300}'..='\u{36F}' | '\u{64B}'..='\u{65F}' | '\u{670}'))
        .map(|c| if matches!(c, 'أ' | 'إ' | 'آ') { 'ا' } else { c })
        .collect();
    words(&stripped.to_lowercase(), true)
}

/// `key` of `classifyBatch`: as `comparable`, Latin marks only, and `+` is a separator.
fn classify_key(value: &str) -> String {
    if value.is_ascii() {
        return words(&value.to_ascii_lowercase(), false);
    }
    let stripped: String = value.nfkd().filter(|c| !matches!(c, '\u{300}'..='\u{36F}')).collect();
    words(&stripped.to_lowercase(), false)
}

/// `.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ')` (`+` kept with `plus`): the runs of
/// letters and digits, one space between them.
pub(crate) fn words(text: &str, plus: bool) -> String {
    let mut out = String::with_capacity(text.len());
    let mut gap = false;
    for c in text.chars() {
        let word = if c.is_ascii() { c.is_ascii_alphanumeric() || (plus && c == '+') } else { is_letter_or_number(c) };
        if word {
            if gap && !out.is_empty() {
                out.push(' ');
            }
            gap = false;
            out.push(c);
        } else {
            gap = true;
        }
    }
    out
}

fn text_of(value: Option<&Value>) -> String {
    match value {
        Some(Value::String(text)) => js::trim(text).to_string(),
        _ => String::new(),
    }
}

/// `a ?? b ?? c`: the first present value that is not null.
fn first_present<'a>(values: &[Option<&'a Value>]) -> Option<&'a Value> {
    values.iter().copied().flatten().find(|value| !value.is_null())
}

pub(crate) fn truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) => false,
        Some(Value::Bool(flag)) => *flag,
        Some(Value::Number(number)) => number.as_f64().is_some_and(|n| n != 0.0 && !n.is_nan()),
        Some(Value::String(text)) => !text.is_empty(),
        Some(_) => true,
    }
}

/// `typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : null`.
fn bounded(value: Option<&Value>, min: f64, max: f64) -> Option<f64> {
    let number = value?.as_f64()?;
    (number.fract() == 0.0 && number >= min && number <= max).then_some(number)
}

pub(crate) fn number_value(value: f64) -> Value {
    serde_json::Number::from_f64(value).map_or(Value::Null, Value::Number)
}

/// `{ value, origin, confidence, verified: false }`; without `value` when it reads `undefined`.
struct Meta {
    value: Option<Value>,
    origin: &'static str,
    confidence: u32,
}

fn meta(value: Value, origin: &'static str, confidence: u32) -> Meta {
    Meta { value: Some(value), origin, confidence }
}

/// The `metadata` object: keys in the order they first enter it, as in a JavaScript object.
#[derive(Default)]
struct Metadata(Vec<(&'static str, Meta)>);

impl Metadata {
    fn insert(&mut self, key: &'static str, entry: Meta) {
        match self.0.iter_mut().find(|(existing, _)| *existing == key) {
            Some(slot) => slot.1 = entry,
            None => self.0.push((key, entry)),
        }
    }

    fn get(&self, key: &str) -> Option<&Meta> {
        self.0.iter().find(|(existing, _)| *existing == key).map(|(_, entry)| entry)
    }

    fn write(&self, out: &mut String) {
        out.push('{');
        for (index, (key, entry)) in self.0.iter().enumerate() {
            if index > 0 {
                out.push(',');
            }
            js::write_string(out, key);
            out.push_str(":{");
            if let Some(value) = &entry.value {
                out.push_str("\"value\":");
                js::write_json(out, value);
                out.push(',');
            }
            out.push_str("\"origin\":");
            js::write_string(out, entry.origin);
            out.push_str(",\"confidence\":");
            out.push_str(&entry.confidence.to_string());
            out.push_str(",\"verified\":false}");
        }
        out.push('}');
    }
}

/// `title.slice(0, units)` in UTF-16 units.
fn slice_units(text: &str, units: usize) -> &str {
    js::prefix_units(text, units)
}

/// `/^(?:SD|HD|FHD|UHD|[48]K|\d{3,4}P)$/i` (ASCII only, as without the `u` flag).
fn quality_shape(tag: &str) -> Option<String> {
    let upper = tag.to_ascii_uppercase();
    let digits_p = upper.len() >= 4 && upper.len() <= 5 && upper.ends_with('P') && upper[..upper.len() - 1].bytes().all(|b| b.is_ascii_digit());
    (matches!(upper.as_str(), "SD" | "HD" | "FHD" | "UHD" | "4K" | "8K") || digits_p).then_some(upper)
}

/// `qualityOf` of a name prefix tag: `3840` is 4K there.
fn quality_of(tag: &str) -> Option<&'static str> {
    Some(quality_name(&quality_shape(tag)?, true))
}

/// The quality of a removed suffix: the same tests, without `3840`.
fn suffix_quality(suffix: &str) -> Option<&'static str> {
    Some(quality_name(&quality_shape(suffix)?, false))
}

fn quality_name(upper: &str, with_3840: bool) -> &'static str {
    if upper.contains("2160") || (with_3840 && upper.contains("3840")) || upper.contains("UHD") || upper.contains("4K") {
        "4k"
    } else if upper.contains("1080") || upper.contains("FHD") {
        "fhd"
    } else if upper.contains("720") || upper == "HD" {
        "hd"
    } else if upper.contains("8K") {
        "8k"
    } else {
        "sd"
    }
}

fn range_of(tag: &str) -> Option<&'static str> {
    if tag == "DV" || tag == "DOVI" {
        Some("dv")
    } else if HDR.is_match(tag) {
        Some("hdr")
    } else {
        None
    }
}

/// A property of a plain object read with `object[key]`: own keys, else what `Object.prototype` holds.
enum Lookup<'a> {
    Own(&'a str),
    /// A method of `Object.prototype` (`constructor`, `toString`…): truthy, dropped by `JSON.stringify`.
    Method,
    /// `__proto__`: `Object.prototype` itself, written `{}`.
    Prototype,
}

fn lookup<'a>(map: &'a HashMap<String, String>, key: &str) -> Option<Lookup<'a>> {
    if let Some(value) = map.get(key) {
        return Some(Lookup::Own(value));
    }
    match key {
        "constructor" | "__defineGetter__" | "__defineSetter__" | "hasOwnProperty" | "__lookupGetter__" | "__lookupSetter__"
        | "isPrototypeOf" | "propertyIsEnumerable" | "toString" | "valueOf" | "toLocaleString" => Some(Lookup::Method),
        "__proto__" => Some(Lookup::Prototype),
        _ => None,
    }
}

struct Rule {
    id: String,
    index: usize,
    genre_or_vod: bool,
    live: bool,
}

/// `AggregationConfig` and what both functions derive from it once per batch.
pub(crate) struct Config {
    latest_release_year: f64,
    suffixes: Vec<String>,
    upper_suffixes: Vec<String>,
    languages: HashMap<String, String>,
    prefix_languages: HashMap<String, String>,
    folder_language_keys: Vec<String>,
    folder_languages: HashMap<String, String>,
    folder_platform_keys: Vec<String>,
    platforms: HashMap<String, String>,
    countries: HashSet<String>,
    labels: HashSet<String>,
    rules: Vec<Rule>,
    term_index: HashMap<String, Vec<usize>>,
    brand_index: HashMap<String, Vec<usize>>,
    longest: usize,
    platform_ids: HashSet<String>,
}

fn string_map(value: &Value) -> Vec<(String, String)> {
    value.as_object().map(|map| map.iter().map(|(key, value)| (key.clone(), value.as_str().unwrap_or_default().to_string())).collect()).unwrap_or_default()
}

fn strings(value: &Value) -> Vec<String> {
    value.as_array().map(|items| items.iter().map(|item| item.as_str().unwrap_or_default().to_string()).collect()).unwrap_or_default()
}

impl Config {
    pub(crate) fn parse(json: &str) -> Result<Config, NormalizeError> {
        let config: Value = serde_json::from_str(json).map_err(|error| NormalizeError::Input(format!("config: {error}")))?;
        let languages = string_map(&config["languages"]);
        let mut suffixes: Vec<String> = strings(&config["suffixes"]);
        suffixes.extend(languages.iter().map(|(key, _)| key.clone()));
        // `sort((a, b) => b.length - a.length)`: stable, by length in UTF-16 units.
        suffixes.sort_by_key(|suffix| std::cmp::Reverse(js::length(suffix)));
        let upper_suffixes = suffixes.iter().map(|suffix| suffix.to_uppercase()).collect();
        // `{ ...folderLanguages }`, then each language that is neither a subtitle nor `multi`: a key already
        // there keeps its place.
        let mut folder: Vec<(String, String)> = string_map(&config["folderLanguages"]);
        for (key, value) in &languages {
            if value.starts_with("sub:") || value == "multi" {
                continue;
            }
            match folder.iter_mut().find(|(existing, _)| existing == key) {
                Some(entry) => entry.1 = value.clone(),
                None => folder.push((key.clone(), value.clone())),
            }
        }
        let platforms_ordered = string_map(&config["platforms"]);
        let folder_platform_keys = platforms_ordered
            .iter()
            .map(|(key, _)| key.clone())
            .filter(|key| js::length(key) >= 4 && key != "STAN" && key != "CANAL")
            .collect();
        let categories = config["categories"].as_array().cloned().unwrap_or_default();
        let mut rules = Vec::new();
        let (mut term_index, mut brand_index) = (HashMap::<String, Vec<usize>>::new(), HashMap::<String, Vec<usize>>::new());
        let mut longest = 1;
        let mut platform_ids = HashSet::new();
        for (index, category) in categories.iter().enumerate() {
            let id = category["id"].as_str().unwrap_or_default().to_string();
            let axis = category["axis"].as_str().unwrap_or_default();
            if axis == "platform" {
                platform_ids.insert(id.clone());
            }
            for (list, target) in [(&category["terms"], &mut term_index), (&category["brands"], &mut brand_index)] {
                for term in strings(list).iter().map(|term| classify_key(term)) {
                    if term.is_empty() {
                        continue;
                    }
                    longest = longest.max(term.split(' ').count());
                    let ids = target.entry(term).or_default();
                    if !ids.contains(&index) {
                        ids.push(index);
                    }
                }
            }
            rules.push(Rule {
                genre_or_vod: axis == "genre" || truthy(category.get("vod")),
                live: axis == "theme" || id == "documentary",
                id,
                index,
            });
        }
        Ok(Config {
            latest_release_year: config["latestReleaseYear"].as_f64().unwrap_or(f64::INFINITY),
            upper_suffixes,
            suffixes,
            languages: languages.into_iter().collect(),
            prefix_languages: string_map(&config["prefixLanguages"]).into_iter().collect(),
            folder_language_keys: folder.iter().map(|(key, _)| key.clone()).collect(),
            folder_languages: folder.into_iter().collect(),
            folder_platform_keys,
            platforms: platforms_ordered.into_iter().collect(),
            countries: config["countries"].as_str().unwrap_or_default().split(' ').map(str::to_string).collect(),
            labels: strings(&config["labels"]).into_iter().collect(),
            rules,
            term_index,
            brand_index,
            longest,
            platform_ids,
        })
    }
}

const COUNTRY_NAMES: [(&str, &str); 19] = [
    ("FRANCE", "FR"), ("ALGERIA", "DZ"), ("ALGERIE", "DZ"), ("MOROCCO", "MA"), ("MAROC", "MA"), ("TUNISIA", "TN"), ("TUNISIE", "TN"),
    ("TURKEY", "TR"), ("TURQUIE", "TR"), ("USA", "US"), ("UK", "GB"), ("UNITED STATES", "US"), ("UNITED KINGDOM", "GB"), ("GERMANY", "DE"),
    ("ALLEMAGNE", "DE"), ("SPAIN", "ES"), ("ESPAGNE", "ES"), ("ITALY", "IT"), ("ITALIE", "IT"),
];

fn country_name(name: &str) -> Option<&'static str> {
    COUNTRY_NAMES.iter().find(|(key, _)| *key == name).map(|(_, code)| *code)
}

/// One normalized content, in the order `normalizeBatch` writes its keys.
struct Content {
    kind: String,
    title: String,
    key: String,
    original: String,
    year: Option<f64>,
    season: Option<f64>,
    episode: Option<f64>,
    episode_end: Option<f64>,
    series_title: Option<String>,
    language: Option<String>,
    country: Option<String>,
    quality: Option<String>,
    edition: String,
    genres: Vec<String>,
    adult: bool,
    tmdb_hint: Option<String>,
    metadata: Metadata,
    trace: Vec<String>,
}

fn optional_number(value: Option<f64>) -> Value {
    value.map_or(Value::Null, number_value)
}

fn write_text(out: &mut String, value: Option<&str>) {
    match value {
        Some(text) => js::write_string(out, text),
        None => out.push_str("null"),
    }
}

fn write_number(out: &mut String, value: Option<f64>) {
    match value {
        Some(number) if number.is_finite() => out.push_str(&js::number_text(number)),
        _ => out.push_str("null"),
    }
}

impl Content {
    /// `JSON.stringify` of the content object `normalizeBatch` builds, keys in its order.
    fn write(&self, out: &mut String) {
        out.push_str("{\"kind\":");
        js::write_string(out, &self.kind);
        out.push_str(",\"title\":");
        js::write_string(out, &self.title);
        out.push_str(",\"key\":");
        js::write_string(out, &self.key);
        out.push_str(",\"original\":");
        js::write_string(out, &self.original);
        out.push_str(",\"year\":");
        write_number(out, self.year);
        out.push_str(",\"season\":");
        write_number(out, self.season);
        out.push_str(",\"episode\":");
        write_number(out, self.episode);
        out.push_str(",\"episodeEnd\":");
        write_number(out, self.episode_end);
        out.push_str(",\"seriesTitle\":");
        write_text(out, self.series_title.as_deref());
        out.push_str(",\"language\":");
        write_text(out, self.language.as_deref());
        out.push_str(",\"country\":");
        write_text(out, self.country.as_deref());
        out.push_str(",\"quality\":");
        write_text(out, self.quality.as_deref());
        out.push_str(",\"edition\":");
        js::write_string(out, &self.edition);
        out.push_str(",\"genres\":[");
        for (index, genre) in self.genres.iter().enumerate() {
            if index > 0 {
                out.push(',');
            }
            js::write_string(out, genre);
        }
        out.push_str("],\"adult\":");
        out.push_str(if self.adult { "true" } else { "false" });
        out.push_str(",\"tmdbHint\":");
        write_text(out, self.tmdb_hint.as_deref());
        out.push_str(",\"metadata\":");
        self.metadata.write(out);
        out.push_str(",\"trace\":[");
        for (index, rule) in self.trace.iter().enumerate() {
            if index > 0 {
                out.push(',');
            }
            out.push_str("{\"rule\":");
            js::write_string(out, rule);
            out.push('}');
        }
        out.push_str("]}");
    }
}

/// Folder language and platform, computed once per category within a batch (as `normalizeBatch` does).
#[derive(Default)]
struct Caches {
    folder_tags: HashMap<String, Option<(String, bool)>>,
    folder_languages: HashMap<String, Option<String>>,
    folder_platforms: HashMap<String, Option<String>>,
}

/// `map[key]`, computed by `make` the first time: the key is copied only then.
fn cached<T: Clone>(map: &mut HashMap<String, T>, key: &str, make: impl FnOnce() -> T) -> T {
    if let Some(value) = map.get(key) {
        return value.clone();
    }
    let value = make();
    map.insert(key.to_string(), value.clone());
    value
}

struct Locale<'c> {
    config: &'c Config,
    live: bool,
    language: Option<String>,
    country: Option<String>,
    language_from_folder: bool,
    country_from_folder: bool,
}

impl Locale<'_> {
    /// `locale(code, legacy, folder)`: a two-letter tag as audio language (VOD) or country (live).
    fn apply(&mut self, code: &str, legacy: bool, folder: bool, metadata: &mut Metadata) -> bool {
        let config = self.config;
        let prefix_language = config.prefix_languages.get(code);
        let tag_language: Option<String> = if code == "AR" {
            Some("ar".into())
        } else if self.live {
            if config.countries.contains(code) || code == "UK" { None } else { prefix_language.cloned() }
        } else {
            prefix_language.cloned()
        };
        let tag_country: Option<String> = if code == "AR" {
            None
        } else if code == "UK" {
            Some("GB".into())
        } else if config.countries.contains(code) && (self.live || legacy || prefix_language.is_none()) {
            Some(code.into())
        } else {
            None
        };
        if tag_language.is_none() && tag_country.is_none() {
            return false;
        }
        if let Some(language) = tag_language {
            if self.language.is_none() || (self.language_from_folder && !folder) {
                metadata.insert("language", meta(Value::String(language.clone()), if folder { "folder" } else { "name" }, if folder { 50 } else { 75 }));
                self.language = Some(language);
                self.language_from_folder = folder;
            }
        }
        if let Some(country) = tag_country {
            if self.country.is_none() || (self.country_from_folder && !folder) {
                metadata.insert("country", meta(Value::String(country.clone()), if folder { "folder" } else { "name" }, if folder { 50 } else { 65 }));
                self.country = Some(country);
                self.country_from_folder = folder;
            }
        }
        true
    }
}

fn change(title: &mut String, trace: &mut Vec<String>, rule: &str, value: String) {
    if *title != value {
        trace.push(rule.to_string());
        *title = value;
    }
}

/// `/^\s*([#*=~_•●◉★☆-])\1{2,}/u` and its mirror at the end: a group header such as `##### SPORTS #####`.
fn is_separator(title: &str) -> bool {
    const MARKS: [char; 11] = ['#', '*', '=', '~', '_', '•', '●', '◉', '★', '☆', '-'];
    let repeated = |mut chars: Box<dyn Iterator<Item = char> + '_>| match chars.next() {
        Some(first) if MARKS.contains(&first) => chars.next() == Some(first) && chars.next() == Some(first),
        _ => false,
    };
    repeated(Box::new(title.trim_start_matches(js::is_space).chars())) && repeated(Box::new(title.trim_end_matches(js::is_space).chars().rev()))
}

/// `title.replace(/^\d{1,3}\.(?:\s+(?=\S)|(?=\S+$))/, '')`: the rank of a ranked list.
fn without_rank(title: &str) -> String {
    let digits = title.bytes().take_while(u8::is_ascii_digit).count();
    if !(1..=3).contains(&digits) || title.as_bytes().get(digits) != Some(&b'.') {
        return title.to_string();
    }
    let rest = &title[digits + 1..];
    let spaces: usize = rest.chars().take_while(|c| js::is_space(*c)).map(char::len_utf8).sum();
    if spaces > 0 {
        return if rest[spaces..].is_empty() { title.to_string() } else { rest[spaces..].to_string() };
    }
    if !rest.is_empty() && !rest.chars().any(js::is_space) {
        return rest.to_string();
    }
    title.to_string()
}

/// `title.replace(/\.(?=\D)|(?<=\D)\./g, ' ')`: dots of a release file name, not those between digits.
fn release_separators(title: &str) -> String {
    let chars: Vec<char> = title.chars().collect();
    chars
        .iter()
        .enumerate()
        .map(|(index, &c)| {
            if c != '.' {
                return c;
            }
            let next_not_digit = chars.get(index + 1).is_some_and(|next| !next.is_ascii_digit());
            let previous_not_digit = index > 0 && !chars[index - 1].is_ascii_digit();
            if next_not_digit || previous_not_digit { ' ' } else { '.' }
        })
        .collect()
}

fn is_web(word: &str) -> bool {
    matches!(
        word.to_ascii_lowercase().as_str(),
        "com" | "net" | "org" | "info" | "tv" | "fr" | "be" | "de" | "uk" | "ua" | "ru" | "pl" | "es" | "it" | "io" | "co" | "cn" | "app" | "mp4" | "mkv" | "avi"
    )
}

/// `title.replace(/(?<=\p{L}{2})\.(?=(\p{L}[\p{L}\p{N}]+))/gu, …)`: a dot between words becomes a space,
/// unless the word after it is a site or file ending.
fn dotted_words(title: &str) -> String {
    let chars: Vec<char> = title.chars().collect();
    let mut out = String::with_capacity(title.len());
    for (index, &c) in chars.iter().enumerate() {
        if c == '.' && index >= 2 && is_letter(chars[index - 1]) && is_letter(chars[index - 2]) {
            if let Some(&first) = chars.get(index + 1) {
                let run = chars[index + 2..].iter().take_while(|c| is_letter_or_number(**c)).count();
                if is_letter(first) && run >= 1 {
                    let next: String = chars[index + 1..index + 2 + run].iter().collect();
                    out.push(if is_web(&next) { '.' } else { ' ' });
                    continue;
                }
            }
        }
        out.push(c);
    }
    out
}

/// The year match of `normalizeBatch`: a delimiter, a year, then `)` / `]` or a technical tail.
fn release_year(title: &str) -> Option<(usize, usize, f64)> {
    let folded = ascii_fold(title);
    let mut from = 0;
    while from <= folded.len() {
        let found = YEAR_START.captures_at(&folded, from)?;
        let whole = found.get(0)?;
        let year = found.get(1)?;
        let after = &folded[whole.end()..];
        let end = if after.starts_with([')', ']']) {
            Some(whole.end() + 1)
        } else if YEAR_TAIL.is_match(after) {
            Some(whole.end())
        } else {
            None
        };
        if let Some(end) = end {
            return Some((whole.start(), end, year.as_str().parse().ok()?));
        }
        // Next start: one character further.
        from = whole.start() + folded[whole.start()..].chars().next().map_or(1, char::len_utf8);
    }
    None
}

fn normalize(raw: &Map<String, Value>, config: &Config, caches: &mut Caches) -> Content {
    let empty = Map::new();
    let payload = raw.get("payload").and_then(Value::as_object).unwrap_or(&empty);
    let field = |name: &str| raw.get(name).and_then(Value::as_str).unwrap_or_default();
    let name = field("name");
    let category = field("category");
    let url = raw.get("url").and_then(Value::as_str);
    let legacy_kind = field("legacyKind");
    let channel = legacy_kind == "channel";
    let mut trace: Vec<String> = Vec::new();
    let mut metadata = Metadata::default();
    let mut title: String = slice_units(name, 2048).nfkc().collect();
    let mut kind: String = if channel { "live".into() } else { legacy_kind.into() };

    let supplied_language = text_of(first_present(&[payload.get("tvg-language"), payload.get("language"), raw.get("language")]));
    let mut language: Option<String> = config
        .languages
        .get(&supplied_language.to_uppercase())
        .cloned()
        .or_else(|| LANGUAGE_CODE.is_match(&ascii_fold(&supplied_language)).then(|| supplied_language.to_lowercase()));
    if language.as_deref().is_some_and(|language| language.starts_with("sub:") || language == "multi") {
        language = None;
    }
    let supplied_country = text_of(first_present(&[payload.get("tvg-country"), payload.get("country"), raw.get("country")]));
    let country: Option<String> = country_name(&supplied_country.to_uppercase())
        .map(str::to_string)
        .or_else(|| COUNTRY_CODE.is_match(&ascii_fold(&supplied_country)).then(|| supplied_country.to_uppercase()));
    let mut year = bounded(raw.get("year"), 1800.0, 2199.0);
    let mut season = bounded(raw.get("season"), 0.0, 999.0);
    let mut episode = bounded(raw.get("episode"), 1.0, 99999.0);
    let mut episode_end: Option<f64> = None;
    let mut series_title: Option<String> = None;
    let mut quality: Option<String> = None;
    // `payload.stream_type || payload['tvg-type'] || payload.type`
    let type_value = [payload.get("stream_type"), payload.get("tvg-type"), payload.get("type")]
        .into_iter()
        .find(|value| truthy(*value))
        .flatten()
        .or_else(|| payload.get("type"));
    let source_type = text_of(type_value).to_lowercase();
    if channel && ["movie", "vod", "film"].contains(&source_type.as_str()) {
        kind = "movie".into();
    }
    if channel && source_type == "series" {
        kind = "series".into();
    }
    if channel && source_type == "episode" {
        kind = "episode".into();
    }
    if channel && source_type.is_empty() && MOVIE_FOLDER.is_match(&ascii_fold(category)) {
        kind = if VIDEO_FILE.is_match(&ascii_fold(url.unwrap_or_default())) || NAME_YEAR.is_match(name) { "movie".into() } else { "unresolved".into() };
    }
    if channel {
        let path = url.map(|url| url.split(['?', '#']).next().unwrap_or_default()).unwrap_or_default();
        if MOVIE_PATH.is_match(&ascii_fold(path)) {
            kind = "movie".into();
        }
    }
    if channel && source_type == "live" {
        kind = "live".into();
    }
    if kind != "live" {
        let provided = !source_type.is_empty();
        metadata.insert("kind", meta(Value::String(kind.clone()), if provided { "provider" } else { "folder" }, if provided { 90 } else { 70 }));
    }
    let live = kind == "live";
    let mut locale = Locale { config, live, language, country, language_from_folder: false, country_from_folder: false };

    let folder_tag = cached(&mut caches.folder_tags, category, || {
        FOLDER_LOCALE.captures(category).map(|found| (found.get(1).or(found.get(2)).or(found.get(3)).map_or("", |m| m.as_str()).to_string(), found.get(3).is_none()))
    });
    if let Some((tag, legacy)) = folder_tag {
        locale.apply(&tag, legacy, true, &mut metadata);
    }
    if locale.language.is_none() {
        let folder_language = cached(&mut caches.folder_languages, category, || {
            let folder = format!(" {} ", NOT_WORD.replace_all(&category.to_uppercase(), " "));
            config.folder_language_keys.iter().find(|key| folder.contains(&format!(" {key} "))).cloned()
        });
        if let Some(key) = folder_language {
            let value = config.folder_languages[&key].clone();
            metadata.insert("language", meta(Value::String(value.clone()), "folder", 50));
            locale.language = Some(value);
            locale.language_from_folder = true;
        }
    }
    let folder_platform = cached(&mut caches.folder_platforms, category, || {
        let folder = format!(" {} ", NOT_WORD_PLUS.replace_all(&category.to_uppercase(), " "));
        config.folder_platform_keys.iter().find(|key| folder.contains(&format!(" {key} "))).map(|key| config.platforms[key].clone())
    });
    if let Some(platform) = folder_platform {
        metadata.insert("platform", meta(Value::String(platform), "folder", 50));
    }
    let mut tags: Vec<String> = Vec::new();
    if is_separator(&title) {
        metadata.insert("separator", meta(Value::Bool(true), "name", 70));
    }
    if PLACEHOLDER.is_match(&ascii_fold(&title)) {
        metadata.insert("placeholder", meta(Value::Bool(true), "name", 80));
    }
    if let Some(found) = PREFIX.captures(&title) {
        let whole = found.get(0).map_or(0..0, |m| m.range());
        let dash_ok = found.get(3).is_none_or(|dash| DASH_FOLLOWS.is_match(&title[dash.end()..]));
        if dash_ok && !js::trim(&title[whole.end..]).is_empty() {
            let bracket = found.get(1);
            let dashed = bracket.is_none() && !ENDS_WITH_BAR.is_match(&title[whole.clone()]);
            let source = bracket.or(found.get(2)).map_or("", |m| m.as_str()).to_string();
            let parts: Vec<&str> = source.split('-').collect();
            let known = (!dashed || !live)
                && parts.iter().all(|part| {
                    quality_of(part).is_some()
                        || range_of(part).is_some()
                        || lookup(&config.platforms, part).is_some()
                        || config.labels.contains(*part)
                        || TWO_UPPER.is_match(part)
                        || lookup(&config.prefix_languages, part).is_some()
                        || (dashed && TWO_OR_THREE_UPPER.is_match(part))
                });
            if known {
                let mut localized = false;
                for part in &parts {
                    if let Some(found) = quality_of(part) {
                        if quality.is_none() {
                            quality = Some(found.into());
                        }
                    } else if let Some(range) = range_of(part) {
                        metadata.insert("dynamicRange", meta(Value::String(range.into()), "name", 75));
                    } else if let Some(platform) = lookup(&config.platforms, part) {
                        let entry = match platform {
                            Lookup::Own(value) => meta(Value::String(value.to_string()), "name", 75),
                            Lookup::Prototype => meta(Value::Object(Map::new()), "name", 75),
                            Lookup::Method => Meta { value: None, origin: "name", confidence: 75 },
                        };
                        metadata.insert("platform", entry);
                    } else if !config.labels.contains(*part) && locale.apply(part, !dashed, false, &mut metadata) {
                        localized = true;
                    } else {
                        tags.push(part.to_string());
                    }
                }
                let rest = title[whole.end..].to_string();
                change(&mut title, &mut trace, if localized { "locale-prefix" } else { "provider-prefix" }, rest);
                if tags.iter().any(|tag| tag == "TOP") {
                    let ranked = without_rank(&title);
                    change(&mut title, &mut trace, "ranking", ranked);
                }
            }
        }
    }
    if !tags.is_empty() {
        metadata.insert("labels", meta(Value::Array(tags.iter().cloned().map(Value::String).collect()), "name", 70));
    }
    let decoration = |c: char| js::is_space(c) || matches!(c, '#' | '*' | '|' | '◉' | '●' | '○' | '★' | '☆' | '✪' | '•');
    let decorated = collapse_underscores(title.trim_matches(decoration));
    change(&mut title, &mut trace, "decorations", decorated);
    let release_file = RELEASE_FILE.is_match(&ascii_fold(&title));
    if release_file {
        let separated = release_separators(&title);
        change(&mut title, &mut trace, "release-separators", separated);
    }
    if let Some(found) = EPISODE.captures(&ascii_fold(&title)) {
        let digits = |index: usize| found.get(index).map(|m| m.as_str().parse::<f64>().unwrap_or(f64::NAN));
        if season.is_none() {
            season = digits(1).or(digits(4)).or(digits(6));
        }
        if episode.is_none() {
            episode = digits(2).or(digits(5)).or(digits(7)).filter(|value| value.fract() == 0.0 && (1.0..=99999.0).contains(value));
        }
        episode_end = match (digits(3), episode) {
            (Some(end), Some(first)) if end >= first => Some(end),
            _ => None,
        };
        let start = found.get(0).map_or(0, |m| m.start());
        let head = SERIES_TAIL.replace(js::trim(&title[..start]), "").into_owned();
        series_title = (!head.is_empty()).then_some(head);
        if channel && !["live", "movie", "vod", "film"].contains(&source_type.as_str()) {
            kind = "episode".into();
            metadata.insert("kind", meta(Value::String("episode".into()), "name", 85));
        }
        let mut coordinates = Map::new();
        coordinates.insert("season".into(), optional_number(season));
        coordinates.insert("episode".into(), optional_number(episode));
        coordinates.insert("episodeEnd".into(), optional_number(episode_end));
        metadata.insert("episode", meta(Value::Object(coordinates), "name", 85));
        if kind == "episode" {
            if let Some(series) = series_title.clone() {
                change(&mut title, &mut trace, "episode-marker", series);
            }
        }
    }
    // `ORIGIN` ends with `)` and spaces: a cheap test first, the pattern scans the whole title.
    if kind != "live" && title.trim_end_matches(js::is_space).ends_with(')') {
        if let Some(found) = ORIGIN.captures(&title) {
            let start = found.get(0).map_or(0, |m| m.start());
            let code = found.get(1).map_or("", |m| m.as_str()).to_string();
            if start > 0 && (config.countries.contains(&code) || code == "UK") {
                let code = if code == "UK" { "GB".to_string() } else { code };
                if locale.country.is_none() || locale.country_from_folder {
                    metadata.insert("country", meta(Value::String(code.clone()), "name", 60));
                    locale.country = Some(code);
                    locale.country_from_folder = false;
                }
                let head = title[..start].to_string();
                change(&mut title, &mut trace, "origin-country", head);
            }
        }
    }
    if kind != "live" {
        if let Some((start, end, hint)) = release_year(&title) {
            if start > 0 && hint <= config.latest_release_year {
                if year.is_none() {
                    year = Some(hint);
                    metadata.insert("year", meta(number_value(hint), "name", 80));
                }
                if year == Some(hint) {
                    let joined = format!("{} {}", &title[..start], &title[end..]);
                    change(&mut title, &mut trace, "release-year", joined);
                } else {
                    trace.push("conflicting-year-kept".into());
                }
            }
        }
    }
    let mut scanning = true;
    while scanning {
        scanning = false;
        let upper = title.to_uppercase();
        let end = END_DECORATION.replace(&upper, "").into_owned();
        let title_units = js::length(&title);
        for (index, suffix) in config.suffixes.iter().enumerate() {
            let suffix_units = js::length(suffix);
            if title_units <= suffix_units {
                continue;
            }
            if !end.ends_with(config.upper_suffixes[index].as_str()) {
                continue;
            }
            let end_units = js::length(&end);
            let start = end_units - suffix_units;
            let before = end[..end.len() - config.upper_suffixes[index].len()].chars().next_back();
            let delimited = start > 0 && before.is_some_and(|c| c.len_utf16() == 1 && (js::is_space(c) || matches!(c, '.' | '(' | '[' | '_' | '/' | '-')));
            if !delimited {
                continue;
            }
            if let Some(tag) = config.languages.get(&suffix.to_uppercase()) {
                if !tag.starts_with("sub:") && tag != "multi" && locale.language.is_none() {
                    locale.language = Some(tag.clone());
                }
                let key = if tag.starts_with("sub:") { "subtitleHint" } else if tag == "multi" { "multilingualHint" } else { "language" };
                metadata.insert(key, meta(Value::String(tag.clone()), "name", 65));
            }
            if quality.is_none() {
                if let Some(found) = suffix_quality(suffix) {
                    quality = Some(found.into());
                }
            }
            let head = js::trim(&SUFFIX_TAIL.replace(slice_units(&title, start), "")).to_string();
            change(&mut title, &mut trace, &format!("suffix:{suffix}"), head);
            scanning = true;
            break;
        }
    }
    if !live && !release_file && title.contains('.') {
        let trimmed = js::trim(&title);
        if !trimmed.chars().any(js::is_space) {
            let parts: Vec<&str> = trimmed.split('.').filter(|part| !part.is_empty()).collect();
            if parts.len() >= 3 && parts.iter().filter(|part| TWO_LETTERS.is_match(part)).count() >= 2 && !parts.iter().any(|part| is_web(part)) {
                let joined = parts.join(" ");
                change(&mut title, &mut trace, "dotted-words", joined);
            }
        } else {
            let spaced = dotted_words(&title);
            change(&mut title, &mut trace, "dotted-words", spaced);
        }
    }
    let undangled = DANGLING.replace(&title, "").into_owned();
    change(&mut title, &mut trace, "dangling-separator", undangled);
    let spaced = js::trim(&SPACES.replace_all(&title, " ")).to_string();
    change(&mut title, &mut trace, "whitespace", spaced);
    if kind == "episode" && series_title.is_some() {
        series_title = Some(title.clone());
    }
    if title.is_empty() {
        title = if name.is_empty() { "Untitled".into() } else { name.into() };
    }
    let adult = match payload.get("is_adult") {
        Some(Value::Bool(true)) => true,
        Some(Value::Number(number)) => number.as_f64() == Some(1.0),
        Some(Value::String(text)) => text == "1",
        _ => false,
    };
    let edition = comparable(&if truthy(payload.get("edition")) { text_of(payload.get("edition")) } else { title.clone() });
    let raw_tmdb = first_present(&[payload.get("tmdb_id"), payload.get("tmdb-id"), payload.get("tmdb")]);
    let tmdb = match raw_tmdb {
        Some(Value::Number(number)) if number.as_f64().is_some_and(js::is_safe_integer) => js::number_text(number.as_f64().unwrap_or_default()),
        other => {
            let text = text_of(other);
            text.strip_suffix('-').map(str::to_string).unwrap_or(text)
        }
    };
    let tmdb_hint = (TMDB_DIGITS.is_match(&tmdb) && tmdb.parse::<f64>().is_ok_and(|n| n > 0.0)).then(|| js::number_text(tmdb.parse::<f64>().unwrap_or_default()));
    metadata.insert("title", meta(Value::String(title.clone()), "name", 80));
    if let Some(value) = raw.get("year").filter(|value| !value.is_null()) {
        metadata.insert("year", meta(value.clone(), "provider", 90));
    }
    if let Some(language) = &locale.language {
        if metadata.get("language").is_none() {
            metadata.insert("language", meta(Value::String(language.clone()), if truthy(raw.get("language")) { "provider" } else { "name" }, 65));
        }
    }
    if let Some(country) = &locale.country {
        if metadata.get("country").is_none() {
            metadata.insert("country", meta(Value::String(country.clone()), if supplied_country.is_empty() { "name" } else { "provider" }, 65));
        }
    }
    for field in ["original_title", "original_name", "plot", "director", "cast", "production_countries", "duration", "rating", "releaseDate"] {
        if let Some(value) = payload.get(field).filter(|value| !value.is_null()) {
            metadata.insert(field, meta(value.clone(), "provider", 85));
        }
    }
    Content {
        key: comparable(&title),
        kind,
        title,
        original: name.into(),
        year,
        season,
        episode,
        episode_end,
        series_title,
        language: locale.language,
        country: locale.country,
        quality,
        edition,
        genres: Vec::new(),
        adult,
        tmdb_hint,
        metadata,
        trace,
    }
}

/// `.replace(/_+/g, ' ')`.
fn collapse_underscores(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut previous = false;
    for c in text.chars() {
        if c == '_' {
            if !previous {
                out.push(' ');
            }
            previous = true;
        } else {
            out.push(c);
            previous = false;
        }
    }
    out
}

/// Categories a text names, by pool: `terms` and `brands` of `match` in `classifyBatch`.
#[derive(Clone)]
struct Found {
    terms: Vec<usize>,
    brands: Vec<usize>,
}

#[derive(Clone, Copy, PartialEq)]
enum Pool {
    Vod,
    Live,
}

fn in_pool(rule: &Rule, pool: Pool) -> bool {
    match pool {
        Pool::Vod => rule.genre_or_vod,
        Pool::Live => rule.live,
    }
}

fn find(config: &Config, text: &str, pool: Pool) -> Found {
    let key = classify_key(text);
    let words: Vec<&str> = key.split(' ').collect();
    let (mut terms, mut brands) = (HashSet::new(), HashSet::new());
    for i in 0..words.len() {
        for n in 1..=config.longest {
            if i + n > words.len() {
                break;
            }
            let phrase = words[i..i + n].join(" ");
            if let Some(ids) = config.term_index.get(&phrase) {
                terms.extend(ids.iter().copied());
            }
            if let Some(ids) = config.brand_index.get(&phrase) {
                brands.extend(ids.iter().copied());
            }
        }
    }
    let pick = |set: &HashSet<usize>| config.rules.iter().filter(|rule| in_pool(rule, pool) && set.contains(&rule.index)).map(|rule| rule.index).collect();
    Found { terms: pick(&terms), brands: if pool == Pool::Vod { Vec::new() } else { pick(&brands) } }
}

fn classify(raw: &Map<String, Value>, mut content: Content, config: &Config, caches: &mut [HashMap<String, Found>; 4]) -> Content {
    let live = content.kind == "live";
    let genre = raw.get("genre").and_then(Value::as_str).unwrap_or_default();
    let category = raw.get("category").and_then(Value::as_str).unwrap_or_default();
    let mut cached = |cache: usize, text: &str, pool: Pool| cached(&mut caches[cache], text, || find(config, text, pool));
    let explicit = cached(0, genre, Pool::Vod).terms;
    let folder = cached(if live { 2 } else { 1 }, category, if live { Pool::Live } else { Pool::Vod });
    let name = if live { cached(3, &content.title, Pool::Live) } else { Found { terms: Vec::new(), brands: Vec::new() } };
    let name_genres = if !name.terms.is_empty() { name.terms } else if !folder.terms.is_empty() { Vec::new() } else { name.brands };
    let placed = if !name_genres.is_empty() { name_genres.clone() } else if !folder.terms.is_empty() { folder.terms } else { folder.brands };
    let mut topical: Vec<String> = Vec::new();
    for index in explicit.iter().chain(placed.iter()) {
        let id = &config.rules[*index].id;
        if !topical.contains(id) {
            topical.push(id.clone());
        }
    }
    let platform = content.metadata.get("platform").and_then(|entry| entry.value.as_ref()).and_then(Value::as_str).map(str::to_string);
    let mut genres = if topical.is_empty() { vec!["other".to_string()] } else { topical.clone() };
    if let Some(platform) = platform {
        let id = format!("platform:{platform}");
        if !live && config.platform_ids.contains(&id) {
            genres.push(id);
        }
    }
    content.adult = content.adult || ADULT_FOLDER.is_match(&ascii_fold(category));
    content.genres = genres;
    let (origin, confidence) = if !explicit.is_empty() { ("provider", 90) } else if !name_genres.is_empty() { ("name", 70) } else { ("folder", 60) };
    content.metadata.insert("categories", meta(Value::Array(topical.into_iter().map(Value::String).collect()), origin, confidence));
    content
}

/// `processBatchJson(records, config).contents`, as JSON: the records normalized then classified.
pub fn normalize_batch_json(records_json: &str, config_json: &str) -> Result<String, NormalizeError> {
    let config = Config::parse(config_json)?;
    let records: Vec<Value> = serde_json::from_str(records_json).map_err(|error| NormalizeError::Input(format!("records: {error}")))?;
    let mut caches = Caches::default();
    let mut found: [HashMap<String, Found>; 4] = Default::default();
    let empty = Map::new();
    let mut out = String::with_capacity(records_json.len() * 2);
    out.push('[');
    for (index, record) in records.iter().enumerate() {
        if index > 0 {
            out.push(',');
        }
        let raw = record.as_object().unwrap_or(&empty);
        let content = normalize(raw, &config, &mut caches);
        classify(raw, content, &config, &mut found).write(&mut out);
    }
    out.push(']');
    Ok(out)
}

#[cfg(feature = "database")]
impl Content {
    /// The content as the JavaScript object `normalizeBatch` builds: same keys, in the same order.
    fn into_object(self) -> Map<String, Value> {
        let text = |value: Option<String>| value.map_or(Value::Null, Value::String);
        let number = |value: Option<f64>| value.map_or(Value::Null, number_value);
        let mut metadata = Map::new();
        for (key, entry) in self.metadata.0 {
            let mut field = Map::new();
            if let Some(value) = entry.value {
                field.insert("value".into(), value);
            }
            field.insert("origin".into(), Value::String(entry.origin.into()));
            field.insert("confidence".into(), Value::from(entry.confidence));
            field.insert("verified".into(), Value::Bool(false));
            metadata.insert(key.into(), Value::Object(field));
        }
        let trace = self
            .trace
            .into_iter()
            .map(|rule| {
                let mut step = Map::new();
                step.insert("rule".into(), Value::String(rule));
                Value::Object(step)
            })
            .collect();
        let mut out = Map::new();
        out.insert("kind".into(), Value::String(self.kind));
        out.insert("title".into(), Value::String(self.title));
        out.insert("key".into(), Value::String(self.key));
        out.insert("original".into(), Value::String(self.original));
        out.insert("year".into(), number(self.year));
        out.insert("season".into(), number(self.season));
        out.insert("episode".into(), number(self.episode));
        out.insert("episodeEnd".into(), number(self.episode_end));
        out.insert("seriesTitle".into(), text(self.series_title));
        out.insert("language".into(), text(self.language));
        out.insert("country".into(), text(self.country));
        out.insert("quality".into(), text(self.quality));
        out.insert("edition".into(), Value::String(self.edition));
        out.insert("genres".into(), Value::Array(self.genres.into_iter().map(Value::String).collect()));
        out.insert("adult".into(), Value::Bool(self.adult));
        out.insert("tmdbHint".into(), text(self.tmdb_hint));
        out.insert("metadata".into(), Value::Object(metadata));
        out.insert("trace".into(), Value::Array(trace));
        out
    }
}

/// `processBatch(records, config).contents` as objects, for the classification pass of the core.
#[cfg(feature = "database")]
pub(crate) fn normalize_objects(records: &[Map<String, Value>], config: &Config) -> Vec<Map<String, Value>> {
    let mut caches = Caches::default();
    let mut found: [HashMap<String, Found>; 4] = Default::default();
    records.iter().map(|raw| classify(raw, normalize(raw, config, &mut caches), config, &mut found).into_object()).collect()
}

/// `processBatchJson` for the app: the contents of a batch as JSON (`ProcessedBatch['contents']`).
#[uniffi::export]
pub fn normalize_batch(records_json: String, config_json: String) -> Result<String, NormalizeError> {
    normalize_batch_json(&records_json, &config_json)
}

/// `normalize_batch` on a thread of its own: the app's JavaScript thread keeps drawing meanwhile.
#[cfg(feature = "database")]
#[uniffi::export]
pub async fn normalize_batch_off_thread(records_json: String, config_json: String) -> Result<String, NormalizeError> {
    let (sender, receiver) = futures_channel::oneshot::channel();
    std::thread::Builder::new()
        .name("nexus-normalize".into())
        .spawn(move || {
            let _ = sender.send(normalize_batch_json(&records_json, &config_json));
        })
        .map_err(|error| NormalizeError::Input(format!("thread: {error}")))?;
    receiver.await.map_err(|_| NormalizeError::Input("normalization stopped".into()))?
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The JavaScript chain `words` stands for: `.replace(separators, ' ').trim().replace(/\s+/g, ' ')`.
    fn reference(separators: &Regex, text: &str) -> String {
        let spaced = separators.replace_all(text, " ");
        SPACES.replace_all(js::trim(&spaced), " ").into_owned()
    }

    #[test]
    fn words_match_the_javascript_chain() {
        for text in ["  hello--world__2024 ", "été à paris (fr)", "ça+plus  +", "مرحبا  بالعالم", "a\u{A0}b\u{3000}c", "½ ﬁlm ²", "", "---", "x"] {
            assert_eq!(words(text, true), reference(&NOT_WORD_PLUS, text), "{text:?}");
            assert_eq!(words(text, false), reference(&NOT_WORD, text), "{text:?}");
        }
        assert_eq!(comparable("Le Film: Été+"), "le film ete+");
        assert_eq!(classify_key("Science-Fiction+"), "science fiction");
    }

    #[test]
    fn normalizes_and_classifies_a_batch() {
        let config = r#"{"latestReleaseYear":2026,"suffixes":["1080P"],"languages":{"VF":"fr","MULTI":"multi"},
            "prefixLanguages":{"FR":"fr"},"folderLanguages":{},"platforms":{"NETFLIX":"netflix"},"countries":"FR US",
            "labels":["TOP"],"categories":[{"id":"action","axis":"genre","terms":["action"]}]}"#;
        let records = r#"[{"name":"FR - Le Film (2019) MULTI 1080p","category":"Films","legacyKind":"movie","genre":"Action","payload":{"plot":"a \"b\"\n"}}]"#;
        let json = normalize_batch_json(records, config).unwrap();
        let contents: Vec<Value> = serde_json::from_str(&json).unwrap();
        let content = &contents[0];
        assert_eq!(content["kind"], "movie");
        assert_eq!(content["title"], "Le Film");
        assert_eq!(content["year"], 2019);
        assert_eq!(content["quality"], "fhd");
        assert_eq!(content["language"], "fr");
        assert_eq!(content["genres"], serde_json::json!(["action"]));
        assert_eq!(content["metadata"]["multilingualHint"]["value"], "multi");
        assert_eq!(content["metadata"]["plot"]["value"], "a \"b\"\n");
        assert_eq!(content["metadata"]["categories"]["origin"], "provider");
        // The written JSON is `JSON.stringify` of the same object.
        assert_eq!(js::stringify(&Value::Array(contents.clone())), json);
        assert!(matches!(normalize_batch_json("{", config), Err(NormalizeError::Input(_))));
    }
}
