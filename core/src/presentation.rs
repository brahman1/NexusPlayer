//! The names the catalog shows, as `src/services/channelPresentation.ts` makes them: channel and title
//! names without the provider's decorations, category labels and sort keys, country and language of a
//! channel. Line for line the TypeScript functions, with JavaScript's pattern rules (`\s`, `\d`, `\W`
//! and `\b` keep their JavaScript meaning, see `pattern`). `scripts/verify-core-xtream.cjs` compares both
//! on a whole provider catalog.

use std::borrow::Cow;
use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;

use regex::{Captures, Regex};
use unicode_normalization::UnicodeNormalization;

use crate::js;
use crate::presentation_tables::{CATEGORY_ALIASES, COUNTRY_ALIASES, COUNTRY_NAMES, LANGUAGE_ALIASES, MEDIA_PREFIXES, TECHNICAL_PREFIXES};

/// A JavaScript pattern for the `regex` crate: `\s` is JavaScript's set of spaces, `\d` ASCII digits, `\W`
/// and `\b` ASCII word characters, as in a JavaScript pattern (the crate's are Unicode).
fn pattern(source: &str) -> Regex {
    let translated = source
        .replace(r"\s", js::SPACE_CLASS)
        .replace(r"\d", "[0-9]")
        .replace(r"\W", "[^0-9A-Za-z_]")
        .replace(r"\b", r"(?-u:\b)");
    Regex::new(&translated).unwrap_or_else(|error| panic!("pattern {source}: {error}"))
}

macro_rules! patterns {
    ($($name:ident = $source:expr;)*) => {
        $(static $name: LazyLock<Regex> = LazyLock::new(|| pattern($source));)*
    };
}

patterns! {
    AMP = r"(?i)&amp;";
    // A quality in superscript letters glued to the name (`1ᴴᴰ`): a word of its own once NFKC makes it `HD`.
    SUPERSCRIPT_RUN = r"([^\s\x{1D2C}-\x{1D6A}\x{1D9B}-\x{1DBF}])([\x{1D2C}-\x{1D6A}\x{1D9B}-\x{1DBF}])";
    CONTROLS = r"[\x{0}-\x{1F}\x{7F}-\x{9F}\x{200B}-\x{200D}\x{FEFF}]";
    PIPES = r"\s*[|]{2,}\s*";
    SPACES = r"\s+";
    ASCII_SEPARATORS = r"[^A-Z\d]+";
    UNICODE_SEPARATORS = r"[^\p{L}\d]+";
    LEADING_MARKS = r"^[\s|•·★☆►▶◆◇■□▪▫\-–—»]+";
    FLAG_PREFIX = r"^[\x{1F1E6}-\x{1F1FF}]{2}\s*";
    PREFIX = r"^(?:\[([^\]]{1,24})\]|\(([^)]{1,24})\)|([\p{L}\d ]{2,24}))\s*(?:[|:;•·\-–—/»]+\s*)";
    EDGES = r"^[\s|•·\-–—»]+|[\s|•·\-–—«]+$";
    LETTER = r"\p{L}";
    ASCII_WORD_START = r"(^|[\s'/-])[a-z]";
    WORD_START = r"(^|[\s'’/-])\p{L}";
    TRAILING_TECHNICAL = r"(?i)\s*(?:[|·\-–—]\s*)?(?:\[(?:4K|FHD|FULL ?HD|HD|HEVC|H265|MULTI|UHD|VF|VOSTFR)\]|\((?:4K|FHD|FULL ?HD|HD|HEVC|H265|MULTI|UHD|VF|VOSTFR)\)|(?:4K|FHD|FULL ?HD|HD|HEVC|H265|MULTI|UHD|VF|VOSTFR))\s*$";
    DECORATION_MARKS = r"[#★☆►▶◆◇■□▪▫]+";
    FLAGS = r"[\x{1F1E6}-\x{1F1FF}]{2}";
    ENCLOSED_LETTERS = r"[\x{1F150}-\x{1F169}\x{1F170}-\x{1F189}]";
    SYMBOLS = r"\p{So}";
    PUNCTUATION = r"[._|:;•·]+";
    CODECS = r"(?i)\b(?:FULL\s*HD|H\s*265|H\s*264)\b";
    BRACKETS = r"[\[\]{}()]";
    DECORATION_WORD = r"(?i)^(?:4K|8K|UHD|FHD|FULLHD|HD|SD|2160P|1080P|720P|480P|H26[45]|HEVC|AVC|VIP|IPTV|BACKUP|BACK-UP|MULTI|RAW|25FPS|30FPS|50FPS|60FPS|FR|FRA|FRENCH|EN|ENG|ENGLISH|AR|ARA|ARABIC|ARABE|DE|GER|ES|ESP|IT|TR|DZ|ALG|UK|US|USA|BE|CH|MA|TN|VOSTFR|VF)$";
    NUMBER_WORD = r"^[\d+]+$";
    CHANNEL_EDGES = r"^[\s\-–—/»+]+|[\s\-–—/«]+$";
    PLUS_SPACES = r"\s*\+\s*";
    PLUS_LETTER = r"\+(\p{L})";
    BEIN_SPORTS = r"(?i)\bbe\s*in\s*sports?\s*";
    BEIN_NUMBER = r"(?i)\bbe\s*in\s*(\d)";
    RMC_SPORT = r"(?i)\brmc\s*sports?\s*";
    CANAL_PLUS = r"(?i)\bcanal\s*\+";
    TF1 = r"(?i)\b(?:Tf\s*1)\b";
    M6 = r"(?i)\bM\s*6\b";
    BBC = r"(?i)\bBbc\b";
    CNN = r"(?i)\bCnn\b";
    TV = r"(?i)\bTv\b";
    BFM_TV = r"(?i)\bBfm\s*Tv\b";
    CNEWS = r"(?i)\bCnews\b";
    TV5_MONDE = r"(?i)\bTv\s*5\s*Monde\b";
    NUMBERED = r"(?i)\b(sports?|premium|max|extra)\s*(\d+)";
    LETTER_OR_DIGIT = r"[\p{L}\d]";
    MEDIA_PREFIX = r"^(?:\[([^\]]{1,16})\]|\(([^)]{1,16})\)|([\p{L}\d]{2,16}))(?:\s*[|:;•·\-–—/»]+\s*|\s+)";
    FILE_EXTENSION = r"(?i)\.(?:avi|m2ts|m4v|mkv|mov|mp4|ts|wmv)$";
    DIGITS = r"\d+";
    NO_CATEGORY = r"(?i)^(?:N/?A|NONE|NULL|UNDEFINED|NO CATEGORY|UNCATEGORIZED)$";
    GENERIC_MOVIE = r"(?:^|\W)(?i:MOVIE|MOVIES|FILM|FILMS|VOD)(?:\W|$)";
    GENERIC_SERIES = r"(?:^|\W)(?i:SERIE|SERIES|TV SHOWS?)(?:\W|$)";
    OTHER_LABEL = r"(?i)sans categorie|autres|other";
    ALGERIAN_CHANNEL = r"(?:^|\W)(?i:ENTV|CANAL\s*ALGERIE|ALGERIE\s*[1-9]|ECHOUROUK|ENNAHAR|EL\s*HEDD?AF|EL\s*BILAD|SAMIRA|EL\s*FADJR|BERBERE\s*TV)(?:\W|$)|(?:الشروق|النهار|الهداف|سميرة|الأرضية|الارضية)";
}

/// `[pattern, label, rank]`, tried in order: the first that matches names the category.
static LIVE_RULES: LazyLock<Vec<(Regex, &'static str, u32)>> = LazyLock::new(|| {
    rules(&[
        ("NEWS|INFO|INFORMATION|ACTUALIT|HABER|NOTICIAS|NACHRICHT|NOVOST|НОВОСТ|أخبار", "Information", 20),
        ("SPORT|SPORTS|SPOR|DEPORTES|FUSSBALL|FOOTBALL", "Sport", 30),
        ("MOVIE|MOVIES|FILM|FILMS|CINEMA|VOD|KINO", "Cinéma", 40),
        ("KIDS|CHILDREN|JEUNESSE|ENFANT|COCUK|CARTOON", "Jeunesse", 50),
        ("DOCUMENTARY|DOCUMENTARIES|DOCUMENTAIRE|BELGESEL|DOKU", "Documentaires", 60),
        ("MUSIC|MUSIQUE|MUZIK|RADIO", "Musique", 70),
        ("ENTERTAINMENT|DIVERTISSEMENT|EGLENCE|GENERAL|GENERALISTE", "Divertissement", 75),
        ("RELIGION|RELIGIOUS|ISLAM|CHRISTIAN|CHURCH", "Religion", 80),
        ("LOCAL|REGIONAL|REGIONALES?", "Locales", 85),
        ("WORLD|INTERNATIONAL|INTL", "International", 90),
    ])
});

static MEDIA_RULES: LazyLock<Vec<(Regex, &'static str, u32)>> = LazyLock::new(|| {
    rules(&[
        ("ACTION|AKSIYON", "Action", 20),
        ("COMEDY|COMEDIE|KOMEDI|COMEDIA", "Comédie", 30),
        ("DRAMA|DRAME|DRAM", "Drame", 40),
        ("THRILLER|SUSPENSE|GERILIM", "Thriller", 50),
        ("HORROR|HORREUR|KORKU|TERROR", "Horreur", 60),
        ("SCI[ -]?FI|SCIENCE[ -]?FICTION|BILIM[ -]?KURGU|FANTASY|FANTASTIQUE", "Science-fiction et fantastique", 70),
        ("ANIMATION|ANIME|CARTOON", "Animation", 80),
        ("FAMILY|FAMILLE|AILE", "Famille", 90),
        ("ROMANCE|ROMANTIC|ROMANTIQUE", "Romance", 100),
        ("CRIME|POLICIER|POLISIYE|DETECTIVE", "Policier", 110),
        ("DOCUMENTARY|DOCUMENTAIRE|BELGESEL", "Documentaires", 120),
        ("HISTORY|HISTORIQUE|TARIH", "Historique", 130),
    ])
});

fn rules(list: &[(&str, &'static str, u32)]) -> Vec<(Regex, &'static str, u32)> {
    list.iter().map(|(words, label, rank)| (pattern(&format!(r"(?:^|\W)(?i:{words})(?:\W|$)")), *label, *rank)).collect()
}

static COUNTRY_NAME: LazyLock<HashMap<&'static str, &'static str>> = LazyLock::new(|| COUNTRY_NAMES.iter().copied().collect());
static COUNTRY_ALIAS: LazyLock<HashMap<&'static str, &'static str>> = LazyLock::new(|| COUNTRY_ALIASES.iter().copied().collect());
static LANGUAGE_ALIAS: LazyLock<HashMap<&'static str, &'static str>> = LazyLock::new(|| LANGUAGE_ALIASES.iter().copied().collect());
static CATEGORY_ALIAS: LazyLock<HashMap<&'static str, &'static str>> = LazyLock::new(|| CATEGORY_ALIASES.iter().copied().collect());
static PREFIX_WORDS: LazyLock<HashSet<&'static str>> = LazyLock::new(|| TECHNICAL_PREFIXES.iter().chain(MEDIA_PREFIXES).copied().collect());

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum CategoryKind {
    Live,
    Movie,
    Series,
}

impl CategoryKind {
    pub fn name(self) -> &'static str {
        match self {
            CategoryKind::Live => "live",
            CategoryKind::Movie => "movie",
            CategoryKind::Series => "series",
        }
    }
}

fn text<'a>(value: Cow<'a, str>) -> String {
    value.into_owned()
}

fn without_marks(value: &str) -> impl Iterator<Item = char> + '_ {
    value.nfd().filter(|c| !('\u{300}'..='\u{36F}').contains(c))
}

fn base_cleanup(raw: &str) -> String {
    let value: Cow<'_, str> = if raw.is_ascii() { Cow::Borrowed(raw) } else { Cow::Owned(SUPERSCRIPT_RUN.replace_all(raw, "$1 $2").nfkc().collect()) };
    let value = text(AMP.replace_all(&value, "&"));
    let value = text(CONTROLS.replace_all(&value, "")).replace('_', " ");
    let value = text(PIPES.replace_all(&value, " · "));
    js::trim(&SPACES.replace_all(&value, " ")).to_string()
}

fn normalized_token(value: &str) -> String {
    let token = if value.is_ascii() {
        text(ASCII_SEPARATORS.replace_all(&value.to_ascii_uppercase(), "_"))
    } else {
        let folded: String = without_marks(value).nfc().collect::<String>().to_uppercase();
        text(UNICODE_SEPARATORS.replace_all(&folded, "_"))
    };
    token.trim_matches('_').to_string()
}

fn country_code_from_token(value: &str) -> Option<&'static str> {
    let token = normalized_token(value);
    COUNTRY_NAME.get_key_value(token.as_str()).map(|(code, _)| *code).or_else(|| COUNTRY_ALIAS.get(token.as_str()).copied())
}

fn country_code_in_text(value: &str) -> Option<&'static str> {
    country_code_in_comparable(&normalized_token(value))
}

/// The first alias (longest first) standing as whole `_`-separated words, else a country code (not `AR`,
/// which provider folders use for Arabic).
fn country_code_in_comparable(comparable: &str) -> Option<&'static str> {
    let starts = || std::iter::once(0).chain(comparable.match_indices('_').map(|(index, _)| index + 1));
    let whole = |rest: &str, word: &str| rest.starts_with(word) && rest.as_bytes().get(word.len()).is_none_or(|next| *next == b'_');
    for start in starts() {
        if let Some((_, code)) = COUNTRY_ALIASES.iter().find(|(alias, _)| whole(&comparable[start..], alias)) {
            return Some(code);
        }
    }
    for start in starts() {
        if let Some((code, _)) = COUNTRY_NAMES.iter().find(|(code, _)| *code != "AR" && whole(&comparable[start..], code)) {
            return Some(code);
        }
    }
    None
}

fn flag_country_code(value: &str) -> Option<&'static str> {
    let mut chars = value.chars();
    let letter = |c: Option<char>| c.filter(|c| ('\u{1F1E6}'..='\u{1F1FF}').contains(c)).map(|c| char::from(b'A' + (c as u32 - 0x1F1E6) as u8));
    let code: String = [letter(chars.next())?, letter(chars.next())?].iter().collect();
    COUNTRY_NAME.get_key_value(code.as_str()).map(|(code, _)| *code)
}

struct Peeled {
    country: Option<&'static str>,
    country_code: Option<&'static str>,
    value: String,
}

fn first_group<'a>(captures: &Captures<'a>) -> &'a str {
    js::trim(captures.get(1).or_else(|| captures.get(2)).or_else(|| captures.get(3)).map_or("", |group| group.as_str()))
}

fn peel_prefixes(raw: &str) -> Peeled {
    let mut value = text(LEADING_MARKS.replace(&base_cleanup(raw), ""));
    let mut country_code = flag_country_code(&value);
    let mut country = country_code.and_then(|code| COUNTRY_NAME.get(code).copied());
    for _ in 0..5 {
        value = text(FLAG_PREFIX.replace(&value, ""));
        let Some(captures) = PREFIX.captures(&value) else { break };
        let token = first_group(&captures);
        let upper = normalized_token(token);
        let detected = if upper == "AR" { None } else { country_code_from_token(token) };
        if let Some(code) = detected {
            country_code.get_or_insert(code);
            if country.is_none() {
                country = COUNTRY_NAME.get(code).copied();
            }
        } else if !PREFIX_WORDS.contains(upper.as_str()) && !LANGUAGE_ALIAS.contains_key(upper.as_str()) {
            break;
        }
        let end = captures.get(0).map_or(0, |whole| whole.end());
        value = value[end..].to_string();
    }
    let value = text(EDGES.replace_all(&value, ""));
    Peeled { country, country_code, value: js::trim(&SPACES.replace_all(&value, " ")).to_string() }
}

fn title_case_if_shouting(value: &str) -> String {
    let ascii = value.is_ascii();
    let letters: usize = if ascii {
        value.bytes().filter(u8::is_ascii_alphabetic).count()
    } else {
        LETTER.find_iter(value).map(|letter| js::length(letter.as_str())).sum()
    };
    if letters < 4 || value != value.to_uppercase() {
        return value.to_string();
    }
    let lower = value.to_lowercase();
    let start = if ascii { &ASCII_WORD_START } else { &WORD_START };
    text(start.replace_all(&lower, |found: &Captures<'_>| found[0].to_uppercase()))
}

fn remove_trailing_technical_tokens(value: &str) -> String {
    let mut cleaned = value.to_string();
    for _ in 0..4 {
        let next = js::trim(&TRAILING_TECHNICAL.replace(&cleaned, "")).to_string();
        if next == cleaned {
            break;
        }
        cleaned = next;
    }
    cleaned
}

/// `channelDisplayName`.
pub fn channel_display_name(raw: &str) -> String {
    let mut value = peel_prefixes(&DECORATION_MARKS.replace_all(raw, " ")).value;
    if !value.is_ascii() {
        value = text(FLAGS.replace_all(&value, " "));
        value = text(ENCLOSED_LETTERS.replace_all(&value, |found: &Captures<'_>| {
            let code = found[0].chars().next().map_or(0, |c| c as u32);
            char::from(b'A' + (code - if code < 0x1F170 { 0x1F150 } else { 0x1F170 }) as u8).to_string()
        }));
        value = text(SYMBOLS.replace_all(&value, " "));
    }
    value = text(DECORATION_MARKS.replace_all(&value, " "));
    value = text(PUNCTUATION.replace_all(&value, " "));
    value = text(CODECS.replace_all(&value, |found: &Captures<'_>| found[0].chars().filter(|c| !js::is_space(*c)).collect::<String>()));
    value = text(BRACKETS.replace_all(&value, " "));
    let value = js::trim(&SPACES.replace_all(&value, " ")).to_string();
    let mut words: Vec<&str> = value.split(' ').collect();
    let decoration = |word: &str| DECORATION_WORD.is_match(word) || COUNTRY_NAME.contains_key(word.to_uppercase().as_str());
    let mut brand = None;
    while words.len() > 1 && decoration(words[0]) {
        brand = Some(words.remove(0));
    }
    while words.len() > 1 && words.last().is_some_and(|word| decoration(word)) {
        words.pop();
    }
    // `BE: BE 1 4K`: a number alone is no name, the word before it was the brand.
    if let Some(brand) = brand {
        if words.iter().all(|word| NUMBER_WORD.is_match(word)) {
            words.insert(0, brand);
        }
    }
    let mut value = text(CHANNEL_EDGES.replace_all(&words.join(" "), ""));
    value = text(PLUS_SPACES.replace_all(&value, "+"));
    value = text(PLUS_LETTER.replace_all(&value, "+ ${1}"));
    let mut value = title_case_if_shouting(js::trim(&value));
    for (pattern, replacement) in [
        (&BEIN_SPORTS, "beIN Sports "),
        (&BEIN_NUMBER, "beIN Sports ${1}"),
        (&RMC_SPORT, "RMC Sport "),
        (&CANAL_PLUS, "Canal+"),
        (&TF1, "TF1"),
        (&M6, "M6"),
        (&BBC, "BBC"),
        (&CNN, "CNN"),
        (&TV, "TV"),
        (&BFM_TV, "BFM TV"),
        (&CNEWS, "CNEWS"),
        (&TV5_MONDE, "TV5MONDE"),
        (&NUMBERED, "${1} ${2}"),
    ] {
        value = text(pattern.replace_all(&value, replacement));
    }
    let value = js::trim(&SPACES.replace_all(&value, " ")).to_string();
    if !value.is_empty() && LETTER_OR_DIGIT.is_match(&value) { value } else { "Chaîne sans nom".into() }
}

fn trim_media_decorations(value: &str) -> String {
    let mut cleaned = value.to_string();
    for _ in 0..5 {
        let Some(captures) = MEDIA_PREFIX.captures(&cleaned) else { break };
        let token = first_group(&captures).to_uppercase();
        if !PREFIX_WORDS.contains(token.as_str()) && country_code_from_token(&token).is_none() {
            break;
        }
        let end = captures.get(0).map_or(0, |whole| whole.end());
        cleaned = cleaned[end..].to_string();
    }
    let cleaned = remove_trailing_technical_tokens(&FILE_EXTENSION.replace(&cleaned, ""));
    let cleaned = text(EDGES.replace_all(&cleaned, ""));
    js::trim(&SPACES.replace_all(&cleaned, " ")).to_string()
}

/// `mediaDisplayName`.
pub fn media_display_name(raw: &str) -> String {
    let name = title_case_if_shouting(&trim_media_decorations(&peel_prefixes(raw).value));
    if name.is_empty() { "Titre sans nom".into() } else { name }
}

/// `naturalSortKey`: accents off, lower case, numbers padded to 12 digits.
pub fn natural_sort_key(value: &str) -> String {
    let base: Cow<'_, str> = if value.is_ascii() { Cow::Borrowed(value) } else { Cow::Owned(without_marks(value).collect()) };
    let lower = base.to_lowercase();
    text(DIGITS.replace_all(&lower, |found: &Captures<'_>| format!("{:0>12}", &found[0])))
}

struct CategoryPresentation {
    country_code: Option<&'static str>,
    label: String,
    rank: u32,
}

fn category_presentation(raw: &str, kind: CategoryKind) -> CategoryPresentation {
    let cleaned = base_cleanup(raw);
    if cleaned.is_empty() || NO_CATEGORY.is_match(&cleaned) {
        return CategoryPresentation { country_code: None, label: "Sans catégorie".into(), rank: 990 };
    }
    let prefix = peel_prefixes(&cleaned);
    let country_code = prefix.country_code.or_else(|| country_code_in_text(&cleaned));
    let country = match country_code {
        Some(code) => COUNTRY_NAME.get(code).copied(),
        None => prefix.country,
    };
    let value = prefix.value;
    let rules = if kind == CategoryKind::Live { &*LIVE_RULES } else { &*MEDIA_RULES };
    let matched = rules.iter().find(|(pattern, _, _)| pattern.is_match(&value));
    let generic = match kind {
        CategoryKind::Movie if GENERIC_MOVIE.is_match(&value) => Some("Cinéma"),
        CategoryKind::Series if GENERIC_SERIES.is_match(&value) => Some("Séries"),
        _ => None,
    };
    let alias = CATEGORY_ALIAS.get(normalized_token(&value).as_str()).copied();
    let label = match matched.map(|(_, label, _)| *label).or(generic).or(alias) {
        Some(label) => label.to_string(),
        None => title_case_if_shouting(&value),
    };
    let rank = matched.map(|(_, _, rank)| *rank).unwrap_or(if generic.is_some() {
        10
    } else if OTHER_LABEL.is_match(&label) {
        990
    } else {
        900
    });
    let label = match country {
        Some(country) if label != country => format!("{label} · {country}"),
        _ => label,
    };
    CategoryPresentation { country_code, label, rank }
}

/// `categoryDisplayName`.
pub fn category_display_name(raw: &str, kind: CategoryKind) -> String {
    category_presentation(raw, kind).label
}

/// `categorySortKey`; `region` is the device's (`viewerRegion`), `None` when its locale names none.
pub fn category_sort_key(raw: &str, kind: CategoryKind, region: Option<&str>) -> String {
    let item = category_presentation(raw, kind);
    let region_rank = if item.country_code == region { 0 } else if item.country_code.is_some() { 2 } else { 1 };
    format!("{:03}:{region_rank}:{}", item.rank, natural_sort_key(&item.label))
}

fn language_tag_in_comparable(value: &str) -> Option<&'static str> {
    value.split('_').rev().find_map(|word| LANGUAGE_ALIAS.get(word).copied())
}

fn inferred_script_language(value: &str) -> Option<&'static str> {
    let has = |from: char, to: char| value.chars().any(|c| (from..=to).contains(&c));
    [
        ('\u{0530}', '\u{058F}', "hy"),
        ('\u{0600}', '\u{06FF}', "ar"),
        ('\u{0370}', '\u{03FF}', "el"),
        ('\u{3040}', '\u{30FF}', "ja"),
        ('\u{AC00}', '\u{D7AF}', "ko"),
        ('\u{4E00}', '\u{9FFF}', "zh"),
        ('\u{0400}', '\u{04FF}', "ru"),
    ]
    .into_iter()
    .find(|(from, to, _)| has(*from, *to))
    .map(|(_, _, language)| language)
}

/// Country and language of a channel from its name and category (`inferChannelMetadata` without the
/// explicit values a playlist may give).
pub fn channel_country_and_language(name: &str, category: &str) -> (Option<&'static str>, Option<&'static str>) {
    let name_token = normalized_token(name);
    let category_token = normalized_token(category);
    let category_country = flag_country_code(&base_cleanup(category)).or_else(|| country_code_in_comparable(&category_token));
    let name_country = flag_country_code(&base_cleanup(name)).or_else(|| country_code_in_comparable(&name_token));
    let algerian = ALGERIAN_CHANNEL.is_match(name).then_some("DZ");
    let country = name_country.or(algerian).or(category_country);
    let language = language_tag_in_comparable(&name_token)
        .or_else(|| language_tag_in_comparable(&category_token))
        .or_else(|| inferred_script_language(&format!("{name} {category}")));
    (country, language)
}

/// `inferChannelMetadata` with the country and language a playlist may give (`tvg-country`,
/// `tvg-language`), which come first when they name one.
pub fn channel_country_and_language_given(name: &str, category: &str, language: Option<&str>, country: Option<&str>) -> (Option<String>, Option<String>) {
    let (inferred_country, inferred_language) = channel_country_and_language(name, category);
    let country = normalize_country(country).or_else(|| inferred_country.map(str::to_string));
    let language = normalize_language(language).or_else(|| inferred_language.map(str::to_string));
    (country, language)
}

/// `normalizeLanguage`: a language alias, else a code of two or three letters, in lower case.
fn normalize_language(value: Option<&str>) -> Option<String> {
    let value = value.filter(|value| !value.is_empty())?;
    let token = normalized_token(value);
    let token = token.split('_').next().unwrap_or_default();
    LANGUAGE_ALIAS.get(token).map(|code| code.to_string()).or_else(|| {
        (matches!(token.len(), 2 | 3) && token.bytes().all(|b| b.is_ascii_uppercase())).then(|| token.to_ascii_lowercase())
    })
}

/// `normalizeCountry`: a country name or alias, else two letters, in upper case.
fn normalize_country(value: Option<&str>) -> Option<String> {
    let value = value.filter(|value| !value.is_empty())?;
    country_code_from_token(value).map(str::to_string).or_else(|| {
        let trimmed = js::trim(value);
        (trimmed.len() == 2 && trimmed.bytes().all(|b| b.is_ascii_alphabetic())).then(|| trimmed.to_ascii_uppercase())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_pattern_compiles() {
        for pattern in [&AMP, &PREFIX, &TRAILING_TECHNICAL, &CODECS, &BEIN_NUMBER, &NUMBERED, &ALGERIAN_CHANNEL, &GENERIC_MOVIE, &MEDIA_PREFIX] {
            LazyLock::force(pattern);
        }
        assert_eq!(LIVE_RULES.len(), 10);
        assert_eq!(MEDIA_RULES.len(), 12);
    }

    // Expected values from src/__tests__/channelPresentation.test.ts and the TypeScript functions.
    #[test]
    fn channel_names() {
        assert_eq!(channel_display_name("FR: TF1 HD"), "TF1");
        assert_eq!(channel_display_name("|FR| BEIN SPORTS 1 FHD"), "beIN Sports 1");
        assert_eq!(channel_display_name("AR: BEIN SPORTS 1ᴴᴰ"), "beIN Sports 1");
        assert_eq!(channel_display_name("BEIN SPORTS 2 ᵁᴴᴰ"), "beIN Sports 2");
        assert_eq!(channel_display_name("BE: BE 1 4K"), "BE 1");
        assert_eq!(channel_display_name("★★★"), "Chaîne sans nom");
        assert_eq!(channel_display_name("CANAL + SPORT"), "Canal+ Sport");
    }

    #[test]
    fn media_names_and_sort_keys() {
        assert_eq!(media_display_name("VOD | THE MATRIX (1999) [4K]"), "The Matrix (1999)");
        assert_eq!(media_display_name(""), "Titre sans nom");
        assert_eq!(natural_sort_key("Épisode 2"), "episode 000000000002");
    }

    #[test]
    fn categories() {
        assert_eq!(category_display_name("FR| SPORTS", CategoryKind::Live), "Sport · France");
        assert_eq!(category_display_name("", CategoryKind::Live), "Sans catégorie");
        assert_eq!(category_sort_key("FR| SPORTS", CategoryKind::Live, Some("FR")), "030:0:sport · france");
        assert_eq!(category_sort_key("Action", CategoryKind::Movie, None), "020:0:action");
    }

    #[test]
    fn channel_country_and_language_from_names() {
        assert_eq!(channel_country_and_language("FR: TF1 HD", "FRANCE"), (Some("FR"), Some("fr")));
        assert_eq!(channel_country_and_language("ENNAHAR TV", "NEWS"), (Some("DZ"), None));
        assert_eq!(channel_country_and_language("قناة", "Divers"), (None, Some("ar")));
    }
}
