// Lists of rows. The Tab key stops at one row; the arrow keys go to the others.

const keyOf = (row) => row.dataset.id ?? `${row.dataset.path}|${row.dataset.line ?? ''}`;

function setStop(rows, row) {
  for (const r of rows) r.tabIndex = r === row ? 0 : -1;
}

/** Puts new rows into the list. The focus stays on the same row, or at its place if it is gone. */
export function fillRows(list, selector, html) {
  const old = [...list.querySelectorAll(selector)];
  const at = old.indexOf(document.activeElement);
  const stop = old.find((r) => r.tabIndex === 0);
  list.innerHTML = html;
  const rows = [...list.querySelectorAll(selector)];
  if (!rows.length) return;
  const same = stop && rows.find((r) => keyOf(r) === keyOf(stop));
  const row = same ?? rows[Math.max(0, Math.min(at, rows.length - 1))];
  setStop(rows, row);
  if (at >= 0) row.focus({ preventScroll: true });
}

/** @param {(row: Element) => void} [remove]  what the Delete key does */
export function rowKeys(list, selector, remove) {
  list.addEventListener('keydown', (e) => {
    const row = e.target.closest(selector);
    if (row !== e.target || e.ctrlKey || e.altKey || e.metaKey) return;
    const rows = [...list.querySelectorAll(selector)];
    const at = rows.indexOf(row);
    if (e.key === 'Enter' || e.key === ' ') row.click();
    else if (e.key === 'Delete' && remove) remove(row);
    else {
      const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[e.key];
      if (to === undefined) return;
      if (rows[to]) {
        setStop(rows, rows[to]);
        rows[to].focus();
      }
    }
    e.preventDefault();
  });
}
