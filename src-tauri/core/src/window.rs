//! The saved window geometry (`window.json`).

use serde::{Deserialize, Serialize};

/// Logical (DPI-independent) window geometry.
#[derive(Serialize, Deserialize, Default, Debug, PartialEq)]
pub struct WinState {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub maximized: bool,
    #[serde(default)]
    pub background: Option<[u8; 3]>,
}

/// Parses `#rrggbb`.
pub fn parse_hex_color(s: &str) -> Option<[u8; 3]> {
    let h = s.strip_prefix('#')?;
    if h.len() != 6 || !h.is_ascii() {
        return None;
    }
    let c = |i: usize| u8::from_str_radix(&h[i..i + 2], 16).ok();
    Some([c(0)?, c(2)?, c(4)?])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn window_json_from_0_1_0_still_loads() {
        let json = r#"{"x":10.0,"y":-20.5,"width":1180.0,"height":800.0,"maximized":false,"background":[18,18,21]}"#;
        let st: WinState = serde_json::from_str(json).unwrap();
        assert_eq!((st.x, st.y, st.width), (10.0, -20.5, 1180.0));
        assert_eq!(st.background, Some([18, 18, 21]));

        let older = r#"{"x":0.0,"y":0.0,"width":1180.0,"height":800.0,"maximized":true}"#;
        let st: WinState = serde_json::from_str(older).unwrap();
        assert!(st.maximized);
        assert_eq!(st.background, None);
    }

    #[test]
    fn colours() {
        assert_eq!(parse_hex_color("#0a10ff"), Some([10, 16, 255]));
        for bad in ["0a10ff", "#0a10f", "#gg0000", "#ééé", ""] {
            assert_eq!(parse_hex_color(bad), None, "{bad}");
        }
    }
}
