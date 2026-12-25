// Undo for changes that replace the whole text of a text field at once. The
// field's own undo steps end there, so these are kept next to it.
//
// { texts, at, typed }: the texts one after the other, the one shown last, and
// whether the field got steps of its own since.

const MOST = 10; // whole texts can be large

export const noSteps = () => ({ texts: [], at: -1 });

/** After `before` was replaced by `after`. */
export function addStep({ texts, at }, before, after) {
  const kept = texts.slice(0, at + 1);
  if (kept.at(-1) !== before) kept.push(before);
  const next = [...kept, after].slice(-MOST);
  return { texts: next, at: next.length - 1 };
}

/** Replaces the whole text of a text field. */
export function replaceText(field, text) {
  // Without the empty text in between, the browser changes the text in place
  // and its older undo steps, meant for the text before, would damage this one.
  field.value = '';
  field.value = text;
}

/**
 * Goes one step back (-1) or forward (1). Null when there is none, or when
 * `text` was edited since: then it is the turn of the field's own steps. They
 * also go first with `typed`, because the text can be the same again.
 */
export function takeStep({ texts, at }, text, by) {
  return texts[at] === text && texts[at + by] !== undefined ? { texts, at: at + by } : null;
}
