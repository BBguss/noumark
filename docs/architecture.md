# Architecture

Noumark is deliberately small. There are two moving parts:

```mermaid
flowchart LR
  subgraph core ["Rust core · src-tauri/src/main.rs"]
    SI[single instance] --> Q[pending-file queue]
    FS[file commands<br/>read · write · list · resolve]
    W[notify watcher]
    WS[window state]
  end
  subgraph web ["WebView2 frontend · src/"]
    M[main.js + modules<br/>UI & state]
    MD[md.js<br/>markdown-it pipeline]
    T[theme.js<br/>presets]
  end
  Q -- "take_pending / open-file" --> M
  M -- invoke --> FS
  W -- "file-changed" --> M
  M --> MD
  M --> T
  M -- "set_background" --> WS
```

## Rust core (`src-tauri/src/main.rs`)

The core owns everything that touches the operating system. Logic that needs no window lives in its own crate, `src-tauri/core` (`noumark-core`), which has the Rust tests and doesn't depend on Tauri.

| Concern | How it works |
|---|---|
| **Single instance** | `tauri-plugin-single-instance` forwards the arguments of a second launch to the running app. The path is sent to the frontend as an `open-file` event. If the frontend isn't ready yet, the path is queued instead. |
| **Startup queue** | Files opened while the app is still starting are kept in `AppState.pending`. The frontend calls `take_pending` once its listeners are registered. After that, paths are emitted directly. No file is lost, however early it arrives. In the page every one of them gets its tab at once, before any is read (`openTabs()` in `tabs.js`); only the last is shown, so a drive that doesn't answer holds up nothing else. |
| **Window visibility** | The window is created hidden and shown from Rust when WebView2 finishes loading the page (`on_page_load`). It doesn't depend on frontend JavaScript succeeding. A watchdog thread shows it after 6 s as a last resort. |
| **Window state** | Size, position, maximised state and the theme's background colour are saved to `%APPDATA%\<identifier>\window.json` on close. They're applied to the window *configuration before the window is created*, so the first frame already has the right size and colour, with no resize or white flash. Off-screen positions are corrected. |
| **File I/O** | Commands that touch files are `async`, so they run on a worker thread and never block the window's message loop. |
| **Reading and saving** | `read_document` returns the text with its encoding, a *stamp* of the exact content, and whether the file is read-only (the attribute, or because it can't be decoded without loss). `save_document` takes the stamp the edit is based on. If the file has changed since, it writes nothing and returns `conflict` with the version on disk; a deleted file gives `missing`. The new content goes to a temporary file that then replaces the old one with `ReplaceFileW`, which keeps attributes and permissions. The file itself is only written to when it can't be replaced, or when its folder takes no new files; the complete text is then in the temporary file or in `drafts\copies\`. After an error that copy stays, and the error is `kept:<path>` with the reason on the next line. Any other error, such as a full disk, leaves the file alone. See `core/src/document.rs` and `text.rs`. |
| **Watching** | `watch_file` watches the file's *parent directory* (non-recursive) and filters by name. Editors that save by writing a temp file and renaming it are still detected. |
| **Links** | `resolve_link` says what a link leads to: `markdown`, `open` (a safe document or media type, or a folder), `reveal` (anything else), `network` or `missing`. The rules are in `core/src/links.rs`. `open_path` checks them again before it hands a path to Explorer, and `open_external` only takes web and mail addresses. |
| **Images** | Local images come from the `docimg:` scheme, which serves image types only and never touches a network path the user didn't open a document from. |

### `src-tauri/core` and `commands.rs`

`src/commands.rs` has the commands for drafts, versions, folder work, links and pictures. Each one is a thin wrapper around a module of the core crate:

| Module | What it does |
|---|---|
| `drafts.rs` | Text of unsaved documents, one file per draft, written so that a crash leaves the old draft or the new one. A damaged draft is skipped, never deleted. |
| `history.rs` | A version of a document for every save, in the app data folder. Autosaves within 2 minutes become one version. Limits: 30 days and 50 versions (both are settings; 0 versions stores no new ones), 5 MB per version, 20 MB per document, 200 MB in total. `history_save` says what became of each text (`kept`, `off` or `tooLarge`), so that the page promises nothing that isn't there. The first version of a file, and any version another program wrote, is kept as an original. |
| `markdown.rs` | Finds links, wiki links and headings without rendering, and skips code. |
| `index.rs`, `check.rs` | Which page links to which, resolving `[[page]]`, updating links after a rename; broken links and missing images. |
| `search.rs`, `walk.rs`, `jobs.rs` | Text search and checks over a folder. They have a budget, skip binary files and stop when a newer job of the same kind starts. Results go to the frontend file by file through a channel. |
| `files.rs`, `assets.rs` | Creating and renaming files and folders, recycling files; pictures saved in a folder next to a document, `assets/` unless the setting says otherwise. |
| `probe.rs` | Which of the recent files are still there. A drive that doesn't answer in 1.5 seconds counts as unknown and is not asked again until it does. |
| `../src/pdf.rs` | Not in the core crate: writes the page as a PDF with WebView2's print engine. The file gets its name in a second step, `finish_pdf`, once the page knows that no other document came on screen meanwhile; otherwise it is deleted. |
| `error.rs` | Errors are short codes. `errorText()` in `src/core/api.js` turns them into text in the chosen language. |

## Frontend (`src/`)

Plain ES modules bundled by Vite, with no UI framework, to keep startup fast and the code easy to follow.

### `md.js`: the rendering pipeline

`render(source)` returns `{ html, toc, words }`:

1. **markdown-it** parses the source with footnotes, KaTeX math (`markdown-it-texmath`) and highlight.js.
2. A custom core rule adds `data-src="start:end"` (source line range) to every top-level block, also inside an HTML wrapper such as `<div align="center">`, and to complete blocks of HTML. Formulas and footnote marks carry their source in `data-raw`, so `srcmap.js` can map the text around them. This mapping powers block editing and change highlighting. It also gives headings stable ids for the outline, and turns `[ ]` / `[x]` into checkboxes that carry their source line.
3. Front matter is rendered as a metadata card. Its lines are blanked rather than removed, so line numbers stay aligned with the file.
4. The HTML is sanitised with **DOMPurify** before it reaches the DOM. Hooks rewrite local image addresses, drop inline styles, and remove `data-*` attributes that the pipeline didn't write itself, so HTML in a document can't pose as an editable block. Of class names only a short list stays (`LOOKS` in `md.js`: what the pipeline and its plugins write), so it can't look like a part of the app either. A plugin that writes a new class has to add it there. Ids and anchor names get the prefix `user-content-`, so a heading can't take the id of a part of the app.

Mermaid is imported lazily, only when a document contains a diagram.

`render.js` then compares the new blocks with those on the page and replaces only the ones that look different; for the rest it updates the line numbers. Drawn diagrams, highlighted code and formulas are remembered, and the pause before the preview follows typing grows with the time a render takes.

### Modules: UI and state

`main.js` only wires events to modules and starts the app. Each concern has its own file:

| Module | Concern |
|---|---|
| `state.js`, `prefs.js` | The open document's state; preferences and recent files |
| `document.js`, `files.js` | Opening, saving, reloading; the open dialog and recent files |
| `tabs.js`, `tabbar.js` | Open documents, session and drafts; the row of tabs and the File menu |
| `lines.js`, `dialog.js`, `conflict.js`* | Comparing and merging text, line endings; asking the user a question; which version to keep |
| `render.js`, `outline.js` | Putting the document on screen; outline, progress, focus mode |
| `editing.js`, `format.js`, `srcmap.js` | Block editor, tasks, undo; the formatting toolbar; mapping rendered text back to source |
| `layout.js`, `settings.js`, `settings-view.js`* | Modes, theme, zoom and widths; the settings panel |
| `sidebar.js`, `tree.js`, `recent.js`, `rows.js`, `side-search.js`*, `side-links.js`*, `hits.js`* | The sidebar: files, recent files, search in the folder, links |
| `fileops.js`, `menu.js` | Creating, renaming and recycling files; menus |
| `palette.js`, `find.js`, `source-marks.js`, `navigation.js`, `welcome.js` | Command palette, find and replace, history and links, start screen |
| `source.js`*, `insert.js`*, `paste.js`*, `float.js`*, `caret.js`, `place.js` | Help in the source editor: the `/` and `[[` menus, smart paste, pictures |
| `handles.js`, `table-tools.js`*, `viewer.js`*, `wikimarks.js` | The buttons beside tables and pictures and what they open; marks on links to missing pages |
| `history.js`, `history-view.js`* | Version history |
| `output.js`, `export.js`*, `modal.js`* | Printing and the export dialog |
| `updates.js` | The opt-in check for a newer release |
| `dom.js`, `paths.js` | Shared element handles and small helpers |
| `strings.js` | All interface text, in English and Indonesian; `t('key')` in code, `data-i18n*` attributes in markup |
| `core/` | Logic without a screen, see below |

Modules with a * are loaded when they are first used, together with their own style sheet (`panel.css` is what the settings and the dialogs share). What opens with a key press and has to take the next key at once, such as the palette and find, is part of the start bundle.

`src/core/` holds logic that never looks for elements of the app by itself: it gets text or an element and returns data, so it can be tested alone.

| Module | Concern |
|---|---|
| `api.js` | The commands of the Rust core as functions; error texts |
| `documents.js`, `drafts.js`, `recents.js`, `saveas.js` | Open documents and their order, keeping unsaved text safe, recent and pinned files, saving under a name |
| `textsteps.js` | Undo steps for changes of the whole text in the source editor, which the text field itself can't undo |
| `findreplace.js`, `tables.js`, `smart-paste.js`, `insert-menu.js`, `toc.js`, `images.js` | Editing Markdown source: each takes the text and a position, and returns the new text |
| `callouts.js`, `wikilinks.js` | Plugins for markdown-it |
| `diff.js`, `viewer.js`, `diagrams.js` | Rows of a comparison; zooming a picture; diagrams as SVG and PNG |
| `contents.js`, `export-html.js`, `print.js`, `print.css` | A list of contents; the document as one HTML file, on paper and as PDF |

- **State** has one object for every document: its path, source text, line-ending style, history stacks, mode and so on, from being opened until its tab is closed or shows another file. `current()` is the one on screen, and `state` forwards to its fields. After an `await` that can be another document, so work that waits takes `current()` first and then reads and changes only that object; it touches the page only while that document is still on screen. Preferences are a separate object persisted to `localStorage` under the `noumark.` prefix.
- **Block editing** replaces one rendered block with a textarea that holds `lines[start:end]`. When you commit, it splices the edited lines back into the source, saves and re-renders.
- **Saving** is debounced (600 ms in the source editor, immediate for block edits and checkboxes). Every line keeps its own line ending. `document.js` runs one save at a time. On a `conflict` it merges both sets of changes line by line (`merge3` in `lines.js`); if they touch the same or neighbouring lines, it asks. A merge waits until an open block editor is closed, because the block is found by its line numbers. When a save fails, the text stays in memory, the status bar says so, and saving is tried again. An empty text only replaces one that isn't when the user removed it in that tab (`emptied`, set by `setSource()`), and then a version is kept first; otherwise it asks.
- **Live reload** compares the file on disk with the version last read or written. With unsaved edits, the next save merges the two. Undo steps are carried over to the new version. Blocks whose text changed get a `flash` class.
- **Layout.** CSS grid with `--side-w`, `--content-w` and `--toc-w` custom properties. `fitWide()` measures tables, code blocks and diagrams that overflow the text column and widens them, centred on the column, up to the visible width. It runs again on resize through a `ResizeObserver`.

### `theme.js` and `style.css`: theming

A theme preset defines eight base colours. `applyPalette()` writes them as CSS custom properties on `:root`. Every other colour (borders, hovers, panels, accent tints, glows) is derived in `style.css` with `color-mix()`, so presets and custom accent colours always produce a coherent palette. Two are computed in `theme.js`, because they depend on contrast: `--accent-text` for text and `--accent-fill` behind white text. The window background colour is also sent to Rust (`set_background`), so the next launch paints the native window in the theme colour before the page loads.

## Security boundaries

See [SECURITY.md](../SECURITY.md#security-model). In short, rendered HTML is sanitised, the CSP forbids inline scripts, IPC is limited to the listed commands and capabilities, and external opening is allow-listed.

## Performance notes

- No bundled browser engine: WebView2 is shared with the OS.
- The Rust release profile uses LTO, `opt-level = "s"`, `panic = "abort"` and symbol stripping.
- The first document renders before the sidebar is populated. The folder scan runs in the background (`loadTree`), and it skips `node_modules`, `target`, `dist` and similar folders. It goes through nearby folders first and stops at 3,000 files, 150,000 folder entries, a depth of 6 or 5 seconds; a newer scan cancels an older one. The list is refreshed with `F5` and when the window gets the focus back.
- Mermaid (the largest dependency) is code-split and loaded only when needed, and so are the screens marked with * above.
- A file that is opened by a double-click is read and shown before the tabs of the last time and the sidebar are looked at. Only the list of drafts comes first, because unsaved text of that file has to be shown instead.
