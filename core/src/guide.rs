//! Reads an XMLTV guide piece by piece, as `createXmltvStream` does in TypeScript (`src/services/xmltvParser.ts`):
//! the programmes of the wanted channels inside the window, with the same texts, dates and filters
//! (`npm run verify:guide` compares both on a provider-sized guide). They wait in the reader until
//! `Database::store_guide_programmes` writes them in the app's transaction, without crossing to JavaScript.

use std::collections::{HashMap, HashSet};
use std::fmt;
use std::io::Write as _;
use std::sync::{Arc, Mutex, OnceLock};

use regex::bytes::Regex as BytesRegex;
use regex::Regex;

#[derive(Debug, PartialEq, uniffi::Error)]
#[uniffi(flat_error)]
pub enum GuideError {
    /// Gzip bytes that do not unpack.
    Compressed,
    /// The reader was used in the wrong order (bytes after `finish`).
    Usage(String),
}

impl fmt::Display for GuideError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            GuideError::Compressed => write!(f, "invalid compressed guide"),
            GuideError::Usage(message) => write!(f, "{message}"),
        }
    }
}

/// A programme kept: channel, title, description, start and end as ISO dates.
pub(crate) struct Programme {
    pub(crate) channel: String,
    pub(crate) title: String,
    pub(crate) description: Option<String>,
    pub(crate) starts_at: String,
    pub(crate) ends_at: String,
}

struct Patterns {
    opening: BytesRegex,
    closing: BytesRegex,
    programme: BytesRegex,
    title: BytesRegex,
    description: BytesRegex,
    channel: Regex,
    start: Regex,
    stop: Regex,
    date: Regex,
    entity: Regex,
    tag: Regex,
}

/// The TypeScript patterns: on bytes where TypeScript reads one char per byte, ASCII `\b`, `\d`, `\w` and
/// case folding where its patterns have no `u` flag, and JavaScript's `\s`.
fn patterns() -> &'static Patterns {
    static PATTERNS: OnceLock<Patterns> = OnceLock::new();
    PATTERNS.get_or_init(|| {
        let space = crate::js::SPACE_CLASS;
        let attribute = |name: &str| Regex::new(&format!(r#"(?-u:\b)(?i-u:{name}){space}*={space}*["']([^"']+)["']"#)).expect("valid pattern");
        Patterns {
            // Whatever its case, as `<PROGRAMME` is read: a programme cut between two pieces stays whole.
            opening: BytesRegex::new("(?i-u)<programme").expect("valid pattern"),
            closing: BytesRegex::new("</programme>").expect("valid pattern"),
            // Found without captures (much faster on a large buffer); `inner` splits a match.
            programme: BytesRegex::new(r"(?s-u)(?i:<programme)\b[^>]*>.*?(?i:</programme>)").expect("valid pattern"),
            title: BytesRegex::new(r"(?s-u)(?i:<title)\b[^>]*>.*?(?i:</title>)").expect("valid pattern"),
            description: BytesRegex::new(r"(?s-u)(?i:<desc)\b[^>]*>.*?(?i:</desc>)").expect("valid pattern"),
            channel: attribute("channel"),
            start: attribute("start"),
            stop: attribute("stop"),
            date: Regex::new(&format!(r"^([0-9]{{4}})([0-9]{{2}})([0-9]{{2}})([0-9]{{2}})([0-9]{{2}})([0-9]{{2}})?{space}*([+-][0-9]{{4}}|Z)?")).expect("valid pattern"),
            entity: Regex::new(r"&(#(?i-u:x)(?i-u:[0-9a-f])+|#[0-9]+|(?-u:\w)+);").expect("valid pattern"),
            tag: Regex::new(r"<[^>]+>").expect("valid pattern"),
        }
    })
}

/// A match of `<name\b[^>]*>.*?</name>` as its attributes and its text: `[^>]*` cannot pass the first `>`
/// after the name, which ends the opening tag.
fn inner(whole: &[u8], name: usize, closing: usize) -> (&[u8], &[u8]) {
    let end = name + whole[name..].iter().position(|&byte| byte == b'>').unwrap_or(whole.len() - name - 1);
    (&whole[name..end], &whole[(end + 1).min(whole.len() - closing)..whole.len() - closing])
}

/// A reference past the last code point stays as written (`character`); a surrogate cannot be text.
fn character(code: Option<u64>, entity: &str) -> String {
    match code {
        Some(code) if code <= 0x10ffff => char::from_u32(code as u32).unwrap_or('\u{fffd}').to_string(),
        _ => format!("&{entity};"),
    }
}

/// `decodeXml`: entities, then tags left out, then trimmed.
pub(crate) fn decode_xml(value: &str) -> String {
    let patterns = patterns();
    let decoded = patterns.entity.replace_all(value, |captures: &regex::Captures<'_>| {
        let entity = &captures[1];
        if let Some(hex) = entity.strip_prefix("#x") {
            character(u64::from_str_radix(hex, 16).ok(), entity)
        } else if let Some(digits) = entity.strip_prefix('#') {
            // `parseInt` of `X1F`: not a number, kept as written.
            character(digits.parse::<u64>().ok().or_else(|| (!digits.is_empty() && digits.bytes().all(|b| b.is_ascii_digit())).then_some(u64::MAX)), entity)
        } else {
            match entity {
                "amp" => "&".into(),
                "apos" => "'".into(),
                "gt" => ">".into(),
                "lt" => "<".into(),
                "quot" => "\"".into(),
                _ => format!("&{entity};"),
            }
        }
    });
    let stripped = patterns.tag.replace_all(&decoded, "");
    crate::js::trim(&stripped).to_string()
}

fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = if year >= 0 { year } else { year - 399 } / 400;
    let of_era = year - era * 400;
    let of_year = (153 * (if month > 2 { month - 3 } else { month + 9 }) + 2) / 5 + day - 1;
    let of_cycle = of_era * 365 + of_era / 4 - of_era / 100 + of_year;
    era * 146_097 + of_cycle - 719_468
}

/// `parseXmltvDate`: `20261207203000 +0100` as an ISO date in UTC, as JavaScript's `Date` reads its parts
/// (a day past the month's end moves into the next, hour 24 is the next midnight).
pub(crate) fn parse_xmltv_date(value: &str) -> Option<String> {
    let captures = patterns().date.captures(crate::js::trim(value))?;
    let number = |index: usize| captures.get(index).map(|text| text.as_str().parse::<i64>().unwrap_or(0));
    let (year, month, day, hour, minute) = (number(1)?, number(2)?, number(3)?, number(4)?, number(5)?);
    let second = number(6).unwrap_or(0);
    let zone = captures.get(7).map_or("+0000", |zone| zone.as_str());
    let offset_minutes = if zone == "Z" {
        0
    } else {
        let (hours, minutes) = (zone[1..3].parse::<i64>().ok()?, zone[3..5].parse::<i64>().ok()?);
        if hours > 23 || minutes > 59 {
            return None;
        }
        let total = hours * 60 + minutes;
        if zone.starts_with('-') { -total } else { total }
    };
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) || minute > 59 || second > 59 || hour > 24 || (hour == 24 && (minute > 0 || second > 0)) {
        return None;
    }
    let milliseconds = ((days_from_civil(year, month, day) * 24 + hour) * 60 + minute - offset_minutes) * 60_000 + second * 1000;
    crate::js::iso_date(milliseconds as f64)
}

struct Reader {
    wanted: HashSet<String>,
    from: String,
    to: String,
    buffer: Vec<u8>,
    pending: Vec<Programme>,
    titles: Vec<String>,
    seen_titles: HashSet<String>,
    kept: u32,
    dates: HashMap<String, Option<String>>,
    /// Gzip is recognized by the first bytes, as `syncXtreamGuide` does: some transports already unpacked it.
    /// `None` until they came, then the decoder or `Some(None)` for plain XML.
    inflater: Option<Option<flate2::write::MultiGzDecoder<Vec<u8>>>>,
    finished: bool,
}

const DATES_KEPT: usize = 10_000;

impl Reader {
    fn date(&mut self, value: &str) -> Option<String> {
        if let Some(date) = self.dates.get(value) {
            return date.clone();
        }
        if self.dates.len() >= DATES_KEPT {
            self.dates.clear();
        }
        let date = parse_xmltv_date(value);
        self.dates.insert(value.to_string(), date.clone());
        date
    }

    /// `programmeFrom`: channel and times first, texts only for a programme kept.
    fn programme(&mut self, attributes: &[u8], body: &[u8]) -> Option<Programme> {
        let patterns = patterns();
        let fields = String::from_utf8_lossy(attributes);
        let channel = crate::js::trim(patterns.channel.captures(&fields)?.get(1)?.as_str()).to_string();
        if channel.is_empty() {
            return None;
        }
        let channel = decode_xml(&channel);
        if !self.wanted.contains(&channel) {
            return None;
        }
        let start = patterns.start.captures(&fields).and_then(|captures| captures.get(1)).map(|text| text.as_str().to_string());
        let stop = patterns.stop.captures(&fields).and_then(|captures| captures.get(1)).map(|text| text.as_str().to_string());
        let starts_at = start.and_then(|start| self.date(&start))?;
        let ends_at = stop.and_then(|stop| self.date(&stop))?;
        if ends_at <= starts_at || ends_at < self.from || starts_at > self.to {
            return None;
        }
        let title = inner(patterns.title.find(body)?.as_bytes(), "<title".len(), "</title>".len()).1;
        if title.is_empty() {
            return None;
        }
        let description = patterns.description.find(body).map(|found| inner(found.as_bytes(), "<desc".len(), "</desc>".len()).1).filter(|text| !text.is_empty());
        Some(Programme {
            channel,
            title: decode_xml(&String::from_utf8_lossy(title)),
            description: description.map(|text| decode_xml(&String::from_utf8_lossy(text))),
            starts_at,
            ends_at,
        })
    }

    fn keep(&mut self, programme: Programme) {
        if self.seen_titles.insert(programme.title.clone()) {
            self.titles.push(programme.title.clone());
        }
        self.kept += 1;
        self.pending.push(programme);
    }

    /// Every whole programme of the buffer; what may still become one stays.
    fn drain(&mut self) {
        let buffer = std::mem::take(&mut self.buffer);
        let mut consumed = 0;
        let mut found = Vec::new();
        for whole in patterns().programme.find_iter(&buffer) {
            consumed = whole.end();
            let (attributes, body) = inner(whole.as_bytes(), "<programme".len(), "</programme>".len());
            if let Some(programme) = self.programme(attributes, body) {
                found.push(programme);
            }
        }
        for programme in found {
            self.keep(programme);
        }
        let open = patterns().opening.find_at(&buffer, consumed).map(|at| at.start());
        let keep_from = open.unwrap_or_else(|| consumed.max(buffer.len().saturating_sub(16)));
        self.buffer = buffer[keep_from..].to_vec();
    }
}

/// Reads one XMLTV guide from its bytes, keeping the programmes of `channels` that end at `from` or later
/// and start at `to` or earlier (ISO dates).
#[derive(uniffi::Object)]
pub struct XmltvReader {
    reader: Mutex<Reader>,
}

#[uniffi::export]
impl XmltvReader {
    #[uniffi::constructor]
    pub fn new(channels: Vec<String>, from: String, to: String) -> Arc<Self> {
        Arc::new(XmltvReader {
            reader: Mutex::new(Reader {
                wanted: channels.into_iter().collect(),
                from,
                to,
                buffer: Vec::new(),
                pending: Vec::new(),
                titles: Vec::new(),
                seen_titles: HashSet::new(),
                kept: 0,
                dates: HashMap::new(),
                inflater: None,
                finished: false,
            }),
        })
    }

    /// The next bytes of the guide (unpacked), cut anywhere; returns how many programmes wait to be written.
    pub fn push(&self, chunk: Vec<u8>) -> Result<u32, GuideError> {
        let mut reader = self.lock()?;
        if reader.finished {
            return Err(GuideError::Usage("guide already finished".into()));
        }
        if reader.inflater.is_none() && !chunk.is_empty() {
            let gzip = chunk.len() > 1 && chunk[0] == 0x1f && chunk[1] == 0x8b;
            reader.inflater = Some(gzip.then(|| flate2::write::MultiGzDecoder::new(Vec::new())));
        }
        let reader = &mut *reader;
        // Only the new bytes can hold a first `</programme>` (the end of the tag may have come before them).
        let searched = reader.buffer.len().saturating_sub("</programme>".len() - 1);
        match reader.inflater.as_mut() {
            Some(Some(inflater)) => {
                inflater.write_all(&chunk).map_err(|_| GuideError::Compressed)?;
                reader.buffer.append(inflater.get_mut());
            }
            _ => reader.buffer.extend_from_slice(&chunk),
        }
        if patterns().closing.is_match(&reader.buffer[searched..]) {
            reader.drain();
        }
        Ok(reader.pending.len() as u32)
    }

    /// The guide is complete: reads what is left; returns how many programmes wait to be written.
    pub fn finish(&self) -> Result<u32, GuideError> {
        let mut reader = self.lock()?;
        if !reader.finished {
            // A guide cut inside its last member keeps what was unpacked, as pako's last push did.
            let reader = &mut *reader;
            if let Some(Some(inflater)) = reader.inflater.as_mut() {
                let _ = inflater.try_finish();
                reader.buffer.append(inflater.get_mut());
            }
            reader.drain();
            reader.buffer.clear();
            reader.finished = true;
        }
        Ok(reader.pending.len() as u32)
    }

    /// Programmes kept so far, written or not.
    pub fn programmes(&self) -> Result<u32, GuideError> {
        Ok(self.lock()?.kept)
    }

    /// The distinct titles of the programmes kept, in the order they came, as a JSON list.
    pub fn titles(&self) -> Result<String, GuideError> {
        Ok(serde_json::to_string(&self.lock()?.titles).unwrap_or_else(|_| "[]".into()))
    }

    /// How many distinct titles.
    pub fn title_count(&self) -> Result<u32, GuideError> {
        Ok(self.lock()?.titles.len() as u32)
    }
}

#[cfg(feature = "database")]
#[uniffi::export]
impl XmltvReader {
    /// `push` on a thread of the core (Android, iOS, Apple TV): the guide, unpacked and read, no longer holds the
    /// app's screens. The app awaits each piece before the next.
    pub async fn push_async(self: Arc<Self>, chunk: Vec<u8>) -> Result<u32, GuideError> {
        crate::off_thread::run("nexus-guide-read", move || self.push(chunk)).await.unwrap_or_else(|| Err(GuideError::Usage("guide reader thread stopped".into())))
    }
}

impl XmltvReader {
    fn lock(&self) -> Result<std::sync::MutexGuard<'_, Reader>, GuideError> {
        self.reader.lock().map_err(|_| GuideError::Usage("guide reader poisoned".into()))
    }

    /// The programmes waiting to be written, taken out of the reader.
    pub(crate) fn take(&self) -> Result<Vec<Programme>, GuideError> {
        Ok(std::mem::take(&mut self.lock()?.pending))
    }

    /// Every programme kept, as `[channel, title, description, startsAt, endsAt]`, for the comparison script.
    #[doc(hidden)]
    pub fn take_rows(&self) -> Vec<(String, String, Option<String>, String, String)> {
        self.take().unwrap_or_default().into_iter().map(|p| (p.channel, p.title, p.description, p.starts_at, p.ends_at)).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_dates_as_javascript_does() {
        assert_eq!(parse_xmltv_date("20261207203000 +0100").as_deref(), Some("2026-12-07T19:30:00.000Z"));
        assert_eq!(parse_xmltv_date("20260230120000 +0000").as_deref(), Some("2026-03-02T12:00:00.000Z"));
        assert_eq!(parse_xmltv_date("20261207240000 +0000").as_deref(), Some("2026-12-08T00:00:00.000Z"));
        assert_eq!(parse_xmltv_date("20261207120000 -1230").as_deref(), Some("2026-12-08T00:30:00.000Z"));
        assert_eq!(parse_xmltv_date("202612071200 +0100").as_deref(), Some("2026-12-07T11:00:00.000Z"));
        assert_eq!(parse_xmltv_date("20261207120000+0530").as_deref(), Some("2026-12-07T06:30:00.000Z"));
        assert_eq!(parse_xmltv_date("2026120712000").as_deref(), Some("2026-12-07T12:00:00.000Z"));
        assert_eq!(parse_xmltv_date("00000101000000 +0100").as_deref(), Some("-000001-12-31T23:00:00.000Z"));
        assert_eq!(parse_xmltv_date("99991231235959 -2359").as_deref(), Some("+010000-01-01T23:58:59.000Z"));
        assert_eq!(parse_xmltv_date("20261207240000 -1230").as_deref(), Some("2026-12-08T12:30:00.000Z"));
        for invalid in ["20261200000000 +0000", "20260010000000 +0000", "20261207235960 +0000", "20261207120000 +2400", "20261207120000 +0160", "20261232000000 +0000", "20261207246000 +0000", "tomorrow"] {
            assert_eq!(parse_xmltv_date(invalid), None, "{invalid}");
        }
    }

    #[test]
    fn decodes_entities_then_leaves_tags_out() {
        assert_eq!(decode_xml(" Tom &amp; Jerry &lt;b&gt;HD&lt;/b&gt; &#233;t&#xE9; &#X1F; &AMP; &#99999999; "), "Tom & Jerry HD été &#X1F; &AMP; &#99999999;");
    }

    #[test]
    fn keeps_wanted_programmes_in_the_window_wherever_the_bytes_are_cut() {
        let guide = "<tv><channel id=\"a\"><display-name>A</display-name></channel>\
            <programme start=\"20261207200000 +0000\" stop=\"20261207210000 +0000\" channel=\"a\"><title lang=\"fr\">Journal &amp; météo</title><desc>Infos</desc></programme>\
            <programme start=\"20261207210000 +0000\" stop=\"20261207220000 +0000\" channel=\"b\"><title>Autre</title></programme>\
            <PROGRAMME START='20261209210000 +0000' STOP='20261209220000 +0000' CHANNEL='a'><TITLE>Trop tard</TITLE></PROGRAMME>\
            <programme start=\"20261207220000 +0000\" stop=\"20261207230000 +0000\" channel=\" a \"><title>Film</title><desc></desc></programme></tv>";
        for cut in [1, 7, 64, guide.len()] {
            let reader = XmltvReader::new(vec!["a".into()], "2026-12-07T00:00:00.000Z".into(), "2026-12-08T00:00:00.000Z".into());
            for piece in guide.as_bytes().chunks(cut) {
                reader.push(piece.to_vec()).unwrap();
            }
            assert_eq!(reader.finish().unwrap(), 2);
            let rows = reader.take_rows();
            assert_eq!(rows[0], ("a".into(), "Journal & météo".into(), Some("Infos".into()), "2026-12-07T20:00:00.000Z".into(), "2026-12-07T21:00:00.000Z".into()));
            assert_eq!((rows[1].1.as_str(), rows[1].2.as_deref()), ("Film", None));
            assert_eq!(reader.titles().unwrap(), r#"["Journal & météo","Film"]"#);
        }
    }

    #[test]
    fn unpacks_gzip_members_cut_anywhere() {
        use flate2::{write::GzEncoder, Compression};
        let member = |text: &str| {
            let mut encoder = GzEncoder::new(Vec::new(), Compression::default());
            encoder.write_all(text.as_bytes()).unwrap();
            encoder.finish().unwrap()
        };
        let mut bytes = member("<tv><programme start=\"20261207200000 +0000\" stop=\"20261207210000 +0000\" channel=\"a\"><title>Un</title></programme>");
        bytes.extend(member("<programme start=\"20261207210000 +0000\" stop=\"20261207220000 +0000\" channel=\"a\"><title>Deux</title></programme></tv>"));
        for cut in [2, 5, 100] {
            let reader = XmltvReader::new(vec!["a".into()], "2026-12-07T00:00:00.000Z".into(), "2026-12-08T00:00:00.000Z".into());
            for piece in bytes.chunks(cut) {
                reader.push(piece.to_vec()).unwrap();
            }
            assert_eq!(reader.finish().unwrap(), 2);
            assert_eq!(reader.titles().unwrap(), r#"["Un","Deux"]"#);
        }
        let reader = XmltvReader::new(vec!["a".into()], "2026-12-07T00:00:00.000Z".into(), "2026-12-08T00:00:00.000Z".into());
        assert_eq!(reader.push(vec![0x1f, 0x8b, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 0xff]), Err(GuideError::Compressed));
    }
}
