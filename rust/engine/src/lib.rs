//! Link the browser engine in one Wasm instance per realm. The worklet,
//! network session and publication verifier have separate entry points.

pub use wubl_arrangement;
pub use wubl_edits;
pub use wubl_export;
pub use wubl_planner;
pub use wubl_project;
pub use wubl_routing;
pub use wubl_sample;
pub use wubl_signal;
pub use wubl_time;

/// A dedicated worker can instantiate the page's compiled code with its own
/// allocator and memory. Only the module crosses the message channel.
#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen(js_name = compiledEngine)]
pub fn compiled_engine() -> js_sys::WebAssembly::Module {
    use wasm_bindgen::JsCast;
    wasm_bindgen::module().unchecked_into()
}
