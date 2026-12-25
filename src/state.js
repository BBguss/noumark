// State of the open document. One object, shared by every module.
//
// Every tab has its own set of document fields; those of the tab on screen are
// in `state`, the others wait in tabs.js.

import { noSteps } from './core/textsteps.js';

/** The document fields of an empty tab. */
export const newDocument = () => ({
  path: null,
  untitled: null, // the number in "Untitled 1", for a document without a file
  draft: null, // id of the draft that keeps text safe while it isn't in the file
  source: '',
  // The version on disk that this app last read or wrote: its text, line
  // endings (see splitEol), encoding and stamp, and why it can't be written.
  lastWritten: '',
  eols: '\n',
  encoding: 'utf-8',
  stamp: null,
  readOnly: null,
  docRoot: null, // where "/…" links and images start
  toc: [],
  back: [],
  fwd: [],
  mode: 'read',
  // Where the page and the cursor in the editor were when another tab was shown.
  scroll: 0,
  caret: null,
  rendered: null, // the source the page shows
  sessionStart: null, // the source when the editor was opened
  saveTimer: null,
  saveError: null,
  paused: false, // autosave waits for a decision of the user
  blockEdit: null,
  pendingReload: false,
  undo: [],
  redo: [],
  steps: noSteps(), // for the source editor, see changeSource()
});

export const state = {
  ...newDocument(),
  // The folder in the sidebar belongs to the window.
  files: [],
  truncated: false,
  deeper: false, // whether folders far down were left out of `files`
  root: null,
  openDirs: new Set(),
  newDirs: new Set(), // folders made here that hold no Markdown file yet
};

/** Whether the tab shows a document, and not the start screen. */
export const isOpen = () => !!state.path || state.untitled !== null;

export const sourceLines = () => state.source.split('\n');
