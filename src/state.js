// State of the open document. One object, shared by every module.

export const state = {
  path: null,
  source: '',
  eol: '\n',
  lastWritten: null,
  blocks: new Set(),
  toc: [],
  files: [],
  truncated: false,
  root: null,
  openDirs: new Set(),
  back: [],
  fwd: [],
  mode: 'read',
  saveTimer: null,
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
