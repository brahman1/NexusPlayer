/** When a programme or a match airs, as a viewer reads it at a glance. */
const DAY_MS = 86_400_000;
const WEEKDAYS = { fr: ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'], en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] } as const;
const startOfDay = (time: number) => { const day = new Date(time); day.setHours(0, 0, 0, 0); return day.getTime(); };
const clock = (time: number) => { const date = new Date(time); return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`; };

/** `En direct` while it airs, `Terminé` once over, else its local time: today's `21:00`, `Demain 21:00`, then the weekday (`sam. 21:00`). */
export function airingLabel(startsAt: number, endsAt: number | null, now: number, language: 'fr' | 'en') {
  if (endsAt !== null && endsAt <= now) return language === 'fr' ? 'Terminé' : 'Ended';
  if (startsAt <= now && (endsAt === null || endsAt > now)) return language === 'fr' ? 'En direct' : 'Live';
  const days = Math.round((startOfDay(startsAt) - startOfDay(now)) / DAY_MS);
  const time = clock(startsAt);
  if (days === 0) return time;
  if (days === 1) return language === 'fr' ? `Demain ${time}` : `Tomorrow ${time}`;
  if (days === -1) return language === 'fr' ? `Hier ${time}` : `Yesterday ${time}`;
  return `${WEEKDAYS[language][new Date(startsAt).getDay()]} ${time}`;
}
