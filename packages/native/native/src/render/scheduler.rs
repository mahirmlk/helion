// Frame scheduler — paces the rendering loop and coalesces burst updates.
//
// Modes: idle (~10 FPS), streaming (~30 FPS), animation (60 FPS) and `none`
// (suspended; a frame is never due until the mode changes).

/// Target frame interval (ms) per mode.
pub fn frame_interval_ms(mode: Mode) -> f64 {
    match mode {
        Mode::Idle => 1000.0 / 10.0,
        Mode::Streaming => 1000.0 / 30.0,
        Mode::Animation => 1000.0 / 60.0,
        Mode::None => f64::INFINITY,
    }
}

/// Frames slower than this are flagged as dropped/hitches.
pub const MAX_FRAME_TIME_MS: f64 = 50.0;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    Idle,
    Streaming,
    Animation,
    None,
}

pub struct FrameScheduler {
    mode: Mode,
    accumulator_ms: f64,
    frame_count: u64,
    dropped: u64,
    last_due_ms: f64,
    render_time_ms: f64,
    dirty_rows: u32,
}

impl FrameScheduler {
    pub fn new(mode: Mode) -> Self {
        FrameScheduler {
            mode,
            accumulator_ms: 0.0,
            frame_count: 0,
            dropped: 0,
            last_due_ms: 0.0,
            render_time_ms: 0.0,
            dirty_rows: 0,
        }
    }

    pub fn set_mode(&mut self, mode: Mode) {
        self.mode = mode;
        self.accumulator_ms = 0.0;
    }

    pub fn mode(&self) -> Mode {
        self.mode
    }

    pub fn interval_ms(&self) -> f64 {
        frame_interval_ms(self.mode)
    }

    /// Returns true when a frame is due for the given delta-time.
    pub fn should_render(&mut self, dt_ms: f64) -> bool {
        if dt_ms <= 0.0 {
            return false;
        }
        let interval = self.interval_ms();
        if !interval.is_finite() {
            return false;
        }
        self.accumulator_ms += dt_ms;
        if self.accumulator_ms >= interval {
            let missed = (self.accumulator_ms / interval).floor() as u64 - 1;
            self.dropped = self.dropped.saturating_add(missed);
            self.accumulator_ms %= interval;
            if dt_ms > MAX_FRAME_TIME_MS {
                self.dropped = self.dropped.saturating_add(1);
            }
            self.frame_count += 1;
            self.last_due_ms = dt_ms;
            true
        } else {
            false
        }
    }

    /// Record the cost of the frame just rendered.
    pub fn complete_frame(&mut self, render_time_ms: f64, dirty_rows: u32) {
        self.render_time_ms = render_time_ms;
        self.dirty_rows = dirty_rows;
    }

    /// Force a frame (no-op in None mode).
    pub fn poke(&mut self) -> bool {
        if self.mode == Mode::None {
            return false;
        }
        self.last_due_ms = 0.0;
        true
    }

    pub fn stats(&self) -> (f64, u64, u64) {
        (self.interval_ms(), self.frame_count, self.dropped)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn animation_mode_renders_every_16ms() {
        let mut s = FrameScheduler::new(Mode::Animation);
        assert!(!s.should_render(15.0));
        assert!(s.should_render(1.0)); // accumulated 16ms
    }

    #[test]
    fn none_mode_never_renders() {
        let mut s = FrameScheduler::new(Mode::None);
        assert!(!s.should_render(1000.0));
        assert!(!s.poke());
    }

    #[test]
    fn idle_mode_coalesces_bursts() {
        let mut s = FrameScheduler::new(Mode::Idle);
        // 1000ms of updates in one call -> at most a couple of frames.
        s.should_render(1000.0);
        assert!(s.frame_count <= 2);
    }
}
