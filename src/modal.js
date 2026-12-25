// A dialog over the document. The title bar stays free, so the window can still
// be moved. The Tab key stays inside; Esc and a press next to it close it.

import { $, borrowFocus } from './dom.js';
import './panel.css';
import './modal.css';

const STOPS = 'button:not(:disabled), input:not(:disabled), [tabindex="0"]';

/**
 * @param {string} name  class of the card
 * @param {{label: string, canClose?: () => boolean, onClose?: () => void}} o
 * @returns {{card: HTMLElement, close: () => void}}
 */
export function openModal(name, { label, canClose = () => true, onClose = () => {} }) {
  const box = document.createElement('div');
  box.className = 'modal';
  const card = document.createElement('div');
  card.className = `modal-card ${name}`;
  card.tabIndex = -1;
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-label', label);
  box.append(card);
  document.body.append(box);
  const leave = borrowFocus(card);

  const close = () => {
    if (!box.isConnected) return;
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('pointerdown', onPress, true);
    box.remove();
    onClose();
    leave();
  };
  const onKey = (e) => {
    if (!$('#ask').hidden) return; // a question on top of it
    if (e.key === 'Escape') canClose() && close();
    else if (e.key === 'Tab') {
      const all = [...card.querySelectorAll(STOPS)];
      const at = all.indexOf(document.activeElement);
      all.at(at < 0 ? (e.shiftKey ? -1 : 0) : (at + (e.shiftKey ? -1 : 1)) % all.length)?.focus();
    } else {
      // Typing and pressing buttons work; the shortcuts of the app wait.
      e.stopPropagation();
      if (e.ctrlKey && !/^[acvxyz]$/i.test(e.key)) e.preventDefault();
      return;
    }
    e.preventDefault();
    e.stopPropagation();
  };
  const onPress = (e) => {
    // A tab, or another button of the title bar, or the space around the card.
    if ((e.target === box || e.target.closest('#titlebar button, #titlebar .tab')) && canClose()) close();
  };
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('pointerdown', onPress, true);
  return { card, close };
}
