// Motion design: easing curves, tween and spring physics.
//
// Time-based (delta-time) motion so speed is independent of frame rate.

/// Named easing functions (matching ./motion.ts).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Easing {
    Linear,
    EaseInQuad,
    EaseOutQuad,
    EaseInOutQuad,
    EaseInCubic,
    EaseOutCubic,
    EaseInOutCubic,
    EaseInOutSine,
    EaseOutBack,
    EaseOutElastic,
}

impl Default for Easing {
    fn default() -> Self {
        Easing::EaseOutCubic
    }
}

impl std::str::FromStr for Easing {
    type Err = ();

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s {
            "linear" => Ok(Easing::Linear),
            "easeInQuad" => Ok(Easing::EaseInQuad),
            "easeOutQuad" => Ok(Easing::EaseOutQuad),
            "easeInOutQuad" => Ok(Easing::EaseInOutQuad),
            "easeInCubic" => Ok(Easing::EaseInCubic),
            "easeOutCubic" => Ok(Easing::EaseOutCubic),
            "easeInOutCubic" => Ok(Easing::EaseInOutCubic),
            "easeInOutSine" => Ok(Easing::EaseInOutSine),
            "easeOutBack" => Ok(Easing::EaseOutBack),
            "easeOutElastic" => Ok(Easing::EaseOutElastic),
            _ => Err(()),
        }
    }
}

pub fn clamp01(t: f64) -> f64 {
    t.clamp(0.0, 1.0)
}

/// Apply an easing to a clamped 0..1 progress value.
pub fn ease(name: Easing, t: f64) -> f64 {
    let t = clamp01(t);
    match name {
        Easing::Linear => t,
        Easing::EaseInQuad => t * t,
        Easing::EaseOutQuad => t * (2.0 - t),
        Easing::EaseInOutQuad => {
            if t < 0.5 {
                2.0 * t * t
            } else {
                -1.0 + (4.0 - 2.0 * t) * t
            }
        }
        Easing::EaseInCubic => t * t * t,
        Easing::EaseOutCubic => {
            let t = t - 1.0;
            t * t * t + 1.0
        }
        Easing::EaseInOutCubic => {
            if t < 0.5 {
                4.0 * t * t * t
            } else {
                let t = t - 1.0;
                (t) * (2.0 * t) * (2.0 * t) + 1.0
            }
        }
        Easing::EaseInOutSine => -(f64::cos(std::f64::consts::PI * t) - 1.0) / 2.0,
        Easing::EaseOutBack => {
            let c1 = 1.70158;
            let c3 = c1 + 1.0;
            1.0 + c3 * (t - 1.0).powi(3) + c1 * (t - 1.0).powi(2)
        }
        Easing::EaseOutElastic => {
            let c4 = (2.0 * std::f64::consts::PI) / 3.0;
            if t == 0.0 {
                0.0
            } else if t == 1.0 {
                1.0
            } else {
                2.0_f64.powf(-10.0 * t) * f64::sin((t * 10.0 - 0.75) * c4) + 1.0
            }
        }
    }
}

/// Interpolates a single number over time with an easing curve.
pub struct Tween {
    pub from: f64,
    pub to: f64,
    pub duration_ms: f64,
    pub easing: Easing,
    pub elapsed_ms: f64,
}

impl Tween {
    pub fn new(from: f64, to: f64, duration_ms: f64, easing: Easing) -> Self {
        Tween {
            from,
            to,
            duration_ms: duration_ms.max(0.0),
            easing,
            elapsed_ms: 0.0,
        }
    }

    pub fn progress(&self) -> f64 {
        if self.duration_ms == 0.0 {
            1.0
        } else {
            clamp01(self.elapsed_ms / self.duration_ms)
        }
    }

    pub fn value(&self) -> f64 {
        self.from + (self.to - self.from) * ease(self.easing, self.progress())
    }

    /// Advance by `dt_ms` and return the interpolated value.
    pub fn advance(&mut self, dt_ms: f64) -> f64 {
        self.elapsed_ms = (self.elapsed_ms + dt_ms.max(0.0)).min(self.duration_ms);
        self.value()
    }

    pub fn done(&self) -> bool {
        self.elapsed_ms >= self.duration_ms
    }
}

/// Damped-harmonic-oscillator spring (velocity-based).
pub struct Spring {
    target: f64,
    pos: f64,
    vel: f64,
    stiffness: f64,
    damping: f64,
    mass: f64,
}

pub const DEFAULT_STIFFNESS: f64 = 180.0;
pub const DEFAULT_DAMPING: f64 = 14.0;
pub const DEFAULT_MASS: f64 = 1.0;

impl Spring {
    pub fn new(
        target: f64,
        stiffness: f64,
        damping: f64,
        mass: f64,
        initial_value: f64,
        initial_velocity: f64,
    ) -> Self {
        Spring {
            target,
            pos: initial_value,
            vel: initial_velocity,
            stiffness,
            damping,
            mass,
        }
    }

    pub fn advance(&mut self, dt_ms: f64) -> f64 {
        let dt = (dt_ms.max(0.0) / 1000.0).min(0.05);
        let acc =
            (-self.stiffness * (self.pos - self.target) - self.damping * self.vel) / self.mass;
        self.vel += acc * dt;
        self.pos += self.vel * dt;
        self.pos
    }

    pub fn value(&self) -> f64 {
        self.pos
    }

    pub fn set_target(&mut self, target: f64) {
        self.target = target;
    }

    pub fn settled(&self, tolerance: f64) -> bool {
        (self.pos - self.target).abs() < tolerance && self.vel.abs() < tolerance
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tween_eases_and_completes() {
        let mut tween = Tween::new(0.0, 100.0, 1000.0, Easing::EaseOutCubic);
        assert!((tween.advance(500.0) - 100.0 * ease(Easing::EaseOutCubic, 0.5)).abs() < 1e-9);
        assert!(!tween.done());
        tween.advance(500.0);
        assert!(tween.done());
        assert!((tween.value() - 100.0).abs() < 1e-9);
    }

    #[test]
    fn spring_settles() {
        let mut spring = Spring::new(10.0, 200.0, 20.0, 1.0, 0.0, 0.0);
        for _ in 0..200 {
            spring.advance(16.0);
        }
        assert!(spring.settled(0.01));
        assert!((spring.value() - 10.0).abs() < 0.01);
    }

    #[test]
    fn easing_bounds() {
        assert_eq!(ease(Easing::Linear, 0.0), 0.0);
        assert_eq!(ease(Easing::Linear, 1.0), 1.0);
        assert!((0.0..=1.0).contains(&ease(Easing::EaseInOutCubic, 0.7)));
    }
}
