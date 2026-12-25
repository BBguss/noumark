// GitHub's callouts: a quote whose first line is [!NOTE], [!TIP], [!IMPORTANT],
// [!WARNING] or [!CAUTION].

import { t } from '../strings.js';

export const CALLOUTS = ['note', 'tip', 'important', 'warning', 'caution'];

const MARKER = new RegExp(`^\\[!(${CALLOUTS.join('|')})\\][ \\t]*(?:\\n|$)`, 'i');

/** markdown-it plugin. */
export function callouts(md) {
  // Before the inline rule, so the marker is gone when the text is parsed.
  md.core.ruler.after('block', 'callouts', (st) => {
    const { tokens } = st;
    for (let i = 0; i + 2 < tokens.length; i++) {
      const [quote, para, text] = tokens.slice(i, i + 3);
      if (quote.type !== 'blockquote_open' || para.type !== 'paragraph_open') continue;
      const m = text.content.match(MARKER);
      if (!m) continue;
      const kind = m[1].toLowerCase();
      quote.attrJoin('class', `callout callout-${kind}`);
      const title = new st.Token('callout_title', 'p', 0);
      title.info = kind;
      title.block = true;
      title.level = para.level;
      text.content = text.content.slice(m[0].length);
      if (text.content) {
        // The paragraph now starts on the line after the marker.
        for (const tok of [para, text]) tok.map = [tok.map[0] + 1, tok.map[1]];
        tokens.splice(i + 1, 0, title);
      } else {
        tokens.splice(i + 1, 3, title);
      }
    }
  });

  // The label is an attribute shown by the style sheet: text that is not in the
  // Markdown must not become part of the document's text (see srcmap.js).
  md.renderer.rules.callout_title = (tokens, i) =>
    `<p class="callout-title" data-label="${md.utils.escapeHtml(t(`callout.${tokens[i].info}`))}"></p>\n`;
}
