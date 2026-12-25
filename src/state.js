// The documents, and which of them is on screen.
//
// Every document is an object of its own, from being opened until its tab is
// closed or shows another file. `state` has the fields of the one on screen, so
// it means another document after an `await`. Work that waits for something
// takes current() first, and then reads and changes only that object.

import { noSteps } from './core/textsteps.js';

/** An empty tab. */
export const newDocument = () => ({
  path: null,
  untitled: null, // the number in "Untitled 1", for a document without a file
  draft: null, // id of the draft that keeps text safe while it isn't in the file
  source: '',
  emptied: false, // whether the user removed all text, see write()
  letGo: null, // the text of the file, once the user agreed to lose it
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

let doc = newDocument();
let changes = 0;
/** The document on screen. */
export const current = () => doc;
/** How often another document came on screen. */
export const documentChanges = () => changes;
export function setCurrent(next) {
  doc = next;
  changes++;
}

export const state = {
  // The folder in the sidebar belongs to the window.
  files: [],
  truncated: false,
  deeper: false, // whether folders far down were left out of `files`
  root: null,
  openDirs: new Set(),
  newDirs: new Set(), // folders made here that hold no Markdown file yet
};
for (const key of Object.keys(doc)) {
  Object.defineProperty(state, key, { enumerable: true, get: () => doc[key], set: (value) => (doc[key] = value) });
}

/** Whether the tab shows a document, and not the start screen. */
export const isOpen = (d = doc) => !!d.path || d.untitled !== null;

/** Changes the text on behalf of the user. */
export function setSource(next) {
  doc.source = next;
  doc.emptied = !next.trim();
}

export const sourceLines = () => state.source.split('\n');
