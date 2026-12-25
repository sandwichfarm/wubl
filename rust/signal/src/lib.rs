//! Stereo processing for channel strips, insert slots and compensated mix edges.
mod delay;
mod gains;
mod math;
mod mix;
mod slot;
mod strip;

#[cfg(all(target_arch = "wasm32", feature = "bindings"))]
mod web;

pub use delay::DelayLine;
pub use gains::{RoutingGains, StripGains, db_to_gain, gain_to_db};
pub use mix::{Overlap, mix};
pub use slot::{SlotMode, apply_width, slot_input, slot_output};
pub use strip::{Biquad, StripDsp, normal_hpf, normal_lpf, normal_width, strip_active};
