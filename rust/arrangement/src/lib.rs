//! Immutable arrangement edits and project-file normalization.
//!
//! Regions refer to existing clips by source index. A split can therefore keep
//! the original clip (including extension fields) without copying its notes.
//! Metadata reads only the known fields. In the web host a project snapshot
//! passes straight through its validator, without ever encoding its contents.

#[cfg(target_arch = "wasm32")]
mod bindings;
mod context;
mod lane;
mod meta;
mod objective;
#[cfg(not(target_arch = "wasm32"))]
#[path = "native.rs"]
mod platform;
#[cfg(target_arch = "wasm32")]
#[path = "browser.rs"]
mod platform;
mod points;
mod timeline;
mod value;

pub use context::{normalize_brief, normalize_context, normalize_targets};
pub use lane::{Region, edit_lane, encode_lane, normalize_lane, place_region};
pub use meta::{clean_license, clean_tag, normalize_meta};
pub use objective::normalize_objective;
pub use platform::Value;
pub use points::{normalize_automation, normalize_tempo};
pub use timeline::{check_arrangement, normalize_timeline};

/// Project validation is host-owned. A valid snapshot excludes its own
/// context, so saved versions cannot recursively retain previous versions.
pub type CheckProject<'a> = dyn FnMut(&Value) -> Option<Value> + 'a;

fn integer(v: f64, min: f64) -> bool {
    v >= min && v.fract() == 0.0
}
