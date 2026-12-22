//! Shared Nostr policy for the Studio worker and the native relay transport.
//! Keep sockets, clocks, cryptographic verification and signing outside this crate.

mod admission;
mod catalogue;
mod outbox;
mod privacy;
mod request;

const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;

pub use admission::*;
pub use catalogue::*;
pub use outbox::*;
pub use privacy::*;
pub use request::*;
