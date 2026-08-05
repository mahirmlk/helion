// Helion native addon — the Rust implementation of the `NativeCore` contract.
//
// This crate is a work-in-progress scaffold. The TypeScript fallback in
// packages/native/src/ts-core.ts is the active implementation until this addon
// is buildable on the developer's machine (requires the Rust MSVC toolchain +
// linker, i.e. Visual Studio Build Tools with the C++ workload).
//
// Build:  `bun run build:native` from the package root.
// Load:   src/loader.ts prefers the built `.node` and falls back to TS.

#![deny(clippy::all)]

use napi_derive::napi;

/// Count tokens in `text` using the same Unicode-aware heuristic as the
/// TypeScript `UnicodeTokenizer`. Returns a minimum of 1 for non-empty input.
#[napi]
pub fn count_tokens(text: String) -> u32 {
    if text.is_empty() {
        return 0;
    }
    let mut tokens: f64 = 0.0;
    let mut ascii_run: f64 = 0.0;
    let chars: Vec<char> = text.chars().collect();
    let mut i = 0usize;
    while i < chars.len() {
        let c = chars[i];
        if c.is_ascii() {
            ascii_run += 1.0;
            i += 1;
            continue;
        }
        tokens += (ascii_run / 4.0).ceil();
        ascii_run = 0.0;
        // Emoji / astral pairs already arrive as a single `char`.
        if is_cjk(c) {
            tokens += 1.0;
        } else {
            tokens += 0.5;
        }
        i += 1;
    }
    tokens += (ascii_run / 4.0).ceil();
    let total = tokens.ceil().max(1.0);
    total as u32
}

fn is_cjk(c: char) -> bool {
    let u = c as u32;
    (0x3040..=0x30ff).contains(&u)
        || (0x3400..=0x4dbf).contains(&u)
        || (0x4e00..=0x9fff).contains(&u)
        || (0xf900..=0xfaff).contains(&u)
        || (0xac00..=0xd7af).contains(&u)
        || (0xff00..=0xffef).contains(&u)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_ascii_at_4_per_token() {
        assert_eq!(count_tokens(String::from("")), 0);
        assert_eq!(count_tokens(String::from("abcd")), 1);
        assert_eq!(count_tokens(String::from("abcdefgh")), 2);
    }

    #[test]
    fn counts_cjk_heavier_than_ascii() {
        let cjk = count_tokens(String::from("汉字测试"));
        let ascii = count_tokens(String::from("abcd"));
        assert!(cjk > ascii);
    }

    #[test]
    fn counts_emoji() {
        assert_eq!(count_tokens(String::from("🚀🚀")), 2);
    }
}
