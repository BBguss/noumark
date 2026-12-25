# Changelog

All notable changes to this project are documented here.
The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.2.0] - 2026-12-25

### Added

- Formatting toolbar in reading mode. Select text, including text inside table cells, to apply bold, italic, strikethrough, inline code, links, images, headings, quotes and bullet lists, or to insert and delete table rows and columns. The Markdown source is rewritten in place.
- Undo and redo (`Ctrl+Z` / `Ctrl+Y`) for every edit made from reading mode.
- The interface is available in Bahasa Indonesia as well as English (**Settings → Language**).
- Tabs. The first file keeps the plain title; tabs appear from the second one on. A click opens a file in the current tab, `Ctrl+click` or the middle button in a new one. `Ctrl+Tab`, `Ctrl+W` and `Ctrl+Shift+T` switch, close and reopen, and the tabs of the last time come back.
- New files (`Ctrl+N`) and **Save as** (`Ctrl+Shift+S`). Text that has no file yet is kept as a draft and is back the next time, also after a crash.
- A File menu on the logo in the title bar.
- GitHub callouts: `[!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]` and `[!CAUTION]`.
- Wiki links: `[[Page]]`, `[[Page#Heading]]` and `[[Page|text]]` open the page with that name anywhere in the folder.
- Every save keeps a version of the document on your computer: 50 for each file and for 30 days, unless you change that in the settings, and 200 MB at most.
- A Recent section in the sidebar and on the start screen: pinned files on top, the others by day, with actions to pin, remove and clear. Files that are gone are marked and can be looked for. The command palette lists recent files first.
- The files in the sidebar have a menu: new file, new folder, rename (`F2`) and move to the Recycle Bin (`Del`). Folders can be renamed too. When a new name would break links, Noumark offers to update them, and it says so when it couldn't look at every file.
- Search in the whole folder (`Ctrl+Shift+F`), in the sidebar. A click on a result opens the file at that line.
- Links, in the sidebar: which files link to the open one, and every link in the folder that leads nowhere. A missing page can be created from there. If the folder is too large to check completely, a note says so.
- Find in the source editor: matches are marked in the Markdown, with or without case. Replace one or all of them (Ctrl+H); a version of the text is kept before "Replace all", and Ctrl+Z takes it back.
- Type / in the source editor to insert headings, lists, notes, tables, diagrams and more, and [[ to link to another page.
- Paste an address over selected text to make a link, copied cells to make a table, and formatted text to get Markdown. Ctrl+Shift+V pastes only the text.
- Paste or drop pictures into the source editor: they are stored in "assets" next to the document and linked.
- **Settings → Updates** can tell you about new versions. It is off by default, asks GitHub once a day for the number of the latest release, and only shows a link.
- Tables can be changed in reading mode: a button beside the table, or Enter when it has the focus, opens tools to add, move and delete rows and columns, to align and to sort.
- Pictures and diagrams open in a viewer with zoom, and can be copied or saved as PNG; diagrams and SVG pictures also as SVG.
- Links to pages that don't exist yet are marked, and a click creates the page.
- The table of contents in a document can be brought up to date from the command palette.
- Version history: File menu, tab menu, file menu and command palette. It lists the stored versions of a file, shows what is different from the current text, and brings one back. The text from before is kept too.
- Ctrl+S keeps a version of its own, instead of one that is joined with the next automatic saves.
- Print, and export as PDF or as one HTML file: File menu and command palette. The dialog has the paper, margins, page numbers, a list of contents and a small preview.

### Changed

- Double-clicking a word now selects it and shows the toolbar. A block's Markdown opens from the toolbar's **Edit Markdown** button, or by double-clicking a code block, diagram or formula.
- "Editing" and "Saved" moved from the title bar to the status bar.
- Files opened from Explorer or dropped on the window open in a tab of their own; several files can be dropped or picked at once.
- Small text has more contrast in all light themes.
- Spelling is checked while editing.
- The settings have three pages: Look, Editing and General. New in them: spelling, the folder for pasted pictures, how many versions are kept and for how long, deleting all versions, and looking for a new version right now.
- The question about a file that another program changed explains each choice and can show the differences. The text you don't choose stays in the version history, and the question says so if that isn't possible.

### Security

- Links in a document no longer start programs, scripts or shortcuts; these are shown in their folder instead.
- Documents can no longer reach other computers through network paths in links or images, also not through a symbolic link.
- Inline styles and forms in a document's HTML are removed, and it can't look like or open parts of the app.

### Fixed

- A change made by another program while you edit is no longer overwritten. Changes in different places are merged; if both changed the same lines, Noumark asks whether to keep yours, use the version on disk, or save yours as a copy.
- What you do while a slow drive still reads or writes stays with the right document: closing or switching a tab, opening another file or renaming one no longer mixes up the texts of two files or empties one. A question about a document is about that one, also when another is on screen by then. A drive that doesn't answer while a file is read only holds up its own tab, also when the app starts or closes.
- A file never loses all of its text by itself. If a tab is empty and you didn't delete the text there, Noumark asks before it saves; if you did, the text goes into the version history first, unless that is switched off. Noumark also asks if the text can't be kept there, for example because it is larger than 5 MB.
- When a save fails, the status bar keeps saying so and Noumark tries again, instead of reporting "Saved". Another file only opens once your text is safe or you chose to discard it.
- Saving keeps the file's encoding (UTF-8 with or without BOM, UTF-16, Windows-1252), every line ending, and its attributes. A crash, a full disk or a failing drive during a save no longer leaves half a file. If the new text could be written somewhere but not to the file itself, the message says where it is. Files that aren't text, or are damaged, open read-only.
- Closing the window with `Alt+F4` or from the taskbar saves your last changes first, like the close button. If they can't be saved, the window stays open and asks.
- Headings with names such as "Settings", "TOC" or "Toast" no longer break the panels of the app.
- Links to headings work the way they do on GitHub, also for headings with `_`, `&` or emoji, and a link to a heading that doesn't exist says so.
- Links and images that start with `/` are looked up from the repository root, and `<picture>`/`srcset` images are shown, following the light or dark theme.
- Better access with the keyboard and a screen reader: the file list, the command palette, settings and find have names, roles and arrow keys, the focus is visible and returns to where it was, and closed panels are skipped. The side panels can be resized and the formatting toolbar can be used without a mouse, and after a search `Esc` leaves the match selected. Grey and accent-coloured text is darker (lighter in dark themes) so that it is easier to read, and so are the colours of code in the light themes. The Windows setting for less motion is followed.
- The formatting toolbar and double-click editing also work inside HTML such as `<div align="center">` or `<details>`, in text with formulas, footnotes or comments, and on blocks of HTML. Editing a list no longer swallows the blank lines after it.
- Typing with the preview open redraws only the parts that changed, so diagrams and images no longer flicker, and a slow preview no longer slows down typing. Files that are too large to format are shown as plain text.
- File names in a text, such as `README.md` or `setup.py`, are no longer turned into links to web sites. `https://…`, `www.…` and mail addresses still are.
- Ticking a task in the preview while the source editor is open no longer gets lost or undoes what you typed, and undo in reading mode treats an editor session as one step instead of skipping over it.
- `Ctrl+S` also saves the block you are editing.
- The file sidebar no longer keeps scanning very large folders, and it notices files that were added, renamed or deleted (when you return to the window, or with `F5`).
- The window can be dragged, and maximized with a double-click, by any empty part of the title bar, not only by its middle.

## [0.1.0] - 2026-10-21

First public release.

### Added

- Read-first Markdown view with an outline and scrollspy, reading progress, word count and reading time.
- Block editing: double-click any top-level block to edit its Markdown in place.
- Split source editor (`Ctrl+E`) with a live preview and debounced autosave that preserves CRLF/LF line endings.
- Interactive task-list checkboxes that write back to the file.
- Live reload when the file changes on disk; changed blocks are highlighted.
- Browser-style navigation between linked Markdown files with Back/Forward.
- File sidebar for the current folder or Git repository, with a filter.
- Command palette (`Ctrl+K`) for files, headings (`#`) and commands (`>`).
- Settings panel (`Ctrl+,`):
  - 4 light and 5 dark theme presets.
  - 7 accent colours plus a custom colour.
  - Sans, Serif and Mono reading fonts.
  - Adjustable text size and line height.
- Adjustable content width (Narrow, Comfort, Wide, Full or a custom pixel value).
- Wide tables, code and diagrams can expand into free space.
- Resizable sidebar and outline.
- Find in document, focus mode and zoom.
- GFM tables, footnotes, front matter, syntax highlighting, Mermaid diagrams and KaTeX math.
- Single-instance app with per-user NSIS installer and `.md`/`.markdown`/`.mdown`/`.mkd` file associations.
- Remembers window size and position, and paints its first frame in the theme colour.

[Unreleased]: https://github.com/BBguss/noumark/compare/v0.2.0...HEAD
[0.2.0]: https://github.com/BBguss/noumark/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/BBguss/noumark/releases/tag/v0.1.0
