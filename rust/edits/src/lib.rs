//! The document timeline owns revisions. Projects are immutable handles (e.g.
//! Rc or a JS object reference), so editing never serializes a song or its samples.
mod authority;
mod history;
mod remap;
mod rollback;
#[cfg(target_arch = "wasm32")]
mod web;
mod writer;

pub use authority::{EditDecision, EditField, authorize};
pub use history::{Burst, Change, Commit, Edit, History, Step};
pub use remap::{scene_destinations, track_sources};
pub use writer::{Actor, Writer};
