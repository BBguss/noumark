//! Text search across a folder. Results stream file by file; the search ends
//! at its limits or when it is cancelled, and says why.

use std::fs;
use std::ops::ControlFlow;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use regex::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};

use crate::error;
use crate::fsutil::decode_text;
use crate::paths::is_markdown;
use crate::walk::{self, Stop};

#[derive(Deserialize, Default, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Query {
    pub text: String,
    pub case_sensitive: bool,
    pub whole_word: bool,
    pub regex: bool,
    /// Also search other text files, not only Markdown.
    pub all_files: bool,
}

pub struct Limits {
    pub walk: walk::Limits,
    pub max_file_bytes: u64,
    pub max_matches: usize,
    pub max_matches_per_file: usize,
    pub max_time: Duration,
}

impl Default for Limits {
    fn default() -> Self {
        Self {
            walk: walk::Limits {
                max_files: 20_000,
                max_depth: 12,
            },
            max_file_bytes: 4 * 1024 * 1024,
            max_matches: 2000,
            max_matches_per_file: 200,
            max_time: Duration::from_secs(20),
        }
    }
}

/// Columns and lengths count UTF-16 units, as JavaScript does.
#[derive(Serialize, Debug, PartialEq, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Match {
    pub line: usize,
    pub column: usize,
    pub length: usize,
    /// Part of the line around the match, and where the match is in it.
    pub preview: String,
    pub preview_start: usize,
    pub preview_length: usize,
}

#[derive(Serialize, Debug, PartialEq, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FileMatches {
    pub path: String,
    pub rel: String,
    pub matches: Vec<Match>,
    /// The file has more matches than are listed.
    pub more: bool,
}

#[derive(Serialize, Debug, Default, PartialEq, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub files: usize,
    pub files_with_matches: usize,
    pub matches: usize,
    pub skipped_binary: usize,
    pub skipped_large: usize,
    pub stopped: Option<Stop>,
}

pub fn compile(q: &Query) -> Result<Regex, String> {
    if q.text.is_empty() {
        return Err(error::SEARCH_EMPTY.into());
    }
    let body = if q.regex {
        q.text.clone()
    } else {
        regex::escape(&q.text)
    };
    // The capture group keeps the match itself apart from the word check.
    let pattern = if q.whole_word {
        format!(r"(?:^|[^\p{{L}}\p{{N}}_])((?:{body}))(?:$|[^\p{{L}}\p{{N}}_])")
    } else {
        format!("((?:{body}))")
    };
    RegexBuilder::new(&pattern)
        .case_insensitive(!q.case_sensitive)
        .size_limit(4 * 1024 * 1024)
        .build()
        .map_err(|_| error::BAD_REGEX.into())
}

fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

const BEFORE: usize = 40;
const AFTER: usize = 120;

fn match_at(line: &str, number: usize, start: usize, end: usize) -> Match {
    let from = line[..start]
        .char_indices()
        .rev()
        .take(BEFORE)
        .last()
        .map_or(start, |(i, _)| i);
    let hit: String = line[start..end].chars().take(AFTER).collect();
    let shown_end = start + hit.len();
    let rest: String = if shown_end == end {
        line[end..].chars().take(AFTER).collect()
    } else {
        String::new()
    };
    let lead = line[from..start].trim_start();
    Match {
        line: number,
        column: utf16_len(&line[..start]),
        length: utf16_len(&line[start..end]),
        preview_start: utf16_len(lead),
        preview_length: utf16_len(&hit),
        preview: format!("{lead}{hit}{}", rest.trim_end()),
    }
}

/// Matches in one text, line by line, up to `limit`. The flag tells whether
/// there are more.
pub fn search_text(re: &Regex, text: &str, limit: usize) -> (Vec<Match>, bool) {
    let mut out = Vec::new();
    for (number, line) in text.lines().enumerate() {
        let mut at = 0;
        while at <= line.len() {
            let Some(caps) = re.captures_at(line, at) else {
                break;
            };
            let m = caps.get(1).expect("the pattern has one group");
            if m.is_empty() {
                // "x*" matches everywhere; an empty match shows nothing.
                let Some(c) = line[m.end()..].chars().next() else {
                    break;
                };
                at = m.end() + c.len_utf8();
                continue;
            }
            if out.len() == limit {
                return (out, true);
            }
            out.push(match_at(line, number, m.start(), m.end()));
            at = m.end();
        }
    }
    (out, false)
}

pub fn search(
    root: &Path,
    query: &Query,
    limits: &Limits,
    cancel: &AtomicBool,
    on_file: &mut dyn FnMut(FileMatches),
) -> Result<Summary, String> {
    let re = compile(query)?;
    let started = Instant::now();
    let mut sum = Summary::default();
    let all = query.all_files;
    let filter = move |p: &Path| all || is_markdown(p);
    let stopped = walk::walk(root, limits.walk, cancel, &filter, &mut |path| {
        if cancel.load(Ordering::Relaxed) {
            return ControlFlow::Break(Stop::Cancelled);
        }
        if started.elapsed() > limits.max_time {
            return ControlFlow::Break(Stop::TimeLimit);
        }
        let len = fs::metadata(path).map_or(0, |m| m.len());
        if len > limits.max_file_bytes {
            sum.skipped_large += 1;
            return ControlFlow::Continue(());
        }
        let Ok(bytes) = fs::read(path) else {
            return ControlFlow::Continue(());
        };
        let Some(text) = decode_text(&bytes) else {
            sum.skipped_binary += 1;
            return ControlFlow::Continue(());
        };
        sum.files += 1;
        let room = limits.max_matches - sum.matches;
        let (matches, more) = search_text(&re, &text, limits.max_matches_per_file.min(room));
        if !matches.is_empty() {
            sum.files_with_matches += 1;
            sum.matches += matches.len();
            on_file(FileMatches {
                path: path.to_string_lossy().into_owned(),
                rel: walk::rel(root, path),
                matches,
                more,
            });
        }
        if sum.matches >= limits.max_matches {
            return ControlFlow::Break(Stop::MatchLimit);
        }
        ControlFlow::Continue(())
    });
    sum.stopped = stopped;
    Ok(sum)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testdir::TestDir;

    fn q(text: &str) -> Query {
        Query {
            text: text.into(),
            ..Default::default()
        }
    }
    fn hits(query: &Query, text: &str) -> Vec<(usize, usize, usize)> {
        let (m, _) = search_text(&compile(query).unwrap(), text, 100);
        m.into_iter()
            .map(|m| (m.line, m.column, m.length))
            .collect()
    }

    #[test]
    fn plain_text_ignores_case_and_special_characters() {
        assert_eq!(hits(&q("a.b"), "A.B axb\r\nxa.b"), [(0, 0, 3), (1, 1, 3)]);
        let exact = Query {
            case_sensitive: true,
            ..q("Ab")
        };
        assert_eq!(hits(&exact, "ab Ab"), [(0, 3, 2)]);
    }

    #[test]
    fn whole_word_finds_neighbours_too() {
        let word = Query {
            whole_word: true,
            ..q("cat")
        };
        assert_eq!(
            hits(&word, "cat cat concat cat_ (cat)\u{e9}cat"),
            [(0, 0, 3), (0, 4, 3), (0, 21, 3)]
        );
    }

    #[test]
    fn regex_and_columns_in_utf16() {
        let re = Query {
            regex: true,
            ..q(r"\d+")
        };
        assert_eq!(hits(&re, "\u{1f600} 12 é 3"), [(0, 3, 2), (0, 8, 1)]);
        let star = Query {
            regex: true,
            ..q("x*")
        };
        assert_eq!(hits(&star, "aéxxb"), [(0, 2, 2)]);
        for bad in ["(", "(?=x)", "a{999999999}"] {
            assert!(
                compile(&Query {
                    regex: true,
                    ..q(bad)
                })
                .is_err(),
                "{bad}"
            );
        }
        assert!(compile(&q("")).is_err());
    }

    #[test]
    fn preview_stays_short_and_keeps_the_match_position() {
        let line = format!("  {} needle {}", "é".repeat(500), "z".repeat(5000));
        let (m, _) = search_text(&compile(&q("needle")).unwrap(), &line, 10);
        let p = &m[0];
        let units: Vec<u16> = p.preview.encode_utf16().collect();
        let shown = String::from_utf16(&units[p.preview_start..p.preview_start + p.preview_length])
            .unwrap();
        assert_eq!(shown, "needle");
        assert!(units.len() < 250);
    }

    #[test]
    fn folder_search_streams_and_skips() {
        let d = TestDir::new();
        d.file("a.md", "needle\nneedle");
        d.file("b.md", b"needle\0binary");
        d.file("c.txt", "needle");
        d.file("sub/d.md", b"\xff\xfen\0e\0e\0d\0l\0e\0");
        d.file("big.md", "needle ".repeat(100));
        let limits = Limits {
            max_file_bytes: 500,
            ..Default::default()
        };
        let mut seen = Vec::new();
        let go = AtomicBool::new(false);
        let sum = search(d.path(), &q("needle"), &limits, &go, &mut |f| {
            seen.push(f.rel)
        })
        .unwrap();
        assert_eq!(seen, ["a.md", "sub/d.md"]);
        assert_eq!(
            (
                sum.matches,
                sum.skipped_binary,
                sum.skipped_large,
                sum.stopped
            ),
            (3, 1, 1, None)
        );

        let all = Query {
            all_files: true,
            ..q("needle")
        };
        let sum = search(d.path(), &all, &limits, &go, &mut |_| ()).unwrap();
        assert_eq!(sum.files_with_matches, 3);
    }

    #[test]
    fn stops_at_limits_and_on_cancel() {
        let d = TestDir::new();
        for i in 0..4 {
            d.file(&format!("{i}.md"), "x x x");
        }
        let go = AtomicBool::new(false);
        let run = |limits: Limits, cancel: &AtomicBool| {
            search(d.path(), &q("x"), &limits, cancel, &mut |_| ()).unwrap()
        };
        let few = Limits {
            max_matches: 5,
            ..Default::default()
        };
        let sum = run(few, &go);
        assert_eq!((sum.matches, sum.stopped), (5, Some(Stop::MatchLimit)));
        let quick = Limits {
            max_time: Duration::ZERO,
            ..Default::default()
        };
        assert_eq!(run(quick, &go).stopped, Some(Stop::TimeLimit));
        assert_eq!(
            run(Limits::default(), &AtomicBool::new(true)).stopped,
            Some(Stop::Cancelled)
        );
    }
}
