import { localize, type AppLanguage } from '../i18n';
/** When a programme or a match airs, as a viewer reads it at a glance. */
const DAY_MS = 86_400_000;
const WEEKDAYS: Record<AppLanguage, readonly string[]> = {
  fr: ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'], en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  ar: ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'],
  es: ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'], pt: ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'],
  de: ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'], it: ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'],
  tr: ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'], nl: ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'],
  pl: ['niedz.', 'pon.', 'wt.', 'śr.', 'czw.', 'pt.', 'sob.'], ro: ['dum.', 'lun.', 'mar.', 'mie.', 'joi', 'vin.', 'sâm.'],
  el: ['Κυρ', 'Δευ', 'Τρί', 'Τετ', 'Πέμ', 'Παρ', 'Σάβ'], sq: ['Die', 'Hën', 'Mar', 'Mër', 'Enj', 'Pre', 'Sht'],
};
const startOfDay = (time: number) => { const day = new Date(time); day.setHours(0, 0, 0, 0); return day.getTime(); };
const clock = (time: number) => { const date = new Date(time); return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`; };

/** `En direct` while it airs, `Terminé` once over, else its local time: today's `21:00`, `Demain 21:00`, then the weekday (`sam. 21:00`). */
export function airingLabel(startsAt: number, endsAt: number | null, now: number, language: AppLanguage) {
  if (endsAt !== null && endsAt <= now) return localize(language, 'Terminé', 'Ended');
  if (startsAt <= now && (endsAt === null || endsAt > now)) return localize(language, 'En direct', 'Live');
  const days = Math.round((startOfDay(startsAt) - startOfDay(now)) / DAY_MS);
  const time = clock(startsAt);
  if (days === 0) return time;
  if (days === 1) return localize(language, `Demain ${time}`, `Tomorrow ${time}`);
  if (days === -1) return localize(language, `Hier ${time}`, `Yesterday ${time}`);
  return `${WEEKDAYS[language][new Date(startsAt).getDay()]} ${time}`;
}
