//! Finds links and headings in Markdown source without rendering it.
//!
//! Offsets are byte offsets into the source exactly as given, so an edit can
//! replace one destination and leave every other byte of the file alone.

use std::cell::Cell;
use std::collections::HashSet;
use std::ops::Range;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use regex::Regex;
use serde::Serialize;

use crate::links::Finder;
use crate::paths::{normalize, percent_decode};

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    /// `[text](dest)`
    Link,
    /// `![alt](dest)`
    Image,
    /// `[label]: dest`
    Definition,
    /// `[[page]]`
    Wiki,
    /// `<a href>` or `<img src>`
    Html,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Link {
    pub kind: Kind,
    /// The destination exactly as written, without `<` and `>`.
    pub dest: String,
    pub text: String,
    /// Byte range of `dest`.
    pub range: Range<usize>,
    /// Zero-based line of `dest`.
    pub line: usize,
    pub angle: bool,
    pub image: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Heading {
    pub level: u8,
    pub slug: String,
    pub line: usize,
}

/// Byte offset of the start of every line.
pub fn line_starts(src: &str) -> Vec<usize> {
    std::iter::once(0)
        .chain(
            src.bytes()
                .enumerate()
                .filter(|(_, b)| *b == b'\n')
                .map(|(i, _)| i + 1),
        )
        .collect()
}

pub fn line_of(starts: &[usize], offset: usize) -> usize {
    starts.partition_point(|s| *s <= offset) - 1
}

// ───────── code regions ─────────

fn strip_quote(line: &str) -> (&str, bool) {
    let mut rest = line;
    let mut quoted = false;
    loop {
        let t = rest.trim_start_matches(' ');
        if rest.len() - t.len() > 3 || !t.starts_with('>') {
            return (rest, quoted);
        }
        quoted = true;
        rest = t[1..].strip_prefix(' ').unwrap_or(&t[1..]);
    }
}

fn indent_of(line: &str) -> usize {
    let mut n = 0;
    for b in line.bytes() {
        match b {
            b' ' => n += 1,
            b'\t' => n += 4 - n % 4,
            _ => break,
        }
    }
    n
}

/// The content after a list marker, if the line starts a list item.
fn after_list_marker(line: &str) -> Option<&str> {
    let t = line.trim_start();
    let rest = if let Some(r) = t.strip_prefix(['-', '*', '+']) {
        r
    } else {
        let digits = t.bytes().take_while(u8::is_ascii_digit).count();
        if digits == 0 || digits > 9 {
            return None;
        }
        t[digits..].strip_prefix(['.', ')'])?
    };
    (rest.is_empty() || rest.starts_with([' ', '\t'])).then(|| rest.trim_start())
}

/// The fence character and length if the line opens a fenced code block.
fn fence_open(line: &str) -> Option<(u8, usize)> {
    let mut t = line.trim_start();
    while let Some(inner) = after_list_marker(t).filter(|i| !i.is_empty()) {
        t = inner;
    }
    let c = *t.as_bytes().first()?;
    if c != b'`' && c != b'~' {
        return None;
    }
    let n = t.bytes().take_while(|b| *b == c).count();
    (n >= 3 && !(c == b'`' && t[n..].contains('`'))).then_some((c, n))
}

fn front_matter_end(src: &str, starts: &[usize]) -> Option<usize> {
    let line = |i: usize| -> &str {
        let end = starts.get(i + 1).copied().unwrap_or(src.len());
        src[starts[i]..end].trim_end()
    };
    if line(0) != "---" {
        return None;
    }
    (1..starts.len())
        .find(|i| matches!(line(*i), "---" | "..."))
        .map(|i| starts.get(i + 1).copied().unwrap_or(src.len()))
}

/// Front matter, fenced code and indented code: nothing in there is a link.
pub fn code_ranges(src: &str) -> Vec<Range<usize>> {
    let starts = line_starts(src);
    let mut out = Vec::new();
    let mut from = 0;
    if let Some(end) = front_matter_end(src, &starts) {
        out.push(0..end);
        from = end;
    }
    let mut fence: Option<(u8, usize, usize, bool)> = None;
    let mut in_list = false;
    let mut may_indent = true;
    for (i, &start) in starts.iter().enumerate() {
        if start < from {
            continue;
        }
        let end = starts.get(i + 1).copied().unwrap_or(src.len());
        let (body, quoted) = strip_quote(src[start..end].trim_end());
        if let Some((c, n, at, in_quote)) = fence {
            let t = body.trim();
            if in_quote && !quoted {
                // The quote ended, and its code block with it.
                out.push(at..start);
                fence = None;
            } else {
                if t.len() >= n && t.bytes().all(|b| b == c) {
                    out.push(at..end);
                    fence = None;
                    may_indent = true;
                }
                continue;
            }
        }
        if body.trim().is_empty() {
            may_indent = true;
            continue;
        }
        let indent = indent_of(body);
        if indent >= 4 && may_indent && !in_list {
            out.push(start..end);
            continue;
        }
        if let Some((c, n)) = fence_open(body) {
            in_list = in_list || after_list_marker(body).is_some();
            fence = Some((c, n, start, quoted));
            continue;
        }
        if after_list_marker(body).is_some() {
            in_list = true;
        } else if indent < 2 && may_indent {
            in_list = false;
        }
        may_indent = false;
    }
    if let Some((_, _, at, _)) = fence {
        out.push(at..src.len());
    }
    out
}

// ───────── links ─────────

/// Finds every link, image, reference definition, wiki link and HTML link.
pub fn scan(src: &str) -> Vec<Link> {
    Scanner {
        src,
        b: src.as_bytes(),
        starts: line_starts(src),
        paragraph: Cell::new((0, 0)),
        out: Vec::new(),
    }
    .run()
}

struct Scanner<'a> {
    src: &'a str,
    b: &'a [u8],
    starts: Vec<usize>,
    /// The paragraph found last, so a long one is measured only once.
    paragraph: Cell<(usize, usize)>,
    out: Vec<Link>,
}

/// Longest tag, title or wiki link that is looked at. Keeps the time linear
/// for text with thousands of unclosed brackets.
const MAX_SPAN: usize = 4096;

/// A parsed destination: its range, whether it was in angle brackets, and the
/// offset after it.
type Dest = (Range<usize>, bool, usize);

impl Scanner<'_> {
    fn run(mut self) -> Vec<Link> {
        let masks = code_ranges(self.src);
        let mut mask = 0;
        // Open brackets: offset, and whether it is an image.
        let mut open: Vec<(usize, bool)> = Vec::new();
        let mut i = 0;
        while i < self.b.len() {
            if mask < masks.len() && i >= masks[mask].start {
                i = i.max(masks[mask].end);
                mask += 1;
                open.clear();
                continue;
            }
            if i == 0 || self.b[i - 1] == b'\n' {
                if self.is_blank_line(i) {
                    open.clear();
                }
                if let Some(next) = self.definition(i) {
                    i = next;
                    continue;
                }
            }
            i = match self.b[i] {
                b'\\' => i + 2,
                b'`' => self.code_span(i),
                b'<' => self.html(i),
                b'[' => match self.wiki(i) {
                    Some(next) => next,
                    None => {
                        open.push((i, i > 0 && self.b[i - 1] == b'!'));
                        i + 1
                    }
                },
                b']' => match open.pop() {
                    Some((at, image)) if self.b.get(i + 1) == Some(&b'(') => {
                        match self.destination(i + 2, true) {
                            Some((range, angle, next)) => {
                                let kind = if image { Kind::Image } else { Kind::Link };
                                let text = self.src[at + 1..i].to_string();
                                self.push(kind, range, angle, text, image);
                                if !image {
                                    // A link can't contain another link.
                                    open.retain(|o| o.1);
                                }
                                next
                            }
                            None => i + 1,
                        }
                    }
                    _ => i + 1,
                },
                _ => i + 1,
            };
        }
        self.out.sort_by_key(|l| l.range.start);
        self.out
    }

    fn push(&mut self, kind: Kind, range: Range<usize>, angle: bool, text: String, image: bool) {
        self.out.push(Link {
            kind,
            dest: self.src[range.clone()].to_string(),
            text,
            line: line_of(&self.starts, range.start),
            range,
            angle,
            image,
        });
    }

    fn is_blank_line(&self, i: usize) -> bool {
        let line = self.b[i..].split(|b| *b == b'\n').next().unwrap_or(&[]);
        line.iter().all(u8::is_ascii_whitespace)
    }

    /// End of the paragraph around `i`: inline syntax never crosses a blank line.
    fn paragraph_end(&self, i: usize) -> usize {
        let (from, to) = self.paragraph.get();
        if (from..to).contains(&i) {
            return to;
        }
        let mut at = i;
        while let Some(nl) = self.b[at..].iter().position(|b| *b == b'\n') {
            at += nl + 1;
            if at >= self.b.len() || self.is_blank_line(at) {
                break;
            }
        }
        let end = if at > i { at } else { self.b.len() };
        self.paragraph.set((i, end));
        end
    }

    fn code_span(&self, i: usize) -> usize {
        let run = |at: usize| self.b[at..].iter().take_while(|b| **b == b'`').count();
        let n = run(i);
        let end = self.paragraph_end(i);
        let mut at = i + n;
        while at < end {
            if self.b[at] == b'`' {
                let m = run(at);
                at += m;
                if m == n {
                    return at;
                }
            } else {
                at += 1;
            }
        }
        i + n
    }

    fn html(&mut self, i: usize) -> usize {
        if self.src[i..].starts_with("<!--") {
            return self.src[i + 4..]
                .find("-->")
                .map_or(self.b.len(), |n| i + 4 + n + 3);
        }
        let name = self.b[i + 1..]
            .iter()
            .take_while(|b| b.is_ascii_alphanumeric())
            .count();
        if name == 0 || !self.b[i + 1].is_ascii_alphabetic() {
            return i + 1;
        }
        // Find the end of the tag; ">" inside a quoted value does not count.
        let limit = self.paragraph_end(i).min(i + MAX_SPAN);
        let mut quote = 0;
        let mut end = i + 1 + name;
        loop {
            if end >= limit {
                return i + 1;
            }
            match self.b[end] {
                b'>' if quote == 0 => break,
                c @ (b'"' | b'\'') if quote == 0 => quote = c,
                c if c == quote => quote = 0,
                _ => {}
            }
            end += 1;
        }
        static ATTR: OnceLock<Regex> = OnceLock::new();
        let attr = ATTR.get_or_init(|| {
            Regex::new(r#"(?i)\s(href|src)\s*=\s*(?:"([^"]*)"|'([^']*)')"#).expect("valid pattern")
        });
        let tag = self.src[i + 1..i + 1 + name].to_ascii_lowercase();
        if matches!(tag.as_str(), "a" | "img" | "source" | "video" | "audio") {
            let body = &self.src[i..end];
            let found: Vec<_> = attr
                .captures_iter(body)
                .filter_map(|c| c.get(2).or(c.get(3)).map(|m| m.range()))
                .collect();
            for r in found {
                self.push(
                    Kind::Html,
                    i + r.start..i + r.end,
                    false,
                    String::new(),
                    tag != "a",
                );
            }
        }
        end + 1
    }

    fn wiki(&mut self, i: usize) -> Option<usize> {
        let inner = self.src[i..].strip_prefix("[[")?;
        let len = inner
            .bytes()
            .take(MAX_SPAN)
            .position(|b| matches!(b, b'\n' | b'[' | b']'))?;
        let body = &inner[..len];
        if !inner[len..].starts_with("]]") {
            return None;
        }
        let end = i + 2 + body.len() + 2;
        // [[1]](address), [[1]][ref] and [[^1]] already mean something else.
        if body.starts_with('^') || matches!(self.b.get(end), Some(b'(' | b'[')) {
            return None;
        }
        let (target, alias) = match body.split_once('|') {
            // Inside a table the pipe is written as "\|".
            Some((t, a)) => (t.strip_suffix('\\').unwrap_or(t), a),
            None => (body, body),
        };
        let dest = target.trim();
        if dest.is_empty() {
            return None;
        }
        if i > 0 && self.b[i - 1] == b'!' {
            return Some(end);
        }
        let start = i + 2 + (target.len() - target.trim_start().len());
        let text = alias.trim().to_string();
        self.push(Kind::Wiki, start..start + dest.len(), false, text, false);
        Some(end)
    }

    /// Parses "dest" or "<dest>" with an optional title. With `inline` it must
    /// be closed by ")".
    fn destination(&self, i: usize, inline: bool) -> Option<Dest> {
        let b = self.b;
        let space = |mut at: usize| {
            let mut lines = 0;
            while at < b.len() && b[at].is_ascii_whitespace() {
                lines += usize::from(b[at] == b'\n');
                at += 1;
            }
            (lines <= 1).then_some(at)
        };
        let start = space(i)?;
        let (range, angle, mut at);
        if b.get(start) == Some(&b'<') {
            at = start + 1;
            while *b.get(at)? != b'>' {
                match b[at] {
                    b'\n' | b'<' => return None,
                    b'\\' => at += 2,
                    _ => at += 1,
                }
            }
            range = start + 1..at;
            angle = true;
            at += 1;
        } else {
            let mut depth = 0;
            at = start;
            while at < b.len() {
                match b[at] {
                    b'\\' if b.get(at + 1).is_some_and(u8::is_ascii_punctuation) => at += 1,
                    b'(' if depth == 32 => return None,
                    b'(' => depth += 1,
                    b')' if depth == 0 && inline => break,
                    b')' => depth -= 1,
                    c if c <= b' ' => break,
                    _ => {}
                }
                at += 1;
            }
            at = at.min(b.len());
            range = start..at;
            angle = false;
        }
        if !inline {
            return (angle || !range.is_empty()).then_some((range, angle, at));
        }
        let after = space(at)?;
        if b.get(after) == Some(&b')') {
            return Some((range, angle, after + 1));
        }
        let close = match b.get(after)? {
            b'"' => b'"',
            b'\'' => b'\'',
            b'(' => b')',
            _ => return None,
        };
        let limit = self.paragraph_end(after).min(after + MAX_SPAN);
        at = after + 1;
        while at < limit && b[at] != close {
            at += if b[at] == b'\\' { 2 } else { 1 };
        }
        let end = space(at + 1)?;
        (at < limit && b.get(end) == Some(&b')')).then_some((range, angle, end + 1))
    }

    fn definition(&mut self, i: usize) -> Option<usize> {
        let line = self.src[i..].split('\n').next().unwrap_or("");
        let t = line.trim_start_matches(' ');
        let at = i + line.len() - t.len();
        if at - i > 3 || !t.starts_with('[') || t.starts_with("[^") || t.starts_with("[[") {
            return None;
        }
        let close = t.find("]:")?;
        let label = &t[1..close];
        if label.trim().is_empty() || label.contains(['[', ']']) {
            return None;
        }
        let (range, angle, next) = self.destination(at + close + 2, false)?;
        self.push(Kind::Definition, range, angle, label.to_string(), false);
        Some(next)
    }
}

// ───────── headings ─────────

/// Same result as `slugify` in `src/md.js`: the anchor GitHub gives a heading.
pub fn slugify(text: &str) -> String {
    static DROP: OnceLock<Regex> = OnceLock::new();
    let re = DROP.get_or_init(|| {
        Regex::new(r"[^\p{Alphabetic}\p{M}\p{Nd}\p{Pc}\- ]").expect("valid pattern")
    });
    re.replace_all(&text.trim().to_lowercase(), "")
        .replace(' ', "-")
}

/// Heading text as the renderer sees it: no images, formulas, link targets or tags.
fn plain(text: &str) -> String {
    static STRIP: OnceLock<Regex> = OnceLock::new();
    let re = STRIP.get_or_init(|| {
        Regex::new(
            r"!\[[^\]]*\]\([^)]*\)|\[\^[^\]]+\]|\[\[[^\]|]*\||\]\([^)]*\)|\]\[[^\]]*\]|</?[A-Za-z][^>]*>|&#?\w+;|\$[^$\s](?:[^$]*[^$\s])?\$",
        )
        .expect("valid pattern")
    });
    let text = re.replace_all(text, "");
    // An underscore next to a space or a sign marks emphasis; one in a word is text.
    let mut out = String::new();
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        let inside = out.ends_with(|c: char| c.is_alphanumeric() || c == '_')
            && chars
                .peek()
                .is_some_and(|c| c.is_alphanumeric() || *c == '_');
        if c != '_' || inside {
            out.push(c);
        }
    }
    out
}

pub fn headings(src: &str) -> Vec<Heading> {
    let starts = line_starts(src);
    let masks = code_ranges(src);
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    let mut para: Vec<&str> = Vec::new();
    let mut mask = 0;
    let mut add = |level: u8, text: &str, line: usize| {
        let mut base = slugify(&plain(text));
        if base.is_empty() {
            base = "section".into();
        }
        let mut slug = base.clone();
        let mut n = 1;
        while !seen.insert(slug.clone()) {
            slug = format!("{base}-{n}");
            n += 1;
        }
        out.push(Heading { level, slug, line });
    };
    for (i, &start) in starts.iter().enumerate() {
        while mask < masks.len() && masks[mask].end <= start {
            mask += 1;
        }
        if mask < masks.len() && masks[mask].contains(&start) {
            para.clear();
            continue;
        }
        let end = starts.get(i + 1).copied().unwrap_or(src.len());
        let (body, _) = strip_quote(src[start..end].trim_end());
        let mut t = body.trim_start();
        while let Some(inner) = after_list_marker(t).filter(|i| !i.is_empty()) {
            t = inner;
            para.clear();
        }
        let hashes = t.bytes().take_while(|b| *b == b'#').count();
        if (1..=6).contains(&hashes) && (t.len() == hashes || t[hashes..].starts_with([' ', '\t']))
        {
            let text = t[hashes..].trim();
            let bare = text.trim_end_matches('#');
            let text = if bare.is_empty() || bare.ends_with([' ', '\t']) {
                bare.trim_end()
            } else {
                text
            };
            add(hashes as u8, text, i);
            para.clear();
            continue;
        }
        let underline = |c: u8| !t.is_empty() && t.bytes().all(|b| b == c);
        if !para.is_empty() && indent_of(body) < 4 && (underline(b'=') || underline(b'-')) {
            let level = if t.starts_with('=') { 1 } else { 2 };
            add(level, &para.join(" "), i - para.len());
            para.clear();
        } else if t.is_empty() {
            para.clear();
        } else {
            para.push(t);
        }
    }
    out
}

/// Loose form of an anchor. Noumark also follows links that were written for
/// tools with other rules (`similarHeading` in `src/navigation.js`).
pub fn fold_anchor(anchor: &str) -> String {
    slugify(&percent_decode(anchor))
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect()
}

/// Every anchor a link can point to: headings and explicit HTML ids.
pub fn anchors(src: &str) -> HashSet<String> {
    static ID: OnceLock<Regex> = OnceLock::new();
    let re = ID.get_or_init(|| {
        Regex::new(r#"(?i)<[a-z][^>]*\s(?:id|name)\s*=\s*["']([^"']+)["']"#).expect("valid pattern")
    });
    headings(src)
        .iter()
        .map(|h| fold_anchor(&h.slug))
        .chain(re.captures_iter(src).map(|c| fold_anchor(&c[1])))
        .collect()
}

// ───────── destinations ─────────

/// Escapes what would end or change a destination. Everything else, including
/// non-ASCII letters, stays readable.
pub fn encode_dest(path: &str) -> String {
    let mut out = String::new();
    for c in path.chars() {
        match c {
            ' ' | '(' | ')' | '<' | '>' | '#' | '?' | '%' | '"' => {
                out.push_str(&format!("%{:02X}", c as u32))
            }
            _ => out.push(c),
        }
    }
    out
}

fn unescape(dest: &str) -> String {
    let mut out = String::new();
    let mut chars = dest.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\\' && chars.peek().is_some_and(char::is_ascii_punctuation) {
            // "\\" stays a separator in a Windows path.
            out.extend(chars.next());
        } else {
            out.push(c);
        }
    }
    out.replace("&amp;", "&")
}

/// Where a destination points, before looking at the disk.
#[derive(Debug, PartialEq, Clone)]
pub enum Target {
    /// A URL, or something Noumark deliberately does not touch.
    External,
    /// A heading in the same document.
    Anchor(String),
    File {
        path: PathBuf,
        anchor: Option<String>,
        /// Written as "/path", which many tools read as "from the root".
        rooted: bool,
    },
}

/// Splits a destination into its path and the "?query#anchor" after it.
pub fn split_suffix(dest: &str) -> (&str, &str) {
    dest.split_at(dest.find(['#', '?']).unwrap_or(dest.len()))
}

pub fn target_of(dest: &str, from: &Path) -> Target {
    let (path, suffix) = split_suffix(dest);
    let anchor = suffix
        .split_once('#')
        .map(|(_, a)| a.to_string())
        .filter(|a| !a.is_empty());
    if path.is_empty() {
        return Target::Anchor(anchor.unwrap_or_default());
    }
    let raw = percent_decode(&unescape(path));
    let b = raw.as_bytes();
    let drive =
        b.len() > 2 && b[0].is_ascii_alphabetic() && b[1] == b':' && matches!(b[2], b'/' | b'\\');
    let scheme = raw.find(':').is_some_and(|n| {
        raw[..n]
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"+.-".contains(&c))
    });
    // Network paths are never probed: a document must not be able to make the
    // app contact a server.
    let double = |s: &str| s.len() > 1 && s.bytes().take(2).all(|c| matches!(c, b'/' | b'\\'));
    let network = double(&raw) || double(path);
    if network || (scheme && !drive) {
        return Target::External;
    }
    let native = raw.replace('/', std::path::MAIN_SEPARATOR_STR);
    let base = from.parent().unwrap_or(from);
    Target::File {
        path: normalize(&base.join(native)),
        anchor,
        rooted: !drive && matches!(b[0], b'/' | b'\\'),
    }
}

/// Finds the file on disk: as written, then with ".md" added, then from the
/// root of the folder for destinations that start with "/".
pub fn locate(
    disk: &Finder,
    path: &Path,
    rooted: bool,
    dest: &str,
    root: Option<&Path>,
) -> Option<PathBuf> {
    let try_path = |p: PathBuf| -> Option<PathBuf> {
        if disk.exists(&p) {
            return Some(p);
        }
        let mut name = p.file_name()?.to_os_string();
        name.push(".md");
        let with_md = p.with_file_name(name);
        disk.is_file(&with_md).then_some(with_md)
    };
    if !rooted {
        return try_path(path.to_path_buf());
    }
    let (written, _) = split_suffix(dest);
    let rel = percent_decode(&unescape(written));
    let native = rel
        .trim_start_matches(['/', '\\'])
        .replace('/', std::path::MAIN_SEPARATOR_STR);
    root.and_then(|r| try_path(normalize(&r.join(native))))
        .or_else(|| try_path(path.to_path_buf()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dests(src: &str) -> Vec<(Kind, String)> {
        scan(src).into_iter().map(|l| (l.kind, l.dest)).collect()
    }
    fn one(kind: Kind, dest: &str) -> Vec<(Kind, String)> {
        vec![(kind, dest.to_string())]
    }

    #[test]
    fn inline_links_and_images() {
        assert_eq!(dests("see [a](b.md)."), one(Kind::Link, "b.md"));
        assert_eq!(
            dests("![a](img/x.png \"title\")"),
            one(Kind::Image, "img/x.png")
        );
        assert_eq!(
            dests("[a](<my file.md> 'T')"),
            one(Kind::Link, "my file.md")
        );
        assert_eq!(dests("[a](x_(y).md)"), one(Kind::Link, "x_(y).md"));
        assert_eq!(dests("[a]()"), one(Kind::Link, ""));
        assert_eq!(
            dests("[![alt](i.png)](page.md)"),
            [
                (Kind::Image, "i.png".into()),
                (Kind::Link, "page.md".into())
            ]
        );
    }

    #[test]
    fn ranges_point_at_the_destination() {
        let src = "é [a](<b c.md>)\r\n\r\n[[Page #1|x]] ![i]( j.png )";
        for l in scan(src) {
            assert_eq!(&src[l.range.clone()], l.dest);
        }
        assert_eq!(
            scan(src).iter().map(|l| l.line).collect::<Vec<_>>(),
            [0, 2, 2]
        );
    }

    #[test]
    fn not_links() {
        for src in [
            "`[a](b.md)`",
            "`` ` [a](b.md) ``",
            "```\n[a](b.md)\n```",
            "~~~md\n[a](b.md)\n~~~",
            "- x\n  ```\n  [a](b.md)\n  ```",
            "> ```\n> [a](b.md)\n> ```",
            "text\n\n    [a](b.md)\n",
            "<!-- [a](b.md) -->",
            "\\[a](b.md)",
            "[a] (b.md)",
            "[a](b c.md)",
            "[^1]: note",
            "---\nlink: \"[a](b.md)\"\n---\n",
            "![[x.png]]",
            "<https://example.com>",
        ] {
            assert_eq!(dests(src), [], "{src}");
        }
    }

    #[test]
    fn links_after_code_are_still_found() {
        for src in [
            "```\ncode\n```\n[a](b.md)",
            "> ```\n> code\n[a](b.md)",
            "- item\n\n    [a](b.md)",
            "an ` odd tick [a](b.md)",
            "x `code` [a](b.md)",
        ] {
            assert_eq!(dests(src), one(Kind::Link, "b.md"), "{src}");
        }
    }

    #[test]
    fn definitions_wiki_and_html() {
        assert_eq!(
            dests("[a][r]\n\n[r]: <x y.md> \"T\""),
            one(Kind::Definition, "x y.md")
        );
        assert_eq!(dests("  [r]: x.md"), one(Kind::Definition, "x.md"));
        assert_eq!(dests("[[Page]]"), one(Kind::Wiki, "Page"));
        assert_eq!(
            dests("[[Page#Part|the part]]"),
            one(Kind::Wiki, "Page#Part")
        );
        assert_eq!(dests("| [[Page\\|p]] |"), one(Kind::Wiki, "Page"));
        assert_eq!(dests("[[1]](p.md)"), one(Kind::Link, "p.md"));
        assert!(scan("text[[^1]]").is_empty());
        assert_eq!(
            dests("<a class='x' href=\"p.md\">x</a>"),
            one(Kind::Html, "p.md")
        );
        let img = scan("<img alt=\"a > b\" src='i.png'/>");
        assert_eq!(img[0].dest, "i.png");
        assert!(img[0].image);
    }

    #[test]
    fn hostile_input_ends() {
        for s in [
            "[", "[[", "](", "<a ", "`", "<!--", "![", "\\", "[x](", "[x](<", "[x]: ", "[a](b \"",
        ] {
            scan(s);
            scan(&s.repeat(2000));
            headings(&s.repeat(500));
        }
    }

    #[test]
    fn heading_slugs_match_the_renderer() {
        let slugs = |s: &str| headings(s).into_iter().map(|h| h.slug).collect::<Vec<_>>();
        assert_eq!(slugs("# Hello, World!"), ["hello-world"]);
        assert_eq!(slugs("## A `b_c` *d* _e_ ##"), ["a-b_c-d-e"]);
        assert_eq!(slugs("# What's new -- today"), ["whats-new----today"]);
        assert_eq!(slugs("# The $O(n)$ case[^1]"), ["the--case"]);
        assert_eq!(slugs("# See [docs](x.md)"), ["see-docs"]);
        assert_eq!(slugs("# Rapat & \u{e9}valuasi"), ["rapat--\u{e9}valuasi"]);
        assert_eq!(slugs("# A\n# A\n# A"), ["a", "a-1", "a-2"]);
        assert_eq!(slugs("Title\n===\n\nSub\n---"), ["title", "sub"]);
        assert_eq!(slugs("# !!!"), ["section"]);
        assert_eq!(slugs("```\n# no\n```\n#nope\n> # Yes"), ["yes"]);
        assert_eq!(slugs("---\ntitle: x\n---\n# T"), ["t"]);
    }

    #[test]
    fn anchors_are_compared_loosely() {
        let a = anchors("# What's new -- today\n<a id=\"Custom_Id\"></a>");
        assert!(a.contains(&fold_anchor("whats-new--today")));
        assert!(a.contains(&fold_anchor("What's%20new%20today")));
        assert!(a.contains(&fold_anchor("custom_id")));
        assert!(!a.contains(&fold_anchor("whats-old")));
    }

    #[test]
    fn targets() {
        let from = Path::new("/n/docs/a.md");
        for ext in [
            "https://x.y/z",
            "mailto:a@b.c",
            "//host/share",
            "\\\\host\\share",
            "%5C%5Chost/x",
            "file:///etc/x",
        ] {
            assert_eq!(target_of(ext, from), Target::External, "{ext}");
        }
        assert_eq!(target_of("#top", from), Target::Anchor("top".into()));
        let file = |dest: &str| match target_of(dest, from) {
            Target::File { path, anchor, .. } => {
                (path.to_string_lossy().replace('\\', "/"), anchor)
            }
            other => panic!("{other:?}"),
        };
        assert_eq!(
            file("../b%20c.md#x"),
            ("/n/b c.md".into(), Some("x".into()))
        );
        assert_eq!(file("b.md?raw=1"), ("/n/docs/b.md".into(), None));
        assert_eq!(file("x\\(1\\).md"), ("/n/docs/x(1).md".into(), None));
    }
}
