//! Isolate wasm-bindgen's channel emit and return trip. Used only by the
//! routing timing experiment with one previously confirmed receiver.
#![cfg(target_arch = "wasm32")]
#![forbid(unsafe_code)]

use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type Transport;

    #[wasm_bindgen(method, catch)]
    fn event(
        this: &Transport,
        window: &str,
        channel: &str,
        sender: &str,
        attach: bool,
    ) -> Result<bool, JsValue>;
}

#[wasm_bindgen]
pub struct Handoff {
    host: Transport,
    target: String,
    sender: String,
}

#[wasm_bindgen]
impl Handoff {
    #[wasm_bindgen(constructor)]
    pub fn new(host: Transport, target: String, sender: String) -> Self {
        Self {
            host,
            target,
            sender,
        }
    }

    pub fn emit(&self, _key: u32, channel: &str, bytes: Option<u32>) {
        let delivered = self
            .host
            .event(&self.target, channel, &self.sender, bytes.is_some());
        assert!(delivered.unwrap_or(false));
    }
}
