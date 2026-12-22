use crate::round;
#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;
use wubl_mixer::{BLOCK, RATE};

const FRAMES: f64 = BLOCK as f64;
const HZ: f64 = RATE as f64;
const WINDOW: f64 = 32.0;

/// Give export its own timeline, ten seconds past the live scheduler.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn render_base(frontier: f64) -> f64 {
    ((frontier + 10.0 * HZ) / FRAMES).ceil() * FRAMES
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn timeline_start(start: f64, end: f64) -> Option<f64> {
    let clamped = if start <= 0.0 { 0.0 } else { start };
    (end > clamped).then_some(clamped)
}

/// A stalled page delays both checks and replies. Charge only the time
/// during which the host could have observed a reply.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub struct RenderCursor {
    stall_ms: f64,
    page_delay: f64,
    last_check: f64,
    last_progress: f64,
    replies: f64,
    total: f64,
    per_block: f64,
    flushed: f64,
    last_block: f64,
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
impl RenderCursor {
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen(constructor))]
    pub fn new(now: f64, stall_ms: f64, page_delay: f64) -> Self {
        Self {
            stall_ms,
            page_delay,
            last_check: now,
            last_progress: now,
            replies: 0.0,
            total: 0.0,
            per_block: 0.0,
            flushed: 0.0,
            last_block: -1.0,
        }
    }

    pub fn progress(&mut self, now: f64) {
        self.replies += 1.0;
        self.last_progress = now;
    }

    pub fn replies(&self) -> f64 {
        self.replies
    }

    pub fn stalled(&mut self, now: f64) -> bool {
        let gap = now - self.last_check;
        self.last_check = now;
        if gap > self.page_delay {
            self.last_progress += gap;
        }
        now - self.last_progress > self.stall_ms
    }

    pub fn since_progress(&self, now: f64) -> Option<f64> {
        (self.replies > 0.0).then(|| round(now - self.last_progress))
    }

    pub fn schedule(&mut self, body_frames: f64, tail_seconds: f64, per_block: u32) {
        self.total = body_frames + round(tail_seconds * HZ);
        self.per_block = f64::from(per_block);
    }

    pub fn frames(&self) -> f64 {
        self.total
    }

    pub fn blocks(&self) -> f64 {
        (self.total / FRAMES).ceil()
    }

    pub fn block_frames(&self) -> u32 {
        BLOCK as u32
    }

    pub fn flush(&mut self, block: f64) {
        self.flushed += 1.0;
        self.last_block = self.last_block.max(block);
    }

    pub fn rendered(&self) -> f64 {
        self.total.min(self.flushed * FRAMES)
    }

    pub fn last_block(&self) -> f64 {
        self.last_block
    }

    /// Keep a bounded number of outstanding replies, regardless of the
    /// order in which the modules and bus chains complete.
    pub fn backpressure(&self, sent: f64, received: f64) -> bool {
        sent * self.per_block - received > WINDOW * self.per_block.max(1.0)
    }

    pub fn draining(&self, received: f64) -> bool {
        received < self.blocks() * self.per_block
    }
}

fn clock(seconds: f64) -> String {
    let minutes = (seconds / 60.0).floor() as i64;
    let rest = (seconds % 60.0).floor() as i64;
    format!("{minutes}:{rest:02}")
}

/// An early transport stop takes priority over missing ring replies.
/// The buffer is already allocated to its final length in both cases.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn incomplete_render(
    stopped: Option<f64>,
    song: f64,
    partial: &[f64],
    block: f64,
    rate: f64,
) -> Option<String> {
    let at = |frame| clock(frame / rate);
    if let Some(frame) = stopped.filter(|&value| value < song) {
        return Some(format!(
            "the song stopped at {} of {} while rendering; nothing was saved",
            at(frame),
            at(song)
        ));
    }
    let first = partial.iter().copied().reduce(f64::min)?;
    Some(format!(
        "audio is missing from {} on; nothing was saved",
        at(first * block)
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bounded_windows_at_large_frame_offsets() {
        let frontier = (1_u64 << 40) as f64;
        assert_eq!(render_base(frontier + 1.0), frontier + 480256.0);
        assert_eq!(timeline_start(-20., 1.), Some(0.));
        assert_eq!(timeline_start(30., 31.), Some(30.));
        assert_eq!(timeline_start(30., 30.), None);
        assert_eq!(timeline_start(f64::NAN, 1.), None);
    }

    #[test]
    fn own_stalls_and_module_silence_are_distinct() {
        let mut clock = RenderCursor::new(0., 5000., 1000.);
        assert_eq!(clock.since_progress(100.), None);
        assert_eq!(clock.replies(), 0.);
        clock.progress(99.5);
        assert_eq!(clock.since_progress(100.), Some(1.));
        assert_eq!(clock.replies(), 1.);
        assert!(!clock.stalled(100.));
        assert!(!clock.stalled(30100.));
        assert_eq!(clock.since_progress(30100.), Some(1.));
        for n in 1..5 {
            assert!(!clock.stalled(30100. + n as f64 * 1000.));
        }
        assert!(clock.stalled(35100.));
        clock.progress(35100.);
        assert!(!clock.stalled(35100.));
    }

    #[test]
    fn partial_final_block_and_reordered_flushes() {
        let mut c = RenderCursor::new(0., 5000., 1000.);
        assert_eq!(c.block_frames(), 512);
        assert_eq!(c.last_block(), -1.);
        assert_eq!(c.rendered(), 0.);
        c.schedule(512., 0.5 / HZ, 2);
        assert_eq!(c.frames(), 513.);
        assert_eq!(c.blocks(), 2.);
        assert!(!c.backpressure(32., 0.));
        assert!(c.backpressure(33., 1.));
        assert!(!c.backpressure(33., 2.));
        assert!(c.draining(3.));
        assert!(!c.draining(4.));
        c.flush(1.);
        assert_eq!(c.rendered(), 512.);
        c.flush(0.);
        assert_eq!(c.rendered(), 513.);
        assert_eq!(c.last_block(), 1.);
        c.schedule(100000., 0., 0);
        assert!(!c.draining(0.));
        assert!(!c.backpressure(1000., 0.));
    }

    #[test]
    fn report_the_first_unrecoverable_gap() {
        let check = |stop, pending: &[f64]| incomplete_render(stop, 360. * HZ, pending, 128., HZ);
        assert_eq!(check(None, &[]), None);
        assert_eq!(check(Some(360. * HZ), &[]), None);
        assert_eq!(
            check(Some(236. * HZ), &[1.]).as_deref(),
            Some("the song stopped at 3:56 of 6:00 while rendering; nothing was saved")
        );
        assert_eq!(
            check(None, &[75000., 37500.]).as_deref(),
            Some("audio is missing from 1:40 on; nothing was saved")
        );
    }
}
