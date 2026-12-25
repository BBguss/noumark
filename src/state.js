// State of the open document. One object, shared by every module.

export const state = {
  path: null,
  source: '',
  // The version on disk that this app last read or wrote: its text, line
  // endings (see splitEol), encoding and stamp, and why it can't be written.
  lastWritten: null,
  eols: '\n',
  encoding: 'utf-8',
  stamp: null,
  readOnly: null,
  docRoot: null, // where "/…" links and images start
  blocks: new Set(),
  toc: [],
  files: [],
  truncated: false,
  root: null,
  openDirs: new Set(),
  back: [],
  fwd: [],
  mode: 'read',
  rendered: null, // the source the page shows
  sessionStart: null, // the source when the editor was opened
  saveTimer: null,
  saveError: null,
  paused: false, // autosave waits for a decision of the user
  blockEdit: null,
  pendingReload: false,
  undo: [],
  redo: [],
};

export const sourceLines = () => state.source.split('\n');

export function blockText(el, lines) {
  const [a, b] = el.dataset.src.split(':').map(Number);
  return lines.slice(a, b).join('\n');
}
