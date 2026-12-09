/**
 * Matches as IPTV providers name them. Besides the guide of sports channels, providers sell "event"
 * channels whose name is the match itself, with its state and time, refreshed with the playlist:
 *   `Live | PSG vs. OM | Ligue 1 | 2026-12-06 | 20:45 (GMT) | 8K EXCLUSIVE | FR: SOCCER PPV 22`
 *   `ENDED | DING JUNHUI - WU YIZE | Thu 03 Dec 14:00 CET (FR) | 8K EXCLUSIVE | FR: MAX PPV 1`
 *   `Tennis: Yu Jun Lin vs Kokona Ishii @ Sep 6 17:00 PM :MAX FR  31`
 *   `NO EVENT STREAMING NOW - | 8K EXCLUSIVE | FR: DAZN PPV 48` (an empty slot)
 * and replays dated like `Auxerre - PSG 06.12`. Times written with a time zone (or a country) are
 * exact; others are approximate, only good enough to tell an old event from a coming one.
 */
import type { GuideSlot } from '../repositories/LiveProgrammeRepository';
import { titleKey } from '../repositories/searchIndex';
import { prefixLanguage } from './channelPresentation';
import { classifyContentText } from './contentTaxonomy';
import { teamKey } from './sportTeams';
import type { LiveStation } from './liveCatalog';

export type SportEventStatus = 'empty' | 'ended' | 'live' | 'next' | null;
export type SportEvent = {
  /** The match or event, without state, time and channel tags. */
  title: string;
  /** The competition when the name gives it apart (`Ligue 1`). */
  competition: string | null;
  status: SportEventStatus;
  /** When it starts (or was played, for a replay), in ms; `exact` when the time zone is known. */
  at: number | null;
  exact: boolean;
  /** The provider's channel the event is on, when the name gives it (`SOCCER PPV 22`). */
  channel: string | null;
};

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const ZONES: Readonly<Record<string, number>> = {
  GMT: 0, UTC: 0, WET: 0, WEST: 60, BST: 60, CET: 60, CEST: 120, EET: 120, EEST: 180, MSK: 180,
  EST: -300, EDT: -240, CST: -360, CDT: -300, MST: -420, MDT: -360, PST: -480, PDT: -420, AEST: 600, AEDT: 660,
};
const CENTRAL_EUROPE = new Set(['FR', 'NO', 'DK', 'SE', 'DE', 'ES', 'IT', 'NL', 'BE', 'CH', 'AT', 'PL']);

/** Last Sunday of a month, or the n-th Sunday when `nth` is given, at `hour` UTC. */
function sunday(year: number, month: number, hour: number, nth?: number) {
  if (nth) { const first = new Date(Date.UTC(year, month, 1)).getUTCDay(); return Date.UTC(year, month, 1 + ((7 - first) % 7) + (nth - 1) * 7, hour); }
  const last = new Date(Date.UTC(year, month + 1, 0));
  return Date.UTC(year, month, last.getUTCDate() - last.getUTCDay(), hour);
}
/** Minutes from UTC for a country's local time at `utc` (summer time included), or null when unknown. */
function countryOffset(country: string, utc: number) {
  const year = new Date(utc).getUTCFullYear();
  const europeanSummer = utc >= sunday(year, 2, 1) && utc < sunday(year, 9, 1);
  if (CENTRAL_EUROPE.has(country)) return europeanSummer ? 120 : 60;
  if (country === 'FI') return europeanSummer ? 180 : 120;
  if (country === 'UK' || country === 'GB' || country === 'PT') return europeanSummer ? 60 : 0;
  if (country === 'US' || country === 'USA' || country === 'CA') return utc >= sunday(year, 2, 7, 2) && utc < sunday(year, 10, 6, 1) ? -240 : -300;
  return null;
}
/** The year that puts a day and month written without one closest to now. */
function closestYear(month: number, day: number, hour: number, minute: number, now: number) {
  const year = new Date(now).getUTCFullYear();
  return [year - 1, year, year + 1].reduce((best, candidate) =>
    Math.abs(Date.UTC(candidate, month, day, hour, minute) - now) < Math.abs(Date.UTC(best, month, day, hour, minute) - now) ? candidate : best);
}
const hours24 = (hour: number, meridiem: string | undefined) => {
  if (!meridiem || hour > 12) return hour;
  const pm = meridiem.toUpperCase() === 'PM';
  return hour === 12 ? (pm ? 12 : 0) : pm ? hour + 12 : hour;
};
const month = (name: string) => MONTHS.indexOf(name.slice(0, 3).toUpperCase());

const STATUS = /^\s*(ENDED|END|FINISHED|LIVE|NEXT|UPCOMING)\s*\|/i;
const EMPTY = /\bNO\s+EVENTS?\b|^\W*$/i;
const WEEKDAY_TIME = /(?:MON|TUE|WED|THU|FRI|SAT|SUN)\w*\s+(\d{1,2})\s+(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\w*\s+(\d{1,2}):(\d{2})(?:\s*([AP]M))?(?:\s+([A-Z]{2,5})\b)?/i;
const DAY_FIRST_TIME = /\b(\d{2})-(\d{2})-(\d{4})\s*\|\s*(\d{1,2}):(\d{2})\s*\(([A-Z]{2,5})\)/i;
const YEAR_FIRST_TIME = /\b(\d{4})-(\d{2})-(\d{2})\s*\|\s*(\d{1,2}):(\d{2})\s*\(([A-Z]{2,5})\)/i;
const AT_TIME = /\s@\s*(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\w*\s+(\d{1,2})\s+(\d{1,2}):(\d{2})\s*([AP]M)?\s*:(.*)$/i;
const STAMP = /\((\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})(?::\d{2})?\)/;
const REPLAY_DATE = /\s(\d{1,2})[./](\d{1,2})(?:[./](\d{4}|\d{2}))?\s*$/;
/** Parts of a `|` name that are not the event: quality and offer tags, `all`, the provider's slot number (`US (ESPN+ 001)`). */
const TAG = /^(?:ALL|\d+K)$|\bEXCLUSIVE\b|^(?:[A-Z]{2}\s*)?(?:\([^)]*\)\s*)+\d*$/i;

/** Separators of two sides: `A vs B`, `A v B`, `A - B`, `A / B`, `A @ B`, `A at B`. */
const SIDE_SPLIT = /\s+(?:VS\.?|V\.?|-|–|—|\/|@|AT)\s+/i;
/** `vs`, `v`, `@` and `at` join two sides of any length; `-` and `/` also join a show and its part. */
const LONG_SIDES = /\s+(?:VS\.?|V\.?|@|AT)\s+/i;
const SHORT_SIDES = /\s+(?:-|–|—|\/)\s+/;
/** A numbered part of a show or a season (`Week 14`, `Journée 14`), never a side. */
const NUMBERED = /^(?:WEEK|SEMAINE|JOURN[EÉ]E|ROUND|DAY|JOUR|MATCHDAY|GAME|[EÉ]PISODE|PART|PARTIE|SAISON|SEASON)\s*\d+$|^\d+$/iu;
const shortSide = (side: string) => side.length <= 30 && side.split(/\s+/).length <= 4;
/** Competitions whose events have no two sides: a race, a fight night, a tennis session. */
const SOLO = new Set(['formula-1', 'motogp', 'ufc', 'atp', 'wta']);
/** What makes such a title an event rather than a programme about it (`Image du jour : Formule 1`). */
const SOLO_EVENT = /\b(?:GRAND\s+PRIX|GP|COURSE|RACE|QUALIF\w*|ESSAIS?|PRACTICE|SPRINT|FIGHT\s+NIGHT|MAIN\s+CARD|PRELIMS?|FINALE?S?|\d{2,3})\b/iu;

/** The two sides a match title names (`Auxerre - PSG 06.12` → `Auxerre`, `PSG`), or none. */
export function matchSides(title: string): string[] {
  const parts = title.replace(REPLAY_DATE, '').split(SIDE_SPLIT).map((part) => part.trim()).filter(Boolean);
  return parts.length === 2 ? parts : [];
}

// An event over, as providers mark it: `ENDED | …`, `END | …`, or `ENDED …` / `FINISHED …` with a time written
// `09 00 EST` (no colon). `END` alone needs the bar: « End TV » stays a channel.
const OVER = /^\s*(?:(?:ENDED|END|FINISHED)\s*\||(?:ENDED|FINISHED)\s)/i;

/** Cheap check before reading a name: event names carry a `|`, an `@` or a time, or say the event is over. */
export const mayBeSportEvent = (name: string) => /[|@]|\d:\d\d|\d[./]\d{1,2}\s*$/.test(name) || OVER.test(name);

/** A provider's slot with nothing on, or an event over: never offered as something to watch. */
export const isDeadSportEvent = (name: string) => mayBeSportEvent(name) && (EMPTY.test(name) || OVER.test(name));

/**
 * True when a title names two sides (`PSG - OM`, `Lens / Monaco`, `Lakers vs Celtics`), or a race, a fight or
 * a tennis session (`Formule 1 : Grand Prix d’Abu Dhabi`, `UFC 310`). A programme about a competition
 * (`La Premier League sur Canal+`) or a show and its part (`RedZone - Week 14`) is not a match.
 */
export function isMatchTitle(title: string) {
  // `Ligue 1 : Lens / Monaco`: the sides come after the competition.
  const text = title.replace(/^[^:]{1,40}:\s*/, '').replace(REPLAY_DATE, '').trim();
  const sides = (split: RegExp) => {
    const parts = text.split(split).map((part) => part.trim());
    return parts.length === 2 && parts.every((part) => part && !NUMBERED.test(part)) ? parts : null;
  };
  if (sides(LONG_SIDES) || sides(SHORT_SIDES)?.every(shortSide)) return true;
  const competition = classifyContentText(title).competition;
  return competition !== null && SOLO.has(competition) && SOLO_EVENT.test(text);
}

/** Reads an event channel name, a guide title or a replay title. */
export function readSportEvent(name: string, now: number): SportEvent {
  const text = name.normalize('NFKC').trim();
  const statusWord = STATUS.exec(text)?.[1]?.toUpperCase();
  const status: SportEventStatus = EMPTY.test(text) ? 'empty'
    : statusWord === 'ENDED' || statusWord === 'END' || statusWord === 'FINISHED' ? 'ended'
    : statusWord === 'LIVE' ? 'live' : statusWord === 'NEXT' || statusWord === 'UPCOMING' ? 'next' : null;
  let at: number | null = null, exact = false;
  let match: RegExpExecArray | null;
  if ((match = WEEKDAY_TIME.exec(text))) {
    const [, day, monthName, hour, minute, meridiem, zone] = match;
    const h = hours24(Number(hour), meridiem), m = month(monthName!), offset = zone ? ZONES[zone.toUpperCase()] : undefined;
    const local = Date.UTC(closestYear(m, Number(day), h, Number(minute), now), m, Number(day), h, Number(minute));
    at = local - (offset ?? 0) * MINUTE_MS; exact = offset !== undefined;
  } else if ((match = DAY_FIRST_TIME.exec(text)) || (match = YEAR_FIRST_TIME.exec(text))) {
    const dayFirst = match[1]!.length === 2;
    const [year, monthNumber, day] = dayFirst ? [match[3], match[2], match[1]] : [match[1], match[2], match[3]];
    const offset = ZONES[match[6]!.toUpperCase()];
    at = Date.UTC(Number(year), Number(monthNumber) - 1, Number(day), Number(match[4]), Number(match[5])) - (offset ?? 0) * MINUTE_MS;
    exact = offset !== undefined;
  } else if ((match = AT_TIME.exec(text))) {
    const [, monthName, day, hour, minute, meridiem, trailer] = match;
    const h = hours24(Number(hour), meridiem), m = month(monthName!);
    const local = Date.UTC(closestYear(m, Number(day), h, Number(minute), now), m, Number(day), h, Number(minute));
    const country = /\b(FR|NO|DK|SE|FI|DE|ES|IT|NL|BE|CH|AT|PL|PT|UK|GB|USA|US|CA)\b/.exec(trailer!.toUpperCase())?.[1];
    const offset = country ? countryOffset(country, local) : null;
    at = local - (offset ?? 0) * MINUTE_MS; exact = offset !== null;
  } else if ((match = STAMP.exec(text))) {
    at = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]));
  } else if ((match = REPLAY_DATE.exec(text))) {
    const day = Number(match[1]), monthIndex = Number(match[2]) - 1, written = match[3];
    if (day >= 1 && day <= 31 && monthIndex >= 0 && monthIndex <= 11) {
      const year = new Date(now).getUTCFullYear();
      // A replay was played already: the year written (`01.10.25`), else this year, or last year for a later date.
      at = written ? Date.UTC(written.length === 2 ? 2000 + Number(written) : Number(written), monthIndex, day)
        : Date.UTC(Date.UTC(year, monthIndex, day) > now + HOUR_MS * 24 ? year - 1 : year, monthIndex, day);
    }
  }
  // The title: the parts of a `|` name that are not a state, a time or a channel tag; before `@` otherwise.
  let title = text, competition: string | null = null, channel: string | null = null;
  if (text.includes('|')) {
    const parts = text.split('|').map((part) => part.trim()).filter(Boolean);
    if (statusWord) parts.shift();
    // The channel's own tag comes last (`FR: SOCCER PPV 22`).
    if (parts.length > 1 && /^[A-Z]{2,3}:\s/.test(parts[parts.length - 1]!)) channel = parts.pop()!.replace(/^[A-Z]{2,3}:\s*/, '');
    const kept = parts.filter((part) => !TAG.test(part) && !WEEKDAY_TIME.test(part) && !/^\d{1,2}:\d{2}\b|^\d{2,4}-\d{2}-\d{2,4}$/.test(part))
      .map((part) => part.replace(STAMP, '').trim()).filter(Boolean);
    title = kept[0] ?? text;
    competition = kept[1] && kept[1] !== title ? kept[1] : null;
  } else if (AT_TIME.test(text)) {
    title = text.slice(0, text.search(AT_TIME)).trim();
    channel = AT_TIME.exec(text)![6]!.trim().replace(/\s{2,}/g, ' ') || null;
  } else if (STAMP.test(text)) title = text.replace(STAMP, '').trim();
  return { title: title.replace(/\s{2,}/g, ' '), competition, status, at, exact, channel };
}

/** How long a match is taken to last when only its start is known. */
export const EVENT_MS = 3 * HOUR_MS;
export type SportTiming = 'empty' | 'over' | 'live' | 'upcoming' | 'unknown';

/**
 * Where an event stands at `now`. A time with its zone decides; a time without one may be off by
 * half a day, so only its state word (`Live`, `Next`) says it is on, and only a day later that it is over.
 */
export function sportTiming(event: SportEvent, now: number): SportTiming {
  if (event.status === 'empty') return 'empty';
  if (event.status === 'ended') return 'over';
  if (event.at !== null && event.exact) return now >= event.at + EVENT_MS ? 'over' : event.at <= now ? 'live' : 'upcoming';
  if (event.at !== null && now >= event.at + EVENT_MS + 14 * HOUR_MS) return 'over';
  return event.status === 'live' ? 'live' : event.status === 'next' ? 'upcoming' : 'unknown';
}

export type SportEventStation = { station: LiveStation; event: SportEvent };

/** The provider's event channels among the stations (the name gives a state or a time), read once per catalog. */
export function sportEventStations(stations: readonly LiveStation[], now: number): SportEventStation[] {
  const found: SportEventStation[] = [];
  for (const station of stations) {
    const name = station.variants[0]?.name ?? station.name;
    if (!mayBeSportEvent(name)) continue;
    // Most are slots over or empty: their first words say so, no need to read the rest.
    if (isDeadSportEvent(name)) {
      found.push({ station, event: { title: name, competition: null, status: EMPTY.test(name) ? 'empty' : 'ended', at: null, exact: false, channel: null } });
      continue;
    }
    const event = readSportEvent(name, now);
    if (event.status !== null || (event.at !== null && !REPLAY_DATE.test(name))) found.push({ station, event });
  }
  return found;
}

/**
 * The same, a slice at a time between frames: a catalog has tens of thousands of names, too many to read
 * at once on a TV without freezing the screen. `null` when `active` turns false meanwhile.
 */
export async function sportEventStationsInSlices(stations: readonly LiveStation[], now: number, active: () => boolean = () => true, slice = 1500): Promise<SportEventStation[] | null> {
  const found: SportEventStation[] = [];
  for (let start = 0; start < stations.length; start += slice) {
    if (!active()) return null;
    found.push(...sportEventStations(stations.slice(start, start + slice), now));
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  return active() ? found : null;
}

/** An event channel's name with nothing to watch at `now` (an empty slot, an event over): hidden from lists and search. */
export function isDeadEventName(name: string, now: number) {
  if (!mayBeSportEvent(name)) return false;
  if (isDeadSportEvent(name)) return true;
  const timing = sportTiming(readSportEvent(name, now), now);
  return timing === 'empty' || timing === 'over';
}

/**
 * A zapping list without the event channels that have nothing to watch at `now`, as the Live lists and search
 * already hide them. The channel playing stays, so zapping still starts from it.
 */
export function withoutDeadEvents(stations: LiveStation[], keepId: string | null, now: number) {
  // The provider's own names: the station's is cleaned for display and loses the `|` an event name is told by.
  const dead = (station: LiveStation) => station.variants.length > 0 && station.variants.every((variant) => isDeadEventName(variant.name, now));
  const kept = stations.filter((station) => station.id === keepId || !dead(station));
  return kept.length === stations.length ? stations : kept;
}

/** Event channels with nothing to watch at `now`: an empty slot, or an event over. */
export function deadEventStations(events: readonly SportEventStation[], now: number) {
  return new Set(events.filter(({ event }) => { const timing = sportTiming(event, now); return timing === 'empty' || timing === 'over'; }).map(({ station }) => station.id));
}

/** One channel showing a match: its language when known (`AR`, `FR`) and its own name (`beIN Sports 1`, `SOCCER PPV 22`). */
export type MatchVersion = { station: LiveStation; language: string | null; channel: string };
/**
 * A match as the home screen and « Matchs du jour » offer it: what, when, and every channel showing it, in
 * the viewer's languages first. `station` is the one a press opens: the first version.
 */
export type SportMatch = { key: string; title: string; detail: string | null; startsAt: number; endsAt: number | null; live: boolean; station: LiveStation; versions: MatchVersion[] };
const SIDE_WORDS = new Set(['vs', 'v', 'at']);
/** `Ligue 1 : PSG - OM` → `PSG - OM`; a guide title may name the sport, then the competition. */
const withoutCompetition = (title: string) => title.replace(/^(?:[^:|]{1,40}:\s*){1,2}/, '').trim();
/** The same match from the guide and from an event channel: `Ligue 1 : PSG - OM` and `PSG vs. OM`. */
const matchKey = (title: string) => titleKey(withoutCompetition(title)).split(' ').filter((word) => word && !SIDE_WORDS.has(word)).join(' ');
/**
 * The two teams a title names, as keys from the list of teams, in a fixed order: `PSG vs. OM`,
 * `Marseille - Paris SG` and `باريس سان جيرمان - مرسيليا` give the same. Null without two sides.
 */
export function matchTeams(title: string) {
  const sides = matchSides(withoutCompetition(title));
  return sides.length === 2 ? sides.map(teamKey).sort().join(' | ') : null;
}
/** Two names of one match start at most this far apart (a guide slot opens before kick-off). */
export const SAME_MATCH_MS = 30 * MINUTE_MS;
/** The country tag ending an event name (`… | FR: SOCCER PPV 22`), read for the language of the channel. */
const CHANNEL_TAG = /\|\s*([A-Z]{2,3}):\s*[^|]*$/;

function versionOf(station: LiveStation, channel: string | null): MatchVersion {
  const name = station.variants[0]?.name ?? station.name;
  const tag = CHANNEL_TAG.exec(name)?.[1];
  const language = station.variants.find((variant) => variant.language)?.language ?? (tag ? prefixLanguage(`${tag}:`) : null);
  return { station, language, channel: channel ?? station.name };
}

/** The versions in the viewer's languages first (in their order), then the others by language, unknown last. */
export function orderVersions(versions: readonly MatchVersion[], languages: readonly string[]) {
  const rank = (version: MatchVersion) => { const at = languages.indexOf(version.language ?? ''); return at >= 0 ? at : version.language ? languages.length : languages.length + 1; };
  return [...versions].sort((a, b) => rank(a) - rank(b) || (a.language ?? '').localeCompare(b.language ?? '') || a.channel.localeCompare(b.channel));
}

/**
 * Matches on air now and in the next `hours`, from two sources: the provider's event channels and the
 * guide of sports channels (titles naming two sides or a competition). Every match is kept, whatever its
 * country: one card per match, its channels in every language behind it. The same match is told by its
 * two teams (the list of teams reads names in several languages) within half an hour, else by its title.
 * An event channel counts only when its time is sure: a `Live` written without one may date from the
 * last synchronization, hours ago. Live first, then those the viewer can follow in their languages, then by time.
 */
export function tonightMatches(events: readonly SportEventStation[], sports: readonly LiveStation[], schedule: ReadonlyMap<string, readonly GuideSlot[]>,
  now: number, languages: readonly string[], size = 18, hours = 12): SportMatch[] {
  const horizon = now + hours * HOUR_MS;
  type Found = { key: string; title: string; detail: string | null; startsAt: number; endsAt: number; live: boolean; version: MatchVersion; slot?: true };
  const found: Found[] = [];
  for (const { station, event } of events) {
    if (event.at === null || !event.exact) continue;
    // A dated slot of the provider is not always a match: `RedZone - Week 14`.
    if (!isMatchTitle(event.competition ? `${event.competition} : ${event.title}` : event.title)) continue;
    const timing = sportTiming(event, now);
    if (timing !== 'live' && !(timing === 'upcoming' && event.at <= horizon)) continue;
    found.push({ key: `event:${station.id}`, title: event.title, detail: event.competition, startsAt: event.at, endsAt: event.at + EVENT_MS, live: timing === 'live', version: versionOf(station, event.channel) });
  }
  for (const station of sports) {
    for (const slot of schedule.get(station.id) ?? []) {
      const startsAt = Date.parse(slot.startsAt), endsAt = Date.parse(slot.endsAt);
      if (!(endsAt > now) || startsAt > horizon || !isMatchTitle(slot.title)) continue;
      const competition = slot.title.includes(':') ? slot.title.slice(0, slot.title.lastIndexOf(':')).trim() || null : null;
      found.push({ key: `guide:${station.id}:${slot.startsAt}`, title: withoutCompetition(slot.title) || slot.title, detail: competition, startsAt, endsAt, live: startsAt <= now, version: versionOf(station, null), slot: true });
    }
  }
  found.sort((a, b) => Number(b.live) - Number(a.live) || a.startsAt - b.startsAt);
  type Group = SportMatch & { teams: string | null; words: string; slots: [number, number][] };
  const groups: Group[] = [];
  // Close in time: kick-offs half an hour apart at most, or one inside a guide slot of the other (a slot
  // opens with the build-up, an hour before at times).
  const near = (group: Group, item: Found) => Math.abs(group.startsAt - item.startsAt) <= SAME_MATCH_MS
    || group.slots.some(([start, end]) => item.startsAt >= start && item.startsAt < end)
    || (item.slot === true && group.startsAt >= item.startsAt && group.startsAt < item.endsAt);
  for (const item of found) {
    const teams = matchTeams(item.title), words = matchKey(item.title);
    const group = groups.find((candidate) => near(candidate, item) && (teams && candidate.teams ? teams === candidate.teams : words === candidate.words))
      // Without two sides to compare, the same words are the same match, whatever the time written.
      ?? (teams ? undefined : groups.find((candidate) => candidate.words === words));
    if (!group) {
      groups.push({ key: item.key, title: item.title, detail: item.detail, startsAt: item.startsAt, endsAt: item.endsAt, live: item.live, station: item.version.station, versions: [item.version], teams, words, slots: item.slot ? [[item.startsAt, item.endsAt]] : [] });
      continue;
    }
    if (item.slot) group.slots.push([item.startsAt, item.endsAt]);
    if (!group.versions.some((version) => version.station.id === item.version.station.id)) group.versions.push(item.version);
    group.live ||= item.live;
    group.detail ??= item.detail;
  }
  const speaks = (match: SportMatch) => match.versions.some((version) => version.language && languages.includes(version.language));
  return groups.map((group): SportMatch => {
    const versions = orderVersions(group.versions, languages);
    return { key: group.key, title: group.title, detail: group.detail, startsAt: group.startsAt, endsAt: group.endsAt, live: group.live, versions, station: versions[0]!.station };
  }).sort((a, b) => Number(b.live) - Number(a.live) || Number(speaks(b)) - Number(speaks(a)) || a.startsAt - b.startsAt).slice(0, size);
}
