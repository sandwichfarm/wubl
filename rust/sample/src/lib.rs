//! Offline sample processing and playback of clip regions and keymaps.
//! The planner holds only immutable region metadata and sample handles.
//! Samples stay in the host's content-addressed store.

mod clips;
#[cfg(feature = "bindings")]
pub mod editor;
mod keymap;
mod pcm;
mod stretch;
mod zones;

pub use clips::*;
pub use keymap::{auto_keymap, check_zones, normalize_zones};
pub use pcm::{resample, to_mono, transient_slices};
pub use stretch::stretch;
use wubl_time::js_round;

pub use zones::{AudioClip, KeyZone, Keymap, RoundRobin, Stretched, Zone, keymap_zone, zone_for};

pub const SAMPLE_RATE: f64 = 48_000.0;
pub const MAX_SAMPLE_FRAMES: f64 = 600.0 * SAMPLE_RATE;
pub const MAX_SLICES: usize = 64;
pub const MAX_ZONES: usize = 128;
pub const ROOT_NOTE: f64 = 60.0;
pub const SLICE_NOTE: f64 = 36.0;

fn at_least_one(frame_count: f64) -> f64 {
    let count = js_round(frame_count);
    if count < 1.0 { 1.0 } else { count }
}
