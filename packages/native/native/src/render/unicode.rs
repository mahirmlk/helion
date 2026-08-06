// Unicode engine: glyph width, text wrapping and hashing.
//
// Matches packages/native/src/render/unicode.ts so both backends agree on
// column counts for emoji, CJK, Nerd Font glyphs and combining marks.

/// Width of a single character: 0 (combining/ZWJ), 1 (narrow) or 2 (wide).
pub fn char_width(ch: char) -> u8 {
    let code = ch as u32;
    if code == 0x200d || code == 0xfe0e || code == 0xfe0f {
        return 0;
    }
    if (0x0300..=0x036f).contains(&code)
        || (0x1ab0..=0x1aff).contains(&code)
        || (0x20d0..=0x20ff).contains(&code)
        || (0xfe20..=0xfe2f).contains(&code)
    {
        return 0;
    }
    // Emoji.
    if (0x1f000..=0x1faff).contains(&code)
        || (0x1f300..=0x1f64f).contains(&code)
        || (0x1f680..=0x1f6ff).contains(&code)
    {
        return 2;
    }
    // East Asian wide / fullwidth.
    if (0x1100..=0x115f).contains(&code)
        || (0x2e80..=0x9ffc).contains(&code)
        || (0xac00..=0xd7a3).contains(&code)
        || (0xf900..=0xfaff).contains(&code)
        || (0xff01..=0xff60).contains(&code)
        || (0xffe0..=0xffe6).contains(&code)
    {
        return 2;
    }
    if code == 0x00a0 || code == 0x3000 {
        return 1;
    }
    1
}

/// Total display width of a string in terminal columns.
pub fn measure_width(text: &str) -> u32 {
    text.chars().map(|c| char_width(c) as u32).sum()
}

/// Hard-wrap a string to `width` columns using true glyph widths.
pub fn wrap_text(text: &str, width: u32) -> Vec<String> {
    if width == 0 {
        return Vec::new();
    }
    let mut lines: Vec<String> = Vec::new();
    let mut line = String::new();
    let mut line_w: u32 = 0;
    for ch in text.chars() {
        if ch == '\n' {
            lines.push(std::mem::take(&mut line));
            line_w = 0;
            continue;
        }
        let cw = char_width(ch) as u32;
        if line_w + cw > width {
            lines.push(std::mem::take(&mut line));
            if ch == ' ' {
                line_w = 0;
            } else {
                line.push(ch);
                line_w = cw;
            }
        } else {
            line.push(ch);
            line_w += cw;
        }
    }
    lines.push(line);
    lines
}

/// Number of terminal rows a block covers at `width`.
pub fn count_lines(text: &str, width: u32) -> u32 {
    if text.is_empty() || width == 0 {
        return 0;
    }
    let mut n = 0u32;
    for line in text.split('\n') {
        let cols = measure_width(line);
        n += (cols / width).max(1);
    }
    n
}

/// FNV-1a 32-bit hash — cheap, deterministic content fingerprint.
pub fn fnv1a(input: &str) -> u32 {
    let mut h: u32 = 0x811c9dc5;
    for &byte in input.as_bytes() {
        h ^= byte as u32;
        h = h.wrapping_mul(0x01000193);
    }
    h
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn emoji_and_cjk_are_wide() {
        assert_eq!(char_width('汉'), 2);
        assert_eq!(char_width('🚀'), 2);
        assert_eq!(char_width('a'), 1);
        assert_eq!(char_width('\u{0301}'), 0);
    }

    #[test]
    fn wrap_respects_wide_glyphs() {
        let lines = wrap_text("你好世界", 4);
        assert_eq!(lines.join("|"), "你好|世界");
    }

    #[test]
    fn fnv1a_is_stable() {
        assert_eq!(fnv1a("hello"), fnv1a("hello"));
        assert_ne!(fnv1a("hello"), fnv1a("world"));
    }
}
