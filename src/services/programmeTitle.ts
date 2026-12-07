// A provider's mark in front of a guide title: `Live: Le journal de 13h`, `LIVE - Match`, `Direct : …`.
const LIVE_MARK = /^\s*(?:live|direct|en direct)\s*[:|-]\s*(?=\S)/i;

/** A guide title as the screens show it, without the provider's « Live: » mark (the screens say « En direct »). */
export function programmeTitle(title: string) {
  return title.replace(LIVE_MARK, '');
}

/** True when the provider marked the title « Live: ». */
export const markedLive = (title: string) => LIVE_MARK.test(title);
