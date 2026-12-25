// Dates and times in lists, in the language of the interface.

import { groupLabel } from './core/recents.js';
import { prefs } from './prefs.js';
import { t } from './strings.js';

const MIN = 60_000;

const format = (at, options) => new Intl.DateTimeFormat(prefs.lang === 'id' ? 'id-ID' : 'en-GB', options).format(at);

function startOfDay(back = 0) {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - back).getTime();
}

export const clock = (at) => format(at, { hour: '2-digit', minute: '2-digit' });

/** 'today', 'yesterday' or 'earlier'. */
export const dayOf = (at) => (at >= startOfDay() ? 'today' : at >= startOfDay(1) ? 'yesterday' : 'earlier');

export function dayName(at) {
  const day = dayOf(at);
  if (day !== 'earlier') return groupLabel(day);
  const thisYear = new Date(at).getFullYear() === new Date().getFullYear();
  return format(at, { day: 'numeric', month: 'long', ...(!thisYear && { year: 'numeric' }) });
}

/** As short as possible: "5 min", "3 h", the time for yesterday, then the date. */
export function shortTime(at) {
  if (!at) return '';
  const day = dayOf(at);
  if (day === 'yesterday') return clock(at);
  if (day === 'earlier') return format(at, { day: 'numeric', month: 'short' });
  const min = Math.floor((Date.now() - at) / MIN);
  if (min < 1) return t('time.now');
  return min < 60 ? t('time.min', { n: min }) : t('time.hours', { n: Math.floor(min / 60) });
}
