//! App lock state: whether the app is locked, and how long to wait after
//! repeated wrong passwords.
//!
//! The lock is enforced here in Rust, not only by hiding the screen: while
//! locked, every command that reads or writes user data is refused (see
//! `AppState::unlocked` in lib.rs). Scheduled backups keep running.

use std::time::{Duration, Instant};

/// Wrong passwords allowed before a wait is imposed.
pub const FREE_ATTEMPTS: u32 = 5;
pub const MIN_PASSWORD: usize = 6;
pub const IDLE_CHOICES: &[u32] = &[0, 5, 15, 30, 60];

#[derive(Debug, Default)]
pub struct Gate {
    pub locked: bool,
    failures: u32,
    retry_at: Option<Instant>,
}

/// Wait after `failures` wrong passwords: none for the first five, then
/// 30 seconds doubling each time, at most 15 minutes.
pub fn delay_for(failures: u32) -> Duration {
    if failures < FREE_ATTEMPTS {
        return Duration::ZERO;
    }
    let doublings = (failures - FREE_ATTEMPTS).min(5);
    Duration::from_secs((30u64 << doublings).min(15 * 60))
}

impl Gate {
    pub fn new(locked: bool) -> Self {
        Gate { locked, ..Default::default() }
    }

    /// Seconds to wait before another password attempt is accepted.
    pub fn retry_after(&self, now: Instant) -> u64 {
        match self.retry_at {
            Some(t) if t > now => (t - now).as_secs().max(1),
            _ => 0,
        }
    }

    pub fn record_failure(&mut self, now: Instant) {
        self.failures += 1;
        let d = delay_for(self.failures);
        self.retry_at = (!d.is_zero()).then(|| now + d);
    }

    pub fn record_success(&mut self) {
        self.failures = 0;
        self.retry_at = None;
    }
}

pub fn wait_message(secs: u64) -> String {
    if secs >= 60 {
        let m = secs.div_ceil(60);
        format!("Too many wrong passwords. Try again in {m} minute{}.", if m == 1 { "" } else { "s" })
    } else {
        format!("Too many wrong passwords. Try again in {secs} seconds.")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn delays_start_after_five_failures_and_cap() {
        assert_eq!(delay_for(4), Duration::ZERO);
        assert_eq!(delay_for(5), Duration::from_secs(30));
        assert_eq!(delay_for(6), Duration::from_secs(60));
        assert_eq!(delay_for(9), Duration::from_secs(480));
        assert_eq!(delay_for(10), Duration::from_secs(900));
        assert_eq!(delay_for(50), Duration::from_secs(900));
    }

    #[test]
    fn gate_counts_and_resets() {
        let now = Instant::now();
        let mut g = Gate::new(true);
        for _ in 0..4 {
            g.record_failure(now);
        }
        assert_eq!(g.retry_after(now), 0);
        g.record_failure(now);
        assert_eq!(g.retry_after(now), 30);
        assert_eq!(g.retry_after(now + Duration::from_secs(31)), 0);
        g.record_success();
        assert_eq!(g.retry_after(now), 0);
        g.record_failure(now);
        assert_eq!(g.retry_after(now), 0);
    }

    #[test]
    fn wait_messages() {
        assert_eq!(wait_message(30), "Too many wrong passwords. Try again in 30 seconds.");
        assert_eq!(wait_message(60), "Too many wrong passwords. Try again in 1 minute.");
        assert_eq!(wait_message(61), "Too many wrong passwords. Try again in 2 minutes.");
    }
}
