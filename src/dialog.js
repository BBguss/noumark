// A small question over the document. The title bar stays free, so the window
// can still be moved.

import { $ } from './dom.js';
import { t } from './strings.js';

let queue = Promise.resolve();

/**
 * Asks the user to choose. Resolves to the id of the chosen button, or to null
 * for "decide later" (Esc), or whatever `later` calls it.
 * @param {{title: string, text: string, buttons: [id: string, label: string][], later?: string}} question
 */
export const ask = (question) => inTurn(() => show(question));

/** One question at a time. `open` shows it and resolves to the answer. */
export function inTurn(open) {
  queue = queue.then(open, open);
  return queue;
}

function show({ title, text, buttons, later = t('ask.later') }) {
  const box = $('#ask');
  const card = box.querySelector('.ask-card');
  $('#ask-title').textContent = title;
  $('#ask-text').textContent = text;
  const actions = box.querySelector('.ask-actions');
  actions.replaceChildren(
    ...[['', later], ...buttons].map(([id, label]) => {
      const b = document.createElement('button');
      b.className = id ? 'btn' : 'btn quiet';
      b.dataset.choice = id;
      b.textContent = label;
      return b;
    }),
  );
  const before = document.activeElement;
  box.hidden = false;
  // Not on a button: the question can appear while the user is typing, and a
  // stray Enter or space must not answer it.
  card.focus();

  return new Promise((resolve) => {
    const done = (choice) => {
      box.hidden = true;
      box.removeEventListener('click', onClick);
      document.removeEventListener('keydown', onKey, true);
      before?.focus?.();
      resolve(choice);
    };
    const onClick = (e) => {
      const b = e.target.closest('[data-choice]');
      if (b) done(b.dataset.choice || null);
    };
    const onKey = (e) => {
      e.stopPropagation();
      if (e.key === 'Escape') done(null);
      else if (e.key === 'Tab') {
        const all = [...actions.children];
        const i = all.indexOf(document.activeElement);
        const next = e.shiftKey ? (i <= 0 ? all.length - 1 : i - 1) : (i + 1) % all.length;
        all[next].focus();
      } else if (pressesButton(e)) return;
      e.preventDefault();
    };
    // Keys that press the focused button keep working.
    const pressesButton = (e) => (e.key === 'Enter' || e.key === ' ') && !!e.target.closest?.('[data-choice]');
    box.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey, true);
  });
}
