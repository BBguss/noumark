// The helpers of the source editor, in one piece that is loaded when it is
// first used.

import { closeInsert } from './insert.js';
import { closeHint } from './paste.js';

export { dropPictures } from './paste.js';

/** Closes what floats over the text, for example because another tab is shown. */
export function closeFloats() {
  closeInsert();
  closeHint();
}
