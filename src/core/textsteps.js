// Undo for changes that replace the whole text of a text field at once. The
// field forgets its own undo steps then, so these are kept next to it.
//
// { texts, at }: the texts one after the other, and the one shown last.

const MOST = 10; // whole texts can be large

export const noSteps = () => ({ texts: [], at: -1 });

/** After `before` was replaced by `after`. */
export function addStep({ texts, at }, before, after) {
  const kept = texts.slice(0, at + 1);
  if (kept.at(-1) !== before) kept.push(before);
  const next = [...kept, after].slice(-MOST);
  return { texts: next, at: next.length - 1 };
}

/**
 * Goes one step back (-1) or forward (1). Null when there is none, or when
 * `text` was edited since: then it is the turn of the field's own steps.
 */
export function takeStep({ texts, at }, text, by) {
  return texts[at] === text && texts[at + by] !== undefined ? { texts, at: at + by } : null;
}
