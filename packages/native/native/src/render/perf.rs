// Performance monitor — frame pacing, render cost and dirty-region telemetry.

const WINDOW: usize = 60;

pub struct FrameSample {
    pub render_time_ms: f64,
    pub dirty_rows: u32,
}

pub struct PerformanceMonitor {
    render_times: Vec<f64>,
    frame_times: Vec<f64>,
    dirty_total: u64,
    dirty_samples: u64,
}

impl PerformanceMonitor {
    pub fn new() -> Self {
        PerformanceMonitor {
            render_times: Vec::with_capacity(WINDOW),
            frame_times: Vec::with_capacity(WINDOW),
            dirty_total: 0,
            dirty_samples: 0,
        }
    }

    pub fn begin_frame(&mut self, now_ms: f64) {
        if self.frame_times.len() >= WINDOW {
            self.frame_times.remove(0);
        }
        self.frame_times.push(now_ms);
    }

    pub fn end_frame(&mut self, render_time_ms: f64, dirty_rows: u32) {
        if self.render_times.len() >= WINDOW {
            self.render_times.remove(0);
        }
        self.render_times.push(render_time_ms);
        self.dirty_total += dirty_rows as u64;
        self.dirty_samples += 1;
    }

    pub fn fps(&self) -> f64 {
        if self.frame_times.len() < 2 {
            return 0.0;
        }
        let first = self.frame_times[0];
        let last = *self.frame_times.last().unwrap();
        let span = (last - first).max(1.0);
        (self.frame_times.len() as f64 - 1.0) * 1000.0 / span
    }

    pub fn avg_render_time_ms(&self) -> f64 {
        if self.render_times.is_empty() {
            return 0.0;
        }
        self.render_times.iter().sum::<f64>() / self.render_times.len() as f64
    }

    pub fn avg_dirty_rows(&self) -> f64 {
        if self.dirty_samples == 0 {
            0.0
        } else {
            self.dirty_total as f64 / self.dirty_samples as f64
        }
    }
}

impl Default for PerformanceMonitor {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fps_over_window() {
        let mut m = PerformanceMonitor::new();
        for i in 0..30 {
            m.begin_frame(i as f64 * 16.0);
            m.end_frame(1.0, 2);
        }
        assert!((m.fps() - 62.5).abs() < 1.0);
        assert_eq!(m.avg_dirty_rows(), 2.0);
    }
}
