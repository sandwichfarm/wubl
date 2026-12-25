//! Rules for the wubl.project/1 document. Hosts retain ownership of opaque
//! module state, note identities, and the original order of object keys.

mod document;
mod links;
mod validation;

pub use document::*;
pub use links::*;
pub use validation::*;

const SCENES: u32 = 16;
const LEGACY_SCENES: u32 = 8;
const TRACKS: u32 = 64;
const RETURNS: u32 = 8;
const EFFECTS: u32 = 8;
