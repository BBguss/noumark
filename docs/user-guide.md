# User guide

This guide walks through everything Noumark does, in the order you're likely to need it.
For a compact list of keys, see [keyboard-shortcuts.md](keyboard-shortcuts.md).

- [Opening files](#opening-files)
- [Reading](#reading)
- [Editing](#editing)
- [Tables, pictures and diagrams](#tables-pictures-and-diagrams)
- [Navigating between documents](#navigating-between-documents)
- [The command palette](#the-command-palette)
- [Finding text](#finding-text)
- [Version history](#version-history)
- [Printing and exporting](#printing-and-exporting)
- [Customising the look](#customising-the-look)
- [Supported Markdown](#supported-markdown)
- [Where Noumark stores its data](#where-noumark-stores-its-data)

## Opening files

There are several ways to open a document:

- **Double-click** a `.md`, `.markdown`, `.mdown` or `.mkd` file in File Explorer, once Noumark is the default app (see below).
- **Drag and drop** one or more files onto the window.
- Press <kbd>Ctrl</kbd>+<kbd>O</kbd> or click **Open file** on the start screen.
- Pick a file from **Recent**, in the sidebar or on the start screen.
- Run `noumark.exe path\to\file.md` from a terminal.

Noumark runs as a **single instance**. Opening another file while it's running shows that file in a tab of the existing window instead of starting a second copy.

### Tabs

With one file open, the title bar shows its name. From the second file on, it shows tabs.

- A click on a file in the sidebar, or on a link, opens it in the current tab. <kbd>Ctrl</kbd>+click or the middle mouse button opens it in a new one. Files from File Explorer always get their own tab.
- <kbd>Ctrl</kbd>+<kbd>Tab</kbd> goes to the next tab, <kbd>Ctrl</kbd>+<kbd>W</kbd> closes the current one and <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>T</kbd> brings back the last one you closed.
- Right-click a tab for more, such as closing the other tabs. Tabs that don't fit are in the menu at the end of the row.
- The tabs of the last time come back when you start Noumark.

### New files and the File menu

The logo in the title bar opens the **File menu**. <kbd>Ctrl</kbd>+<kbd>N</kbd> starts a new document and <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd> saves the current one under another name. A document without a file is kept as a draft: you can close Noumark and find the text back the next time.

### Making Noumark the default Markdown app

The installer registers Noumark for Markdown files. For your safety, Windows still asks you to confirm the default app once:

1. Right-click any `.md` file and choose **Open with**, then **Choose another app**.
2. Select **Noumark**, then click **Always**.

The **Set as default** button on the start screen, and the palette command *Set Noumark as default Markdown app*, open the matching page in Windows Settings.

## Reading

When a document opens, you see:

- **The title bar**, with the File menu, and the file name or the tabs. Drag any empty part of it to move the window.
- **The files sidebar** on the left (<kbd>Ctrl</kbd>+<kbd>B</kbd>). It lists every Markdown file in the document's Git repository. If the file isn't in a repository, it lists the files in the document's folder. Type in the filter box to narrow the list. See [The sidebar](#the-sidebar). With the keyboard, <kbd>Tab</kbd> into it and use the arrow keys and <kbd>Enter</kbd>.
- **The outline** on the right (<kbd>Ctrl</kbd>+<kbd>\\</kbd>). It lists the document's headings and highlights the one you're reading. Click a heading to jump to it.
- **The reading progress bar**, a thin line under the title bar.
- **The status bar**, with the file path, whether the text is saved (*Editing…*, *Saved*, *Save failed*, *Read-only*), word count, reading time, zoom, content width and mode.

### The sidebar

Three buttons at its top switch between **Files**, **Search** and **Links**.

- **Recent** is above the files: pinned files first, then those of today, yesterday and earlier. Right-click one to pin it, to remove it from the list or to show it in its folder. A file that is gone is marked.
- **Files** have a menu too: right-click one to rename it (<kbd>F2</kbd>), to move it to the Recycle Bin (<kbd>Del</kbd>), or to make a new file or folder. If a new name would break links in other files, Noumark offers to change those links as well. It also tells you before the rename if it couldn't look at every file.
- **Search** (<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd>) looks through the text of every Markdown file in the folder. A click on a result opens the file at that line.
- **Links** shows which files link to the open one, and every link in the folder that leads nowhere. A note says so if the folder is too large to check everything.

### Live reload

Noumark watches the open file. When another program changes it, such as `git pull`, a code generator, an AI agent or another editor, the document re-renders in place. The blocks that changed briefly glow so you can see what's new. Your scroll position is kept.

If you're in the middle of editing a block when the file changes, Noumark waits until you finish, so your edit is never overwritten.

### Focus mode

Press <kbd>Ctrl</kbd>+<kbd>.</kbd> to hide the side panels and title bar controls and dim everything except the block in the middle of the screen. Press <kbd>Esc</kbd> to leave focus mode.

### Zoom

<kbd>Ctrl</kbd>+<kbd>+</kbd> / <kbd>Ctrl</kbd>+<kbd>-</kbd>, or <kbd>Ctrl</kbd>+mouse wheel, zooms the document between 60% and 200%. <kbd>Ctrl</kbd>+<kbd>0</kbd> resets it. Zoom scales the text and the content width together, so line lengths stay comfortable.

## Editing

Noumark saves automatically, and the file keeps its encoding and line endings. If a save fails, for example because another program locks the file, the status bar says *Save failed*, your text stays open and Noumark tries again. The file keeps its old content. When you delete all of the text, the last version goes into the [version history](#version-history) before the empty file is saved, unless the history is switched off. If it can't be kept there, for example because it is larger than 5 MB, Noumark asks first. If Noumark could store the new text next to it or in its own folder, the message says where.

If another program changes the file while you edit it, Noumark merges both sets of changes. When both changed the same lines, it asks what to do: keep yours, use the version on disk, or save yours as a copy. It can show the differences, and says whether the text you don't choose stays in the [version history](#version-history). <kbd>Esc</kbd> postpones the decision; nothing is written until you press <kbd>Ctrl</kbd>+<kbd>S</kbd> and choose.

Files with the read-only attribute, and files that are damaged or aren't text, can be read but not edited. Very large files (more than 4 million characters) are shown as plain text.

### Formatting toolbar

Select some text while reading (drag across it, or double-click a word) and a small toolbar appears above it. It edits the Markdown for you, so the rendered document stays readable. It works everywhere text appears, including inside table cells.

| Button | What it does |
|---|---|
| **Bold** · *Italic* · ~~Strike~~ · `Code` | Wraps the selection in `**` · `*` · `~~` · `` ` ``. Click again to remove the formatting. <kbd>Ctrl</kbd>+<kbd>B</kbd> / <kbd>Ctrl</kbd>+<kbd>I</kbd> work while the toolbar is showing. |
| Link | Type or paste a URL and press <kbd>Enter</kbd>. On an existing link, it lets you change the URL or remove the link. |
| Heading | Turns the paragraph into Heading 1–3, or back into normal text. |
| Quote · List | Turns the block into a blockquote or a bullet list, or back. |
| Image | Replaces the selection with an image. The selected text becomes its alt text. Paste a URL, or choose a file. Local files are linked with a path relative to the document. |
| Table | Outside a table, inserts a new 3-column table below the block. Inside a table, it inserts or deletes rows and columns. |
| Edit Markdown | Opens the block's Markdown source (see below). |

Without a mouse: find the text with <kbd>Ctrl</kbd>+<kbd>F</kbd> and press <kbd>Esc</kbd>, which leaves the match selected. <kbd>Shift</kbd>+arrow keys change the selection and show the toolbar, <kbd>Tab</kbd> goes to it, the arrow keys move along its buttons, and <kbd>Esc</kbd> goes back to the text.

Every change is saved straight away. <kbd>Ctrl</kbd>+<kbd>Z</kbd> undoes it and <kbd>Ctrl</kbd>+<kbd>Y</kbd> redoes it.

### Block editing

To edit a block's Markdown directly, click **Edit Markdown** on the toolbar. You can also double-click a code block, diagram, formula, image or block of HTML. Only that block turns into an editor showing its Markdown source.

- <kbd>Ctrl</kbd>+<kbd>Enter</kbd> saves the block and renders it again.
- <kbd>Esc</kbd> discards your changes to the block.
- Clicking elsewhere also saves the block.
- <kbd>Tab</kbd> inserts two spaces.

This is the fastest way to fix a typo or update a table without losing your place.

### Source editor

Press <kbd>Ctrl</kbd>+<kbd>E</kbd> (or the pencil button) to open the full source in a split view, with the rendered document beside it. The preview updates as you type, and the file is saved 0.6 s after you stop typing.

- <kbd>Ctrl</kbd>+<kbd>B</kbd> / <kbd>Ctrl</kbd>+<kbd>I</kbd> wraps the selection in `**bold**` / `*italic*`.
- <kbd>Ctrl</kbd>+<kbd>S</kbd> saves immediately and keeps a version of its own. You rarely need it.
- <kbd>Ctrl</kbd>+<kbd>E</kbd> returns to reading.
- Type **/** at the start of a line or after a space to insert a heading, list, table, note, diagram and more. Type **[[** to link to another page.
- **Paste** an address over selected text to make a link, cells from a spreadsheet to make a table, or formatted text to get Markdown. <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>V</kbd> pastes only the text.
- **Paste or drop a picture** and Noumark saves it in the folder `assets` next to the document and links it. The settings have another folder, if you prefer.
- Spelling is checked with the languages of Windows. You can turn this off in the settings.

### Task lists

Click a checkbox in a task list (`- [ ]` / `- [x]`) to toggle it. The change is written straight to the file.

## Tables, pictures and diagrams

While reading, a small button appears beside a table, picture or diagram when the mouse is over it. With the keyboard, <kbd>Tab</kbd> to it and press <kbd>Enter</kbd>.

**Tables.** The table tools add, move, delete and align rows and columns, and sort by a column. Click a cell, or use the arrow keys, to choose the row and column. <kbd>Esc</kbd> closes the tools.

**Pictures and diagrams** open in a viewer. Zoom with the mouse wheel or <kbd></kbd>+<kbd></kbd> / <kbd>-</kbd>, drag to move, press <kbd>0</kbd> to fit the window and <kbd>Esc</kbd> to close. The viewer can copy a picture or save it as PNG, and diagrams as SVG too.

## Navigating between documents

Links behave like a browser:

| Link | What happens |
|---|---|
| `[Setup](./setup.md)` | Opens `setup.md` in the current tab; with <kbd>Ctrl</kbd> or the middle mouse button in a new one |
| `[Install](./setup.md#install)` | Opens it and scrolls to the *Install* heading |
| `[Top](#introduction)` | Scrolls within the current document |
| `[License](/LICENSE.md)` | A leading `/` starts at the repository root, like on GitHub |
| `[[Setup]]`, `[[Setup#Install\|how to install]]` | Opens the page with that name, wherever it is in the folder. If several pages have it, one next to the document comes first. A page that doesn't exist yet is marked; a click creates it |
| `[Setup](./setup)` (no extension) | Opens `setup.md` if it exists |
| `https://…`, `mailto:` | Opens in your default browser or mail app |
| `./diagram.pdf`, other documents, images, audio, video and folders | Opens with the default app |
| Programs, scripts, shortcuts and unknown file types | Shown in their folder, never started |
| `\\server\share\…` (another computer) | Not opened, unless the current document is on that same share |

Go **back** and **forward** with <kbd>Alt</kbd>+<kbd>←</kbd> / <kbd>Alt</kbd>+<kbd>→</kbd>, the arrow buttons in the title bar, or the side buttons on your mouse. Each document remembers its scroll position.

## The command palette

<kbd>Ctrl</kbd>+<kbd>K</kbd> (or <kbd>Ctrl</kbd>+<kbd>P</kbd>) opens the palette. It uses fuzzy matching, so `instgd` finds `install-guide.md`.

| Type | To search |
|---|---|
| *(anything)* | Recent files, the files in the sidebar, then matching headings and commands |
| `#` … | Headings in the current document |
| `>` … | Commands, such as themes, fonts, widths, panels and *Reveal in File Explorer* |

<kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>K</kbd> opens the palette directly in command mode.
Use <kbd>↑</kbd>/<kbd>↓</kbd> to move, <kbd>Enter</kbd> to run and <kbd>Esc</kbd> to close.

## Finding text

<kbd>Ctrl</kbd>+<kbd>F</kbd> opens the find bar. If you've selected some text, it's used as the search term. Every match is highlighted.
<kbd>Enter</kbd> / <kbd>Shift</kbd>+<kbd>Enter</kbd> jumps to the next / previous match, and <kbd>Esc</kbd> closes the bar. The **Aa** button makes capitals count.

<kbd>Ctrl</kbd>+<kbd>H</kbd> opens the source editor and a second row to **replace** one match or all of them. Noumark keeps a version of the text before it replaces all, and <kbd>Ctrl</kbd>+<kbd>Z</kbd> takes the replacement back.

To search in every file of the folder, press <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd>.

## Version history

Noumark keeps a version of a document every time it saves it, on your computer only. Open **Version history** from the File menu, the menu of a tab or file, or the command palette. The list takes the place of the outline. Choose a version to see what is different from the current text, or the whole text of that version, and **Restore** to bring it back. The text from before stays in the list as well, and <kbd>Ctrl</kbd>+<kbd>Z</kbd> brings it back.

Automatic saves within two minutes count as one version; <kbd>Ctrl</kbd>+<kbd>S</kbd> always makes its own. Noumark keeps 50 versions of each file for 30 days, and 200 MB in total. You can change the first two, turn it off or delete all versions in the settings. A text of more than 5 MB, or one without a file, gets no versions. Noumark tells you when something you do relies on a version that couldn't be kept.

## Printing and exporting

The File menu has **Print**, **Export as PDF** and **Export as HTML**. The export dialog lets you choose the paper, margins, page numbers and a list of contents, and shows roughly what the first page looks like. A PDF always has light colours. An HTML file contains everything it needs, so you can send it to someone; you can also leave the pictures as links.

## Customising the look

Open **Settings** with <kbd>Ctrl</kbd>+<kbd>,</kbd> or the sliders button in the title bar. You can choose:

- the mode (Auto follows Windows, or always Light / Dark),
- a light theme and a dark theme,
- an accent colour or any custom colour,
- the reading font, text size and line height,
- the content width, and whether wide tables and code may use the free space beside the text.

Drag the inner edge of the sidebar or outline to resize it, and double-click the edge to reset it. With the keyboard, go to the edge with <kbd>Tab</kbd> and use the arrow keys; <kbd>Enter</kbd> resets it.

These are on the page **Look**. The page **Editing** has spelling, the folder for pasted pictures, and how many versions are kept. The page **General** has:

- **Language**: English or Bahasa Indonesia.
- **Updates**: when *Tell me about new versions* is on, Noumark asks GitHub once a day for the number of the latest release. If there is a newer one, the status bar shows a link to it. This is off by default. **Check now** asks once. Noumark sends nothing about you or your files and never installs anything by itself.

The look is covered in detail in [themes-and-layout.md](themes-and-layout.md).

## Supported Markdown

Noumark uses [markdown-it](https://github.com/markdown-it/markdown-it) (CommonMark), with:

- GitHub-style **tables**, **task lists**, ~~strikethrough~~ and automatic links
- **Footnotes** (`[^1]`)
- GitHub **callouts**: a quote that starts with `[!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]` or `[!CAUTION]`
- **Wiki links** between pages: `[[Page]]`, `[[Page#Heading]]` and `[[Page|text]]`
- **YAML front matter**, shown as a small metadata card
- **Syntax highlighting** for common languages, plus PowerShell, Dockerfile and Nginx
- **Mermaid** diagrams in ```` ```mermaid ```` code blocks
- **KaTeX** math: `$inline$` and `$$display$$`
- Inline HTML such as `<kbd>`, `<details>` and `<mark>`, sanitised for safety. Styles and class names of your own are left out
- Images relative to the document, for example `![](./img/shot.png)`, or to the repository root (`/img/shot.png`), including `<picture>` with a version for dark themes

See [`examples/showcase.md`](../examples/showcase.md) for a document that uses all of these.

## Where Noumark stores its data

| What | Where |
|---|---|
| Window size and position, last background colour | `%APPDATA%\com.kroombox.noumark\window.json` |
| Preferences, recent files, open tabs | WebView2 local storage in `%LOCALAPPDATA%\com.kroombox.noumark\` |
| Earlier versions of the documents you edited in Noumark | `%LOCALAPPDATA%\com.kroombox.noumark\history\` |
| Text that has no file yet or isn't saved | `%LOCALAPPDATA%\com.kroombox.noumark\drafts\` |

Uninstalling through Windows Settings removes the app. Delete the two folders above to remove your settings too.
