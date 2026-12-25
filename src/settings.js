// Opens and closes the settings. The panel itself is loaded when it is first
// needed.

import { $ } from './dom.js';

let view = null;

/** @param {'look' | 'editing' | 'general'} [page]  otherwise the page of last time */
export async function openSettings(page) {
  view ??= await import('./settings-view.js');
  view.open(page);
}
export const closeSettings = () => view?.close();
export const toggleSettings = () => ($('#settings').hidden ? openSettings() : closeSettings());

/** Builds the panel again, in the current language. */
export const rebuildSettings = () => view?.rebuild();
/** Shows the current preferences in it. */
export const syncSettings = () => view?.sync();
