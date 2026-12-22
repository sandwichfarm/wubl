//! Offline mixing, render progress and deterministic stereo WAV output.
mod dither;
mod freeze;
mod mix;
mod render;
mod wav;
#[cfg(target_arch = "wasm32")]
mod web;

pub use freeze::{audible_frames, freeze_chain};
pub use mix::{OfflineTap, StemGains, StemMixer};
pub use render::{RenderCursor, incomplete_render, render_base, timeline_start};
pub use wav::WavEncoder;

/// ECMAScript Math.round breaks ties towards positive infinity, even below zero.
fn round(x: f64) -> f64 {
    let lower = x.floor();
    lower + f64::from(u8::from(x - lower >= 0.5))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exact_ties_and_their_neighbours() {
        for x in [-32766.5_f64, -1.5, -0.5, 0.5, 1.5, 32766.5] {
            assert_eq!(round(x.next_down()), x.floor());
            assert_eq!(round(x), x.ceil());
            assert_eq!(round(x.next_up()), x.ceil());
        }
    }
}
