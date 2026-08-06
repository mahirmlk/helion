// Time-based animation engine: spinners, blink, pulse, typewriter and the
// shared monotonic clock. Animations advance by delta-time, never frame counts.

/// Built-in spinner frame sets.
pub fn spinner_frames(kind: &str) -> Vec<String> {
    match kind {
        "braille" => vec!["⠁", "⠂", "⠄", "⡀", "⢀", "⠠", "⠐", "⠈"],
        "arrows" => vec!["←", "↖", "↑", "↗", "→", "↘", "↓", "↙"],
        "line" => vec!["─", "━", "─", "━"],
        "bounce" => vec!["⣀", "⣠", "⣤", "⣦", "⣶", "⣷", "⣿"],
        "clock" => vec!["◜", "◝", "◞", "◟"],
        _ => vec!["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"],
    }
    .into_iter()
    .map(String::from)
    .collect()
}

pub struct Spinner {
    frames: Vec<String>,
    frame_duration_ms: f64,
    elapsed_ms: f64,
}

impl Spinner {
    pub fn new(frames: Vec<String>, fps: f64) -> Self {
        let frames = if frames.is_empty() {
            spinner_frames("dots")
        } else {
            frames
        };
        Spinner {
            frames,
            frame_duration_ms: if fps > 0.0 {
                1000.0 / fps
            } else {
                1000.0 / 12.0
            },
            elapsed_ms: 0.0,
        }
    }

    /// Advance by `dt_ms` and return the current glyph.
    pub fn advance(&mut self, dt_ms: f64) -> &str {
        self.elapsed_ms += dt_ms.max(0.0);
        self.frame()
    }

    pub fn frame(&self) -> &str {
        let n = self.frames.len();
        if n == 0 {
            return "";
        }
        let idx = ((self.elapsed_ms / self.frame_duration_ms) as usize) % n;
        &self.frames[idx]
    }

    pub fn index(&self) -> usize {
        let n = self.frames.len();
        if n == 0 {
            return 0;
        }
        ((self.elapsed_ms / self.frame_duration_ms) as usize) % n
    }
}

/// Two-phase on/off animation (e.g. a blinking caret).
pub struct Blink {
    period_ms: f64,
    on_fraction: f64,
    elapsed_ms: f64,
}

impl Blink {
    pub fn new(period_ms: f64, on_fraction: f64) -> Self {
        Blink {
            period_ms: period_ms.max(1.0),
            on_fraction: on_fraction.clamp(0.0, 1.0),
            elapsed_ms: 0.0,
        }
    }

    pub fn on(&self) -> bool {
        let phase = (self.elapsed_ms % self.period_ms) / self.period_ms;
        phase < self.on_fraction
    }

    pub fn advance(&mut self, dt_ms: f64) -> bool {
        self.elapsed_ms += dt_ms.max(0.0);
        self.on()
    }
}

/// Smooth 0..1..0 oscillation for emphasis.
pub struct Pulse {
    period_ms: f64,
    elapsed_ms: f64,
}

impl Pulse {
    pub fn new(period_ms: f64) -> Self {
        Pulse {
            period_ms: period_ms.max(1.0),
            elapsed_ms: 0.0,
        }
    }

    /// 0..1 value, peaking at the midpoint of each period.
    pub fn value(&self) -> f64 {
        let phase = (self.elapsed_ms % self.period_ms) / self.period_ms;
        0.5 - 0.5 * (2.0 * std::f64::consts::PI * phase).cos()
    }

    pub fn advance(&mut self, dt_ms: f64) -> f64 {
        self.elapsed_ms += dt_ms.max(0.0);
        self.value()
    }
}

/// Progressive text reveal (typing effect), time-driven.
pub struct Typewriter {
    text: String,
    chars_per_ms: f64,
    elapsed_ms: f64,
}

impl Typewriter {
    pub fn new(text: String, chars_per_second: f64) -> Self {
        Typewriter {
            text,
            chars_per_ms: if chars_per_second > 0.0 {
                chars_per_second / 1000.0
            } else {
                24.0 / 1000.0
            },
            elapsed_ms: 0.0,
        }
    }

    pub fn visible(&self) -> String {
        let count = ((self.elapsed_ms * self.chars_per_ms) as usize).min(self.text.chars().count());
        self.text.chars().take(count).collect()
    }

    pub fn advance(&mut self, dt_ms: f64) -> String {
        self.elapsed_ms += dt_ms.max(0.0);
        self.visible()
    }

    pub fn done(&self) -> bool {
        self.visible().chars().count() >= self.text.chars().count()
    }
}

/// Shared monotonic animation clock.
pub struct AnimationClock {
    now_ms: f64,
    ticks: u64,
}

impl AnimationClock {
    pub fn new() -> Self {
        AnimationClock {
            now_ms: 0.0,
            ticks: 0,
        }
    }

    pub fn tick(&mut self, dt_ms: f64) -> f64 {
        self.now_ms += dt_ms.max(0.0);
        self.ticks += 1;
        self.now_ms
    }

    pub fn now(&self) -> f64 {
        self.now_ms
    }
}

impl Default for AnimationClock {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spinner_cycles() {
        let mut s = Spinner::new(spinner_frames("dots"), 10.0);
        let a = s.advance(50.0).to_string();
        let b = s.advance(1000.0).to_string();
        assert_eq!(a, s.frame());
        assert!(!b.is_empty());
    }

    #[test]
    fn blink_oscillates() {
        let mut b = Blink::new(1000.0, 0.5);
        assert!(b.advance(0.0));
        assert!(!b.advance(600.0));
    }

    #[test]
    fn pulse_valleys() {
        let p = Pulse::new(1000.0);
        assert!((p.value() - 0.0).abs() < 1e-9);
    }
}
