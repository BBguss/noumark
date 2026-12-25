//! Text encodings. A file is written back in the encoding it was read in, and a
//! file that can't be decoded without loss is never written at all.

use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq)]
pub enum Encoding {
    #[serde(rename = "utf-8")]
    Utf8,
    #[serde(rename = "utf-8-bom")]
    Utf8Bom,
    #[serde(rename = "utf-16le")]
    Utf16Le,
    #[serde(rename = "utf-16be")]
    Utf16Be,
    #[serde(rename = "windows-1252")]
    Windows1252,
}

#[derive(Debug, PartialEq)]
pub struct Decoded {
    pub text: String,
    pub encoding: Encoding,
    /// Parts were replaced or it isn't text: writing it back would damage the file.
    pub lossy: bool,
}

const BOM8: &[u8] = &[0xEF, 0xBB, 0xBF];
const BOM16LE: &[u8] = &[0xFF, 0xFE];
const BOM16BE: &[u8] = &[0xFE, 0xFF];

/// Windows-1252 for 0x80..=0x9F. The five bytes without a character are 0.
const CP1252: [u16; 32] = [
    0x20AC, 0, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021, 0x02C6, 0x2030, 0x0160, 0x2039,
    0x0152, 0, 0x017D, 0, 0, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014, 0x02DC,
    0x2122, 0x0161, 0x203A, 0x0153, 0, 0x017E, 0x0178,
];

pub fn decode(bytes: &[u8]) -> Decoded {
    if let Some(rest) = bytes.strip_prefix(BOM16LE) {
        return decode_utf16(rest, Encoding::Utf16Le, u16::from_le_bytes);
    }
    if let Some(rest) = bytes.strip_prefix(BOM16BE) {
        return decode_utf16(rest, Encoding::Utf16Be, u16::from_be_bytes);
    }
    let (rest, encoding) = match bytes.strip_prefix(BOM8) {
        Some(rest) => (rest, Encoding::Utf8Bom),
        None => (bytes, Encoding::Utf8),
    };
    if let Ok(text) = std::str::from_utf8(rest) {
        return Decoded {
            text: text.to_string(),
            encoding,
            lossy: rest.contains(&0),
        };
    }
    if encoding == Encoding::Utf8 {
        if let Some(text) = decode_1252(rest) {
            return Decoded {
                text,
                encoding: Encoding::Windows1252,
                lossy: false,
            };
        }
    }
    Decoded {
        text: String::from_utf8_lossy(rest).into_owned(),
        encoding,
        lossy: true,
    }
}

fn decode_utf16(bytes: &[u8], encoding: Encoding, unit: fn([u8; 2]) -> u16) -> Decoded {
    let units = bytes.chunks_exact(2).map(|c| unit([c[0], c[1]]));
    let mut lossy = bytes.len() % 2 != 0;
    let text = char::decode_utf16(units)
        .map(|r| {
            lossy |= matches!(r, Err(_) | Ok('\0'));
            r.unwrap_or(char::REPLACEMENT_CHARACTER)
        })
        .collect();
    Decoded {
        text,
        encoding,
        lossy,
    }
}

/// Files from before UTF-8 became common. `None` if the bytes look like damaged
/// UTF-8 or like something that isn't text.
fn decode_1252(bytes: &[u8]) -> Option<String> {
    let mut rest = bytes;
    while let Err(e) = std::str::from_utf8(rest) {
        if !rest[..e.valid_up_to()].is_ascii() {
            return None;
        }
        rest = &rest[(e.valid_up_to() + e.error_len().unwrap_or(1)).min(rest.len())..];
    }
    if !rest.is_ascii() {
        return None;
    }
    bytes.iter().map(|&b| char_1252(b)).collect()
}

fn char_1252(b: u8) -> Option<char> {
    match b {
        b'\t' | b'\n' | b'\r' | 0x0C | 0x20..=0x7E | 0xA0..=0xFF => Some(b as char),
        0x80..=0x9F => match CP1252[usize::from(b - 0x80)] {
            0 => None,
            c => char::from_u32(c.into()),
        },
        _ => None,
    }
}

/// The bytes of a file, or the first character the encoding doesn't have.
pub fn encode(text: &str, encoding: Encoding) -> Result<Vec<u8>, char> {
    let utf16 = |bom: &[u8], unit: fn(u16) -> [u8; 2]| {
        let units = text.encode_utf16().flat_map(unit);
        bom.iter().copied().chain(units).collect()
    };
    Ok(match encoding {
        Encoding::Utf8 => text.as_bytes().to_vec(),
        Encoding::Utf8Bom => [BOM8, text.as_bytes()].concat(),
        Encoding::Utf16Le => utf16(BOM16LE, u16::to_le_bytes),
        Encoding::Utf16Be => utf16(BOM16BE, u16::to_be_bytes),
        Encoding::Windows1252 => text.chars().map(byte_1252).collect::<Result<_, _>>()?,
    })
}

fn byte_1252(c: char) -> Result<u8, char> {
    let code = u32::from(c);
    if code < 0x80 || (0xA0..=0xFF).contains(&code) {
        return Ok(code as u8);
    }
    CP1252
        .iter()
        .position(|&x| x != 0 && u32::from(x) == code)
        .map(|i| i as u8 + 0x80)
        .ok_or(c)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn round_trip(bytes: &[u8], encoding: Encoding, text: &str) {
        let d = decode(bytes);
        assert_eq!(d.text, text);
        assert_eq!(d.encoding, encoding);
        assert!(!d.lossy, "{bytes:?}");
        assert_eq!(encode(&d.text, d.encoding).unwrap(), bytes);
    }

    #[test]
    fn every_encoding_is_written_back_byte_for_byte() {
        round_trip(b"", Encoding::Utf8, "");
        round_trip(
            "caf\u{e9} \u{1f600}\r\n".as_bytes(),
            Encoding::Utf8,
            "caf\u{e9} \u{1f600}\r\n",
        );
        round_trip(b"\xEF\xBB\xBF# a\n", Encoding::Utf8Bom, "# a\n");
        round_trip(b"\xFF\xFEa\0\xAC\x20", Encoding::Utf16Le, "a\u{20ac}");
        round_trip(b"\xFE\xFF\0a\x20\xAC", Encoding::Utf16Be, "a\u{20ac}");
        round_trip(
            b"caf\xE9 \x93x\x94",
            Encoding::Windows1252,
            "caf\u{e9} \u{201c}x\u{201d}",
        );
    }

    #[test]
    fn windows_1252_is_lossless_for_every_character_it_has() {
        for b in 0x80..=0xFFu8 {
            if let Some(c) = char_1252(b) {
                assert_eq!(byte_1252(c), Ok(b));
            }
        }
    }

    #[test]
    fn what_cannot_be_decoded_is_marked() {
        for bytes in [
            &b"\x89PNG\r\n\x1a\n\0\0"[..],
            b"text\0text",
            b"caf\xC3\xA9 and a broken byte \xE9.",
            b"\x81\x8D",
            b"\xFF\xFEa\0b",
            b"\xFF\xFE\x00\xD8",
            b"\xEF\xBB\xBF\xE9",
        ] {
            assert!(decode(bytes).lossy, "{bytes:?}");
        }
    }

    #[test]
    fn names_the_character_that_does_not_fit() {
        assert_eq!(encode("a\u{2192}b", Encoding::Windows1252), Err('\u{2192}'));
    }
}
