//! JavaScript's own rules, where the core must give exactly what the TypeScript code gave: identifiers,
//! numbers written as text, `Number(…)`, `parseInt`, `trim`, `JSON.stringify` and dates. A row written
//! by the core must equal the row the app wrote before, or a refresh would see every title as changed.

use serde_json::Value;

/// `\s` and `trim()` in JavaScript: ASCII spaces, no-break spaces, Unicode spaces, line terminators, BOM.
pub fn is_space(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\u{0B}' | '\u{0C}' | '\r' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'..='\u{200A}'
        | '\u{2028}' | '\u{2029}' | '\u{202F}' | '\u{205F}' | '\u{3000}' | '\u{FEFF}')
}

/// The class `\s` stands for in a JavaScript pattern, for the `regex` crate (whose `\s` differs).
pub const SPACE_CLASS: &str = r"[\t\n\x0B\x0C\r \x{A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]";

pub fn trim(text: &str) -> &str {
    text.trim_matches(is_space)
}

/// `text.length`: UTF-16 code units.
pub fn length(text: &str) -> usize {
    text.chars().map(char::len_utf16).sum()
}

/// `stableId` (src/utils/ids.ts): FNV-1a over the UTF-16 code units, in base 36.
pub fn stable_id(prefix: &str, value: &str) -> String {
    let mut hash: u32 = 2_166_136_261;
    for unit in value.encode_utf16() {
        hash ^= u32::from(unit);
        hash = hash.wrapping_mul(16_777_619);
    }
    stable_id_of_hash(prefix, hash)
}

/// `contentHash` (src/utils/ids.ts): cyrb53 over the UTF-16 code units, below 2^53.
#[cfg_attr(not(feature = "database"), allow(dead_code))]
pub fn content_hash(value: &str) -> i64 {
    let (mut h1, mut h2): (u32, u32) = (0xdead_beef, 0x41c6_ce57);
    for unit in value.encode_utf16() {
        h1 = (h1 ^ u32::from(unit)).wrapping_mul(2_654_435_761);
        h2 = (h2 ^ u32::from(unit)).wrapping_mul(1_597_334_677);
    }
    h1 = (h1 ^ (h1 >> 16)).wrapping_mul(2_246_822_507);
    h1 ^= (h2 ^ (h2 >> 13)).wrapping_mul(3_266_489_909);
    h2 = (h2 ^ (h2 >> 16)).wrapping_mul(2_246_822_507);
    h2 ^= (h1 ^ (h1 >> 13)).wrapping_mul(3_266_489_909);
    i64::from(h2 & 2_097_151) * 4_294_967_296 + i64::from(h1)
}

/// `stableId` from a hash computed as `stable_id` does, over text read piece by piece.
pub fn stable_id_of_hash(prefix: &str, hash: u32) -> String {
    format!("{prefix}_{}", base36(hash))
}

/// `xtreamId`: sources added since lossless identities keep the whole value.
pub fn xtream_id(prefix: &str, value: &str) -> String {
    if value.starts_with("playlist2_") || (prefix == "episode" && value.starts_with("series_v2_playlist2_")) {
        format!("{prefix}_v2_{value}")
    } else {
        stable_id(prefix, value)
    }
}

fn base36(mut value: u32) -> String {
    const DIGITS: &[u8; 36] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    if value == 0 {
        return "0".into();
    }
    let mut out = Vec::new();
    while value > 0 {
        out.push(DIGITS[(value % 36) as usize]);
        value /= 36;
    }
    out.reverse();
    String::from_utf8(out).unwrap_or_default()
}

/// `String(number)`.
pub fn number_text(value: f64) -> String {
    if value.is_nan() {
        return "NaN".into();
    }
    if value.is_infinite() {
        return if value > 0.0 { "Infinity" } else { "-Infinity" }.into();
    }
    if value == 0.0 {
        return "0".into();
    }
    let magnitude = value.abs();
    if (1e-6..1e21).contains(&magnitude) {
        // Rust writes the shortest digits that read back the same, without exponent, as JavaScript does here.
        return format!("{value}");
    }
    let text = format!("{value:e}");
    match text.split_once('e') {
        Some((digits, exponent)) if !exponent.starts_with('-') => format!("{digits}e+{exponent}"),
        _ => text,
    }
}

/// `Number(text)`: decimal, `Infinity`, or `0x`, `0o`, `0b` integers; spaces around; empty is 0.
pub fn string_number(text: &str) -> f64 {
    let text = trim(text);
    if text.is_empty() {
        return 0.0;
    }
    for (prefix, radix) in [("0x", 16), ("0X", 16), ("0o", 8), ("0O", 8), ("0b", 2), ("0B", 2)] {
        if let Some(digits) = text.strip_prefix(prefix) {
            if digits.is_empty() || !digits.chars().all(|c| c.is_digit(radix)) {
                return f64::NAN;
            }
            return digits.chars().fold(0.0, |total, c| total * f64::from(radix) + f64::from(c.to_digit(radix).unwrap_or(0)));
        }
    }
    let unsigned = text.strip_prefix(['+', '-']).unwrap_or(text);
    if unsigned == "Infinity" {
        return if text.starts_with('-') { f64::NEG_INFINITY } else { f64::INFINITY };
    }
    if !is_decimal_literal(unsigned) {
        return f64::NAN;
    }
    text.parse().unwrap_or(f64::NAN)
}

fn is_decimal_literal(text: &str) -> bool {
    let bytes = text.as_bytes();
    let mut index = 0;
    let digits = |index: &mut usize| {
        let start = *index;
        while *index < bytes.len() && bytes[*index].is_ascii_digit() {
            *index += 1;
        }
        *index - start
    };
    let whole = digits(&mut index);
    let mut fraction = 0;
    if index < bytes.len() && bytes[index] == b'.' {
        index += 1;
        fraction = digits(&mut index);
    }
    if whole + fraction == 0 {
        return false;
    }
    if index < bytes.len() && (bytes[index] == b'e' || bytes[index] == b'E') {
        index += 1;
        if index < bytes.len() && (bytes[index] == b'+' || bytes[index] == b'-') {
            index += 1;
        }
        if digits(&mut index) == 0 {
            return false;
        }
    }
    index == bytes.len()
}

/// `Number(value)` for a value read from JSON (`None`: the key is missing, `undefined`).
pub fn value_number(value: Option<&Value>) -> f64 {
    match value {
        None => f64::NAN,
        Some(Value::Null) => 0.0,
        Some(Value::Bool(flag)) => f64::from(u8::from(*flag)),
        Some(Value::Number(number)) => number.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(text)) => string_number(text),
        Some(Value::Array(_)) => string_number(&value_text(value.unwrap_or(&Value::Null))),
        Some(Value::Object(_)) => f64::NAN,
    }
}

/// `String(value)`, for what `Number` and `join` need.
fn value_text(value: &Value) -> String {
    match value {
        Value::Null => "null".into(),
        Value::Bool(flag) => flag.to_string(),
        Value::Number(number) => number_text(number.as_f64().unwrap_or(f64::NAN)),
        Value::String(text) => text.clone(),
        // `[a, null, b].join(',')`: null and undefined are empty.
        Value::Array(items) => items.iter().map(|item| if item.is_null() { String::new() } else { value_text(item) }).collect::<Vec<_>>().join(","),
        Value::Object(_) => "[object Object]".into(),
    }
}

/// `Number.isSafeInteger(value)`.
pub fn is_safe_integer(value: f64) -> bool {
    value.is_finite() && value.fract() == 0.0 && value.abs() <= 9_007_199_254_740_991.0
}

/// `parseInt(text, 10)`: leading spaces, a sign, then as many digits as there are.
pub fn parse_int(text: &str) -> f64 {
    let text = text.trim_start_matches(is_space);
    let (negative, rest) = match text.as_bytes().first() {
        Some(b'-') => (true, &text[1..]),
        Some(b'+') => (false, &text[1..]),
        _ => (false, text),
    };
    let digits: &str = &rest[..rest.bytes().take_while(u8::is_ascii_digit).count()];
    if digits.is_empty() {
        return f64::NAN;
    }
    let value: f64 = digits.parse().unwrap_or(f64::NAN);
    if negative { -value } else { value }
}

/// The first `count` UTF-16 code units of `text` (`slice(0, count)`); a split pair keeps its first half out.
pub fn prefix_units(text: &str, count: usize) -> &str {
    let mut units = 0;
    for (index, c) in text.char_indices() {
        if units + c.len_utf16() > count {
            return &text[..index];
        }
        units += c.len_utf16();
    }
    text
}

/// `JSON.stringify` of a value read by `JSON.parse`: integer-like keys first, numbers as JavaScript writes them.
pub fn stringify(value: &Value) -> String {
    let mut out = String::with_capacity(256);
    write_json(&mut out, value);
    out
}

pub(crate) fn write_json(out: &mut String, value: &Value) {
    match value {
        Value::Null => out.push_str("null"),
        Value::Bool(flag) => out.push_str(if *flag { "true" } else { "false" }),
        Value::Number(number) => {
            let real = number.as_f64().unwrap_or(f64::NAN);
            if real.is_finite() { out.push_str(&number_text(real)) } else { out.push_str("null") }
        }
        Value::String(text) => write_string(out, text),
        Value::Array(items) => {
            out.push('[');
            for (index, item) in items.iter().enumerate() {
                if index > 0 {
                    out.push(',');
                }
                write_json(out, item);
            }
            out.push(']');
        }
        Value::Object(map) => {
            out.push('{');
            if !map.keys().any(|key| array_index(key).is_some()) {
                for (index, (key, item)) in map.iter().enumerate() {
                    if index > 0 {
                        out.push(',');
                    }
                    write_string(out, key);
                    out.push(':');
                    write_json(out, item);
                }
                out.push('}');
                return;
            }
            // JavaScript lists array-index keys first, in increasing order; the others keep their order.
            let mut keys: Vec<&String> = map.keys().filter(|key| array_index(key).is_some()).collect();
            keys.sort_by_key(|key| array_index(key));
            keys.extend(map.keys().filter(|key| array_index(key).is_none()));
            for (index, key) in keys.into_iter().enumerate() {
                if index > 0 {
                    out.push(',');
                }
                write_string(out, key);
                out.push(':');
                write_json(out, &map[key]);
            }
            out.push('}');
        }
    }
}

fn array_index(key: &str) -> Option<u32> {
    if key.is_empty() || (key.len() > 1 && key.starts_with('0')) || !key.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    key.parse::<u32>().ok().filter(|value| *value != u32::MAX)
}

pub(crate) fn write_string(out: &mut String, text: &str) {
    out.push('"');
    let mut start = 0;
    for (index, &byte) in text.as_bytes().iter().enumerate() {
        let escaped = match byte {
            b'"' => "\\\"",
            b'\\' => "\\\\",
            0x08 => "\\b",
            0x0C => "\\f",
            b'\n' => "\\n",
            b'\r' => "\\r",
            b'\t' => "\\t",
            0x00..=0x1F => "",
            _ => continue,
        };
        // Escapes only touch ASCII bytes: the slices between them stay whole characters.
        out.push_str(&text[start..index]);
        if escaped.is_empty() {
            out.push_str(&format!("\\u{byte:04x}"));
        } else {
            out.push_str(escaped);
        }
        start = index + 1;
    }
    out.push_str(&text[start..]);
    out.push('"');
}

/// `new Date(ms).toISOString()`, or `None` past JavaScript's date range.
pub fn iso_date(milliseconds: f64) -> Option<String> {
    if !milliseconds.is_finite() || milliseconds.abs() > 8.64e15 {
        return None;
    }
    let milliseconds = milliseconds.trunc() as i64;
    let days = milliseconds.div_euclid(86_400_000);
    let in_day = milliseconds.rem_euclid(86_400_000);
    let (year, month, day) = civil_from_days(days);
    let year_text = if (0..=9999).contains(&year) { format!("{year:04}") } else if year < 0 { format!("-{:06}", -year) } else { format!("+{year:06}") };
    Some(format!(
        "{year_text}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z",
        in_day / 3_600_000,
        in_day / 60_000 % 60,
        in_day / 1000 % 60,
        in_day % 1000
    ))
}

/// Days since 1970-01-01 to a proleptic Gregorian date (Howard Hinnant's algorithm).
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let month = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    let year = yoe + era * 400 + i64::from(month <= 2);
    (year, month, day)
}

fn days_from_civil(year: i64, month: u32, day: u32) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = year.div_euclid(400);
    let yoe = year.rem_euclid(400);
    let mp = i64::from((month + 9) % 12);
    let doy = (153 * mp + 2) / 5 + i64::from(day) - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// `new Date(text)` for the ISO forms (`2024-01-31`, `2024-01-31T10:00:00`, with `Z` or an offset), in
/// milliseconds. A date and time with no zone is local time: `local_offset_minutes` is the device's
/// (`getTimezoneOffset`). Other forms, which each engine reads its own way, give `None`.
pub fn parse_iso_date(text: &str, local_offset_minutes: i32) -> Option<f64> {
    let bytes = text.as_bytes();
    let number = |range: std::ops::Range<usize>| -> Option<i64> {
        let part = text.get(range)?;
        if part.bytes().all(|b| b.is_ascii_digit()) && !part.is_empty() { part.parse().ok() } else { None }
    };
    if bytes.len() < 10 || bytes[4] != b'-' || bytes[7] != b'-' {
        return None;
    }
    let (year, month, day) = (number(0..4)?, number(5..7)? as u32, number(8..10)? as u32);
    if !(1..=12).contains(&month) || day == 0 || day > days_in_month(year, month) {
        return None;
    }
    let date = days_from_civil(year, month, day) as f64 * 86_400_000.0;
    if bytes.len() == 10 {
        return Some(date);
    }
    if bytes[10] != b'T' || bytes.len() < 16 || bytes[13] != b':' {
        return None;
    }
    let (hour, minute) = (number(11..13)?, number(14..16)?);
    let mut index = 16;
    let mut seconds = 0.0;
    if bytes.get(index) == Some(&b':') {
        seconds = number(index + 1..index + 3)? as f64;
        index += 3;
        if bytes.get(index) == Some(&b'.') {
            let start = index + 1;
            let end = start + bytes[start..].iter().take_while(|b| b.is_ascii_digit()).count();
            if end == start {
                return None;
            }
            let fraction = &text[start..end.min(start + 3)];
            seconds += fraction.parse::<f64>().ok()? / 10f64.powi(fraction.len() as i32);
            index = end;
        }
    }
    if hour > 24 || minute > 59 || seconds >= 60.0 || (hour == 24 && (minute > 0 || seconds > 0.0)) {
        return None;
    }
    let time = date + (hour * 3_600_000 + minute * 60_000) as f64 + (seconds * 1000.0).round();
    match &text[index..] {
        "" => Some(time + f64::from(local_offset_minutes) * 60_000.0),
        "Z" => Some(time),
        zone if zone.len() == 6 && (zone.starts_with('+') || zone.starts_with('-')) && zone.as_bytes()[3] == b':' => {
            let offset = (number(index + 1..index + 3)? * 60 + number(index + 4..index + 6)?) as f64 * 60_000.0;
            Some(if zone.starts_with('+') { time - offset } else { time + offset })
        }
        _ => None,
    }
}

fn days_in_month(year: i64, month: u32) -> u32 {
    match month {
        2 if (year % 4 == 0 && year % 100 != 0) || year % 400 == 0 => 29,
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identifiers_match_the_app() {
        // Values computed by src/utils/ids.ts.
        assert_eq!(stable_id("channel", "bench:live:1"), "channel_zjfeba");
        assert_eq!(stable_id("l", ""), "l_ztntfp");
        assert_eq!(xtream_id("movie", "playlist2_a_b:12"), "movie_v2_playlist2_a_b:12");
    }

    const CONTENT_HASHES: &[(&str, i64)] = &[("", 3_338_908_027_751_811), ("a", 7_929_297_801_672_961), ("{\"name\":\"Été 😀\",\"x\":1}", 3_676_819_071_591_422)];

    #[test]
    fn content_hashes_match_the_app() {
        // Values computed by `contentHash` (src/utils/ids.ts).
        for (value, hash) in CONTENT_HASHES {
            assert_eq!(content_hash(value), *hash, "{value}");
        }
        assert_eq!(content_hash(&"x".repeat(1000)), 7_451_676_703_532_859);
    }

    #[test]
    fn numbers_read_and_write_like_javascript() {
        assert_eq!(number_text(7.5), "7.5");
        assert_eq!(number_text(100.0), "100");
        assert_eq!(number_text(-0.0), "0");
        assert_eq!(number_text(1e21), "1e+21");
        assert_eq!(number_text(1.5e-7), "1.5e-7");
        assert_eq!(number_text(0.000001), "0.000001");
        assert_eq!(number_text(12345678901234567890.0), "12345678901234567000");
        assert_eq!(string_number(" 7.5 "), 7.5);
        assert_eq!(string_number(""), 0.0);
        assert_eq!(string_number("0x1A"), 26.0);
        assert!(string_number("-").is_nan());
        assert!(string_number("7,5").is_nan());
        assert!(string_number("inf").is_nan());
        assert_eq!(string_number("-Infinity"), f64::NEG_INFINITY);
        assert_eq!(string_number(".5"), 0.5);
        assert_eq!(string_number("5."), 5.0);
        assert_eq!(value_number(Some(&serde_json::json!(["8"]))), 8.0);
        assert_eq!(value_number(Some(&serde_json::json!([]))), 0.0);
        assert!(value_number(None).is_nan());
        assert_eq!(parse_int(" 2019-05"), 2019.0);
        assert!(parse_int("x").is_nan());
        assert_eq!(prefix_units("2019-05-01", 4), "2019");
    }

    #[test]
    fn stringify_matches_json_stringify() {
        let value: Value = serde_json::from_str(r#"{"b":1.50,"a":"é\"\u0001/","2":true,"10":null,"x":[1e2,-0]}"#).unwrap();
        assert_eq!(stringify(&value), r#"{"2":true,"10":null,"b":1.5,"a":"é\"\u0001/","x":[100,0]}"#);
    }

    #[test]
    fn dates_match_to_iso_string() {
        assert_eq!(iso_date(1_700_000_000_000.0).as_deref(), Some("2023-11-14T22:13:20.000Z"));
        assert_eq!(iso_date(0.0).as_deref(), Some("1970-01-01T00:00:00.000Z"));
        assert_eq!(iso_date(-1.0).as_deref(), Some("1969-12-31T23:59:59.999Z"));
        assert_eq!(iso_date(8.64e15).as_deref(), Some("+275760-09-13T00:00:00.000Z"));
        assert_eq!(iso_date(8.64e15 + 1.0), None);
        assert_eq!(parse_iso_date("2024-02-29", 0), Some(1_709_164_800_000.0));
        assert_eq!(parse_iso_date("2024-02-29T10:00:00Z", 0), Some(1_709_200_800_000.0));
        assert_eq!(parse_iso_date("2024-02-29T10:00:00+01:00", 0), Some(1_709_197_200_000.0));
        assert_eq!(parse_iso_date("2024-02-29T10:00", -60), Some(1_709_197_200_000.0));
        assert_eq!(parse_iso_date("2023-02-29", 0), None);
        assert_eq!(parse_iso_date("Feb 3 2024", 0), None);
    }
}
