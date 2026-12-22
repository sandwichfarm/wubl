use super::{Host, Router, Teardown};
use serde_json::{Value, json};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    pub type Transport;

    #[wasm_bindgen(method, catch)]
    fn eligible(this: &Transport, window: &str, capability: &str) -> Result<bool, JsValue>;

    #[wasm_bindgen(method, catch)]
    fn control(
        this: &Transport,
        window: &str,
        envelope: &str,
        attach: bool,
    ) -> Result<bool, JsValue>;

    #[wasm_bindgen(method, catch)]
    fn event(
        this: &Transport,
        window: &str,
        channel: &str,
        sender: &str,
        attach: bool,
    ) -> Result<bool, JsValue>;
}

impl Host for Transport {
    fn eligible(&self, window: &str, capability: &str) -> bool {
        self.eligible(window, capability).unwrap_or(false)
    }

    fn deliver(&self, window: &str, output: Value, attach: bool) -> bool {
        // Avoid stringify/parse even for the channel control fields in the
        // hot path. Both IDs are read back from Rust's routing decision.
        if output["type"] == "inc.channel.event"
            && let (Some(channel), Some(sender)) =
                (output["channelId"].as_str(), output["sender"].as_str())
        {
            return self.event(window, channel, sender, attach).unwrap_or(false);
        }
        self.control(window, &output.to_string(), attach)
            .unwrap_or(false)
    }
}

#[wasm_bindgen]
pub struct WebRouter {
    router: Router,
    host: Transport,
}

#[wasm_bindgen]
impl WebRouter {
    #[wasm_bindgen(constructor)]
    pub fn new(host: Transport) -> Self {
        Self {
            router: Router::default(),
            host,
        }
    }

    pub fn register(&mut self, window: String, tag: String, hash: String, at: f64) -> Option<u32> {
        self.router.register(window, tag, hash, at as u64)
    }

    pub fn endpoint(&mut self, key: u32) -> Option<String> {
        self.router.endpoint(key)
    }

    pub fn route(&mut self, key: u32, control: &str, bytes: Option<u32>) {
        if let Ok(envelope) = serde_json::from_str(control) {
            self.send(key, envelope, bytes);
        }
    }

    pub fn emit(&mut self, key: u32, channel: &str, bytes: Option<u32>) {
        self.send(
            key,
            json!({"type": "inc.channel.emit", "channelId": channel}),
            bytes,
        );
    }

    fn send(&mut self, key: u32, envelope: Value, bytes: Option<u32>) {
        self.router
            .route(key, &envelope, bytes.map(|n| n as usize), &self.host);
    }

    pub fn retire(&mut self, key: u32) {
        self.router.close(key, Teardown::Retire, &self.host);
    }

    pub fn revoke(&mut self, key: u32) {
        self.router.close(key, Teardown::Revoke, &self.host);
    }

    pub fn destroy(&mut self, key: u32) {
        self.router.close(key, Teardown::Destroy, &self.host);
    }
}
