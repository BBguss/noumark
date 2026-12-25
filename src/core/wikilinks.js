// Wiki links: [[Page]], [[Page#Heading]] and [[Page|text]].

const WIKI = /\[\[([^[\]\n|]+)(?:\|([^[\]\n]*))?\]\]/y;

/** markdown-it plugin. The page ends up percent-encoded in the href. */
export function wikiLinks(md) {
  md.inline.ruler.before('link', 'wikilink', (st, silent) => {
    if (st.src[st.pos] !== '[' || st.src[st.pos - 1] === '!' || st.linkLevel > 0) return false;
    WIKI.lastIndex = st.pos;
    const m = WIKI.exec(st.src);
    const page = m?.[1].trim();
    // [[1]](address), [[1]][ref] and [[^1]] already mean something in Markdown.
    if (!page || page[0] === '^' || /[([]/.test(st.src[WIKI.lastIndex] ?? '')) return false;
    if (!silent) {
      const open = st.push('link_open', 'a', 1);
      open.attrs = [['class', 'wikilink'], ['href', encodeURIComponent(page)]];
      st.push('text', '', 0).content = m[2]?.trim() || page;
      st.push('link_close', 'a', -1);
    }
    st.pos = WIKI.lastIndex;
    return true;
  });
}

/** 'Page#Heading' -> { page: 'Page', heading: 'Heading' }; the page may be empty. */
export function splitWiki(target) {
  const [page, ...rest] = target.split('#');
  return { page: page.trim(), heading: rest.join('#').trim() };
}
