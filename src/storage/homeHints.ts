import { createKeyValueStore, type KeyValueStore } from '../platform/keyValue';

const PERSONALIZE_CARD_KEY = 'home.personalizeCardClosed';

let storage: KeyValueStore | null = null;
const store = () => (storage ??= createKeyValueStore('nexusplayer.home'));

/** Cards on Home the viewer closed: they do not come back after a restart or a list refresh. */
export const homeHints = {
  personalizeClosed: () => store().getBoolean(PERSONALIZE_CARD_KEY) ?? false,
  closePersonalize: () => store().set(PERSONALIZE_CARD_KEY, true),
};
