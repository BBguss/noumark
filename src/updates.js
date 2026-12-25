// Tells the user about a newer release, if they turned that on in the settings.
// It asks GitHub for the number of the latest release and shows a link; nothing
// about the user or their documents is sent, and nothing is downloaded.

import { getVersion } from '@tauri-apps/api/app';
import { $, toast } from './dom.js';
import { prefs, store } from './prefs.js';
import { t } from './strings.js';

// The content security policy allows this address only.
const LATEST = 'https://api.github.com/repos/BBguss/noumark/releases/latest';
export const RELEASE_PAGE = 'https://github.com/BBguss/noumark/releases/latest';
const DAY = 24 * 60 * 60 * 1000;

const numbers = (version) => version.match(/^v?(\d+)\.(\d+)\.(\d+)$/)?.slice(1).map(Number);

export function isNewer(version, current) {
  const a = numbers(version);
  const b = numbers(current);
  if (!a || !b) return false;
  const i = a.findIndex((n, j) => n !== b[j]);
  return i >= 0 && a[i] > b[i];
}

async function latestVersion() {
  const reply = await fetch(LATEST, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: AbortSignal.timeout(15000) });
  if (!reply.ok) throw new Error(`GitHub answered ${reply.status}`);
  const version = numbers((await reply.json()).tag_name);
  if (!version) throw new Error('not a version number');
  return version.join('.');
}

let turn = 0;

/**
 * Asks at most once a day, and only if the user turned it on. With `now` it asks
 * right away, whatever the setting is, and also says when there is nothing new.
 */
export async function checkForUpdate({ now = false } = {}) {
  const mine = ++turn;
  const notice = $('#st-update');
  notice.hidden = true;
  if (!prefs.updates && !now) return;
  let known = store.get('update', { at: 0, version: '' });
  let failed = false;
  if (now || Math.abs(Date.now() - known.at) > DAY) {
    try {
      known = { at: Date.now(), version: await latestVersion() };
      store.set('update', known);
    } catch {
      failed = true; // tried again at the next start
    }
  }
  const found = isNewer(known.version, await getVersion());
  if (mine !== turn) return; // asked again, or turned off, in the meantime
  notice.hidden = !found;
  notice.textContent = t('update.available', { version: known.version });
  if (now && failed) toast(t('update.failed'));
  else if (now && !found) toast(t('update.none'));
}
