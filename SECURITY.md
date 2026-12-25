# Security Policy

## Supported versions

Security fixes are released for the latest minor version only.

| Version | Supported |
|---------|-----------|
| 0.1.x   | ✅        |

## Reporting a vulnerability

**Don't open a public issue for security problems.**

Report vulnerabilities privately through GitHub's
[private vulnerability reporting](https://github.com/BBguss/noumark/security/advisories/new).
Include:

- a description of the issue and its impact,
- steps to reproduce it, ideally with a minimal Markdown file,
- the Noumark version and your Windows version.

You'll get an acknowledgement within 3 working days. We'll keep you informed while we work on a fix and credit you in the release notes, unless you'd rather stay anonymous.

## Security model

Noumark renders Markdown, which can contain HTML, from files you open. The design assumes that a document can be hostile:

- **Sanitised output.** All rendered HTML passes through [DOMPurify](https://github.com/cure53/DOMPurify). Scripts, event handlers, forms and inline `style` attributes are removed (only table alignment and the layout of formulas are kept). HTML in a document can't take the look of the app's panels and dialogs, or open them.
- **Content Security Policy.** The webview only runs the app's own scripts (`script-src 'self'`), so injected inline scripts can't execute.
- **Mermaid** runs with `securityLevel: 'strict'`.
- **Restricted IPC.** The frontend can only call the commands listed in `src-tauri/src/main.rs` and the permissions in `src-tauri/capabilities/default.json`.
- **Links.** Web and mail links open in your default apps; other protocol handlers aren't launched. Links to files open only documents and media of known, safe types. Programs, scripts, shortcuts and unknown types are never started, only shown in their folder.
- **Network paths.** A document can't make Noumark contact another computer through a network path (`\\server\share`), neither with a link nor with an image, unless you opened a document from that same share. That includes symbolic links and junctions on your disk that lead to a share.
- **Local images.** Local images are served by the app itself (`docimg:`), and only files of image types. They are not limited to a folder, because documents commonly reference images elsewhere on disk. A document can therefore *display* local image files, but it can't read their contents back or send them anywhere, because scripts don't run.
- **Update check.** Off unless you turn it on in the settings, or press **Check now** there. It asks `api.github.com` for the number of the latest release, at most once a day by itself, without cookies or anything about you or your files. As with any web request, GitHub sees your IP address and the browser identification of WebView2. Nothing is downloaded or installed. The CSP allows scripts to contact no other address.
- **Web images** are loaded from the address in the document, so the server that hosts them can see that you opened it.

If you find a way around any of these protections, please report it as described above.
