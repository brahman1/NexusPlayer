import { localize, type AppLanguage } from '../i18n';
import { channelDisplayName, localizePresentationName } from './channelPresentation';
import type { Channel, EpgProgramme } from '../types/domain';

export function livePlayerTitle(channel: Pick<Channel, 'name' | 'tvgName'>, language: AppLanguage) {
  const clean = channelDisplayName(channel.name);
  const genericHeading = (name: string) => /^(?:generales?|general|generalistes?|generalist|channels?|chaines?|live|direct|sports?|news|information)$/i.test(name.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(?:HD|FHD|UHD|4K|8K|SD)\b/gi, '').replace(/[^\p{L}\d]+/gu, ' ').trim());
  // Some providers put playable promo/separator rows in the channel table.
  // Do not invent a station identity from a heading such as #### Général HD/4K ####.
  const generic = genericHeading(clean);
  if (generic && /[#═─★]{2,}/u.test(channel.name) || clean === 'Chaîne sans nom') {
    const tvg = channel.tvgName ? channelDisplayName(channel.tvgName) : null;
    if (tvg && tvg !== clean && tvg !== 'Chaîne sans nom' && !genericHeading(tvg)) return localizePresentationName(tvg, language);
    return localize(language, 'Chaîne en direct', 'Live channel');
  }
  return localizePresentationName(clean, language);
}

export function liveProgrammeState(programmes: EpgProgramme[], at = Date.now()) {
  const valid = programmes.filter((item) => Number.isFinite(Date.parse(item.startsAt)) && Date.parse(item.endsAt) > Date.parse(item.startsAt))
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  const current = valid.find((item) => Date.parse(item.startsAt) <= at && Date.parse(item.endsAt) > at) ?? null;
  const next = valid.find((item) => Date.parse(item.startsAt) > at) ?? null;
  const progress = current ? Math.max(0, Math.min(1, (at - Date.parse(current.startsAt)) / (Date.parse(current.endsAt) - Date.parse(current.startsAt)))) : 0;
  return { current, next, progress };
}
