//! A resident, sample-addressed transport. The host applies immutable score
//! edits and pulls exactly one future block at a time. Nothing here observes
//! wall time, reads a guest, or owns the output clock.

mod automation;
#[cfg(target_arch = "wasm32")]
mod bindings;
mod clock;
mod event;
mod follow;
mod notes;
mod plan;
mod preview;
mod score;
mod states;
mod timeline;
mod torus;
mod track;
mod transport;
mod window;

pub use automation::{Curve, ParamEvent};
pub use event::{Event, Payload};
pub use plan::Block;
pub use preview::Audition;
pub use score::{Action, ClipInfo, Follow, Loop, Pattern, Revision, TrackPatch};
pub use track::{Heard, Mark, Take};

use automation::Automation;
use clock::Clock;
use follow::Scenes;
use score::Score;
use states::States;

#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;

/// IDs refer to the adapter's table of project strings. Zero means absent.
type Id = u32;
type Base<'a> = &'a dyn Fn(Id, Id) -> Option<f64>;

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub struct Planner {
    score: Score,
    clock: Clock,
    tracks: States,
    scenes: Scenes,
    takes: Vec<Take>,
    marks: Vec<Mark>,
    recording: bool,
    panic_pending: bool,
    automation: Automation,
    block: Block,
    packed: Vec<f64>,
    #[cfg(target_arch = "wasm32")]
    status: [f64; 5],
    hits: Vec<timeline::Hit>,
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
impl Planner {
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen(constructor))]
    pub fn new(rate: f64, frames: f64) -> Self {
        Self {
            score: Score::default(),
            clock: Clock::new(rate, frames),
            tracks: States::default(),
            scenes: Scenes::default(),
            takes: Vec::new(),
            marks: Vec::new(),
            recording: false,
            panic_pending: false,
            automation: Automation::default(),
            block: Block::default(),
            packed: Vec::with_capacity(256),
            #[cfg(target_arch = "wasm32")]
            status: [0.; 5],
            hits: Vec::new(),
        }
    }
}

#[cfg(test)]
mod tests;
