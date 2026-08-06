// Helion native addon — the Rust implementation of the `NativeCore` and
// `RenderCore` contracts.
//
// This crate is a work-in-progress scaffold. The TypeScript fallback in
// packages/native/src/ts-core.ts (and packages/native/src/render/ts-render.ts)
// is the active implementation until this addon is buildable on the
// developer's machine (requires the Rust MSVC toolchain + linker, i.e. Visual
// Studio Build Tools with the C++ workload).
//
// Build:  `bun run build:native` from the package root.
// Load:   src/loader.ts prefers the built `.node` and falls back to TS.

#![deny(clippy::all)]

pub mod render;

use napi::bindgen_prelude::*;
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

// --- Rendering engine napi surface -------------------------------------------

/// Parse an easing name into its enum variant (defaults to easeOutCubic).
fn easing_from(s: String) -> render::motion::Easing {
    s.parse::<render::motion::Easing>().unwrap_or_default()
}

/// Measure the display width of a string (emoji/CJK aware).
#[napi]
pub fn measure_width(text: String) -> u32 {
    render::unicode::measure_width(&text)
}

/// Hard-wrap text to a column width using true glyph widths.
#[napi]
pub fn wrap_text(text: String, width: u32) -> Vec<String> {
    render::unicode::wrap_text(&text, width)
}

/// Apply an easing curve to a clamped 0..1 progress value.
#[napi]
pub fn ease(name: String, t: f64) -> f64 {
    render::motion::ease(easing_from(name), t)
}

/// FNV-1a content fingerprint (string) for render-cache keys.
#[napi]
pub fn fnv1a_hash(input: String) -> u32 {
    render::unicode::fnv1a(&input)
}

/// A double-buffered screen the TypeScript side renders into; only changed
/// cells are returned by `present`.
#[napi]
pub struct Screen {
    inner: render::DoubleBuffer,
}

#[napi]
impl Screen {
    #[napi(constructor)]
    pub fn new(cols: u32, rows: u32) -> Self {
        Screen {
            inner: render::DoubleBuffer::new(cols, rows),
        }
    }

    #[napi]
    pub fn resize(&mut self, cols: u32, rows: u32) {
        self.inner.resize(cols, rows);
    }

    #[napi]
    pub fn put(&mut self, row: u32, col: u32, text: String) {
        self.inner
            .back
            .put(row, col, &text, &render::Style::default());
    }

    #[napi]
    pub fn clear(&mut self) {
        self.inner.back.clear(&render::Style::default());
    }

    /// Returns a JSON array of `{row, col, cells: [{text, style}]}` patches,
    /// or an empty string when nothing changed.
    #[napi]
    pub fn present(&mut self) -> String {
        match self.inner.present() {
            Some(patches) => serde_json::to_string(&patches).unwrap_or_else(|_| "[]".into()),
            None => String::new(),
        }
    }

    #[napi]
    pub fn dirty_count(&self) -> u32 {
        self.inner.dirty_count()
    }
}

/// A frame scheduler that paces the render loop (idle/streaming/animation/none).
#[napi]
pub struct FrameScheduler {
    inner: render::scheduler::FrameScheduler,
}

#[napi]
impl FrameScheduler {
    #[napi(constructor)]
    pub fn new(mode: Option<String>) -> Self {
        let inner = match mode.as_deref() {
            Some("idle") => render::scheduler::FrameScheduler::new(render::scheduler::Mode::Idle),
            Some("streaming") => {
                render::scheduler::FrameScheduler::new(render::scheduler::Mode::Streaming)
            }
            Some("none") => render::scheduler::FrameScheduler::new(render::scheduler::Mode::None),
            _ => render::scheduler::FrameScheduler::new(render::scheduler::Mode::Animation),
        };
        FrameScheduler { inner }
    }

    #[napi]
    pub fn set_mode(&mut self, mode: String) {
        self.inner.set_mode(parse_mode(&mode));
    }

    #[napi]
    pub fn should_render(&mut self, dt_ms: f64) -> bool {
        self.inner.should_render(dt_ms)
    }

    #[napi]
    pub fn poke(&mut self) -> bool {
        self.inner.poke()
    }

    #[napi]
    pub fn stats(&self) -> Vec<f64> {
        let (interval, frames, dropped) = self.inner.stats();
        vec![interval, frames as f64, dropped as f64]
    }
}

fn parse_mode(mode: &str) -> render::scheduler::Mode {
    match mode {
        "idle" => render::scheduler::Mode::Idle,
        "streaming" => render::scheduler::Mode::Streaming,
        "none" => render::scheduler::Mode::None,
        _ => render::scheduler::Mode::Animation,
    }
}

/// A time-based spinner (frame set + delta-time advancement).
#[napi]
pub struct Spinner {
    inner: render::animation::Spinner,
}

#[napi]
impl Spinner {
    #[napi(constructor)]
    pub fn new(frames: Vec<String>, fps: f64) -> Self {
        Spinner {
            inner: render::animation::Spinner::new(frames, fps),
        }
    }

    #[napi]
    pub fn advance(&mut self, dt_ms: f64) -> String {
        self.inner.advance(dt_ms).to_string()
    }
}

/// A single-value tween with easing.
#[napi]
pub struct Tween {
    inner: render::motion::Tween,
}

#[napi]
impl Tween {
    #[napi(constructor)]
    pub fn new(from: f64, to: f64, duration_ms: f64, easing: String) -> Self {
        Tween {
            inner: render::motion::Tween::new(from, to, duration_ms, easing_from(easing)),
        }
    }

    #[napi]
    pub fn advance(&mut self, dt_ms: f64) -> f64 {
        self.inner.advance(dt_ms)
    }

    #[napi]
    pub fn value(&self) -> f64 {
        self.inner.value()
    }

    #[napi]
    pub fn done(&self) -> bool {
        self.inner.done()
    }
}

/// A damped-harmonic-oscillator spring.
#[napi]
pub struct Spring {
    inner: render::motion::Spring,
}

#[napi]
impl Spring {
    #[napi(constructor)]
    pub fn new(target: f64, stiffness: f64, damping: f64, mass: f64, initial_value: f64) -> Self {
        Spring {
            inner: render::motion::Spring::new(
                target,
                stiffness,
                damping,
                mass,
                initial_value,
                0.0,
            ),
        }
    }

    #[napi]
    pub fn advance(&mut self, dt_ms: f64) -> f64 {
        self.inner.advance(dt_ms)
    }

    #[napi]
    pub fn value(&self) -> f64 {
        self.inner.value()
    }

    #[napi]
    pub fn settled(&self) -> bool {
        self.inner.settled(0.001)
    }
}

/// An LRU render cache keyed by content fingerprint.
#[napi]
pub struct RenderCache {
    inner: render::cache::RenderCache<String>,
}

#[napi]
impl RenderCache {
    #[napi(constructor)]
    pub fn new(capacity: u32) -> Self {
        RenderCache {
            inner: render::cache::RenderCache::new(capacity as usize),
        }
    }

    #[napi]
    pub fn get(&mut self, key: String) -> Option<String> {
        self.inner.get(&key).cloned()
    }

    #[napi]
    pub fn set(&mut self, key: String, value: String) {
        self.inner.set(key, value);
    }

    #[napi]
    pub fn stats(&self) -> Vec<f64> {
        let (hits, misses, evictions, rate) = self.inner.stats();
        vec![hits as f64, misses as f64, evictions as f64, rate]
    }
}

/// Detect the terminal from environment variables.
#[napi]
pub fn detect_terminal(env_json: String) -> String {
    let env: serde_json::Value = serde_json::from_str(&env_json).unwrap_or_default();
    let pairs: Vec<(&str, &str)> = env
        .as_object()
        .map(|o| {
            o.iter()
                .filter_map(|(k, v)| v.as_str().map(|s| (k.as_str(), s)))
                .collect()
        })
        .unwrap_or_default();
    let info = render::terminal::detect(&pairs);
    serde_json::json!({
        "kind": format!("{:?}", info.kind),
        "name": info.name,
        "capabilities": {
            "truecolor": info.capabilities.truecolor,
            "hyperlinks": info.capabilities.hyperlinks,
            "kittyKeyboard": info.capabilities.kitty_keyboard,
            "unicode": info.capabilities.unicode,
            "mouse": info.capabilities.mouse,
        },
    })
    .to_string()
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

    #[test]
    fn render_engine_surface_compiles() {
        assert_eq!(measure_width(String::from("汉")), 2);
        assert_eq!(ease(String::from("linear"), 0.5), 0.5);
    }
}
