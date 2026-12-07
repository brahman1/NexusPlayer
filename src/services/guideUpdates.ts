type Listener = () => void;

const listeners = new Set<Listener>();
let loading = false;

/**
 * The guide changes while the screens that show it are open: a provider's guide takes minutes to
 * download. They hear of its first programmes, of its progress now and then, and of its end.
 */
export function subscribeGuideUpdates(listener: Listener) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function notifyGuideUpdated() {
  for (const listener of [...listeners]) listener();
}

/** True while a guide is being downloaded. */
export const guideLoading = () => loading;

export function setGuideLoading(value: boolean) {
  if (loading === value) return;
  loading = value;
  notifyGuideUpdated();
}
