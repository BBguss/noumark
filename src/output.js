// Printing and exporting. Both are loaded when they are first used.

const load = () => import('./export.js');

export const print = () => load().then((m) => m.print());
/** @param {'pdf' | 'html'} format */
export const openExport = (format) => load().then((m) => m.openExport(format));
