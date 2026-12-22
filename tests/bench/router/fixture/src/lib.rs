//! Benchmark-only, transport-independent adapter to Kehto's NAP-INC router.
//! The caller owns an immutable structured clone for the duration of dispatch.
//! Only the control envelope and its measured payload length cross this boundary.

#![forbid(unsafe_code)]

use kehto_runtime::{IncRuntime, ProjectedIncMessage, SessionEntry, SessionRegistry, SessionToken};
use serde_json::Value;
use std::collections::HashMap;

#[cfg(target_arch = "wasm32")]
mod web;

// One 10 minute stereo sample at 48 kHz is 230,400,000 bytes, plus metadata.
pub const MAX_BYTES: usize = 256 << 20;

pub trait Host {
    fn eligible(&self, window: &str, capability: &str) -> bool;
    fn deliver(&self, window: &str, envelope: Value, attach: bool) -> bool;
}

#[derive(Default)]
pub struct Router {
    registry: SessionRegistry,
    inc: IncRuntime,
    tokens: HashMap<u32, SessionToken>,
    sequence: u32,
}

pub enum Teardown {
    Retire,
    Revoke,
    Destroy,
}

impl Router {
    // Bind one host-only key per registration. Neither IDs nor capabilities
    // are read from guest claims. Reuse requires retiring the previous source.
    pub fn register(&mut self, window: String, tag: String, hash: String, at: u64) -> Option<u32> {
        if self.registry.is_registered(&window) {
            return None;
        }
        let entry = SessionEntry::new_at(window, tag, hash, at).with_domains(["inc"]);
        self.sequence = self.sequence.checked_add(1)?;
        self.tokens
            .insert(self.sequence, self.registry.register(entry));
        Some(self.sequence)
    }

    pub fn endpoint(&mut self, key: u32) -> Option<String> {
        self.inc
            .endpoint_id(self.tokens.get(&key)?.window_id(), &self.registry)
    }

    pub fn route(&mut self, key: u32, envelope: &Value, bytes: Option<usize>, host: &dyn Host) {
        let Some(token) = self.tokens.get(&key) else {
            return;
        };
        let request = ProjectedIncMessage {
            envelope,
            payload: bytes.map(|_| &()),
            payload_bytes: bytes.unwrap_or_default(),
            max_payload_bytes: MAX_BYTES,
        };
        self.inc.handle_projected_message(
            token,
            request,
            &self.registry,
            &|window, capability| host.eligible(window, capability),
            &mut |target, output, payload| {
                host.deliver(target.window_id(), output, payload.is_some())
            },
        );
    }

    pub fn close(&mut self, key: u32, why: Teardown, host: &dyn Host) {
        let Some(token) = self.tokens.get(&key) else {
            return;
        };
        let window = token.window_id();
        let notices = match why {
            Teardown::Destroy => self.inc.destroy_window(window),
            Teardown::Revoke => self.inc.revoke_window(window),
            Teardown::Retire => {
                let pending = self.inc.retire_endpoint(window);
                self.registry.unregister(window);
                self.tokens.remove(&key);
                pending
            }
        };
        for (window, notice) in notices {
            host.deliver(&window, notice, false);
        }
    }
}

#[test]
fn registration_never_wraps_to_a_stale_key() {
    let mut host = Router {
        sequence: u32::MAX - 1,
        ..Default::default()
    };
    let register =
        |host: &mut Router, window: &str| host.register(window.into(), "d".into(), "h".into(), 1);
    assert_eq!(register(&mut host, "old"), Some(u32::MAX));
    assert_eq!(register(&mut host, "old"), None);
    assert_eq!(register(&mut host, "x"), None);
    assert!(!host.registry.is_registered("x"));
}
