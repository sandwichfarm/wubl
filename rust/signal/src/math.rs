// Match the embedding JS engine's transcendental functions when setting
// controls. All sample processing stays in Rust.
#[cfg(target_arch = "wasm32")]
pub use js_sys::Math::{cos, log10, pow, sin};

// Keep the host's exact Math.pow results while crossing the browser boundary
// only once for a dense block of automation. The slice is borrowed in place.
#[cfg(target_arch = "wasm32")]
#[wasm_bindgen::prelude::wasm_bindgen(inline_js = "
export function powers(exponents) {
    for (let i = 0; i < exponents.length; i++) exponents[i] = Math.pow(10, exponents[i]);
}
")]
extern "C" {
    pub fn powers(exponents: &mut [f64]);
}

#[cfg(not(target_arch = "wasm32"))]
pub fn powers(exponents: &mut [f64]) {
    for exponent in exponents {
        *exponent = pow(10., *exponent);
    }
}

#[cfg(not(target_arch = "wasm32"))]
pub fn pow(base: f64, exponent: f64) -> f64 {
    base.powf(exponent)
}

#[cfg(not(target_arch = "wasm32"))]
pub fn log10(value: f64) -> f64 {
    value.log10()
}

#[cfg(not(target_arch = "wasm32"))]
pub fn cos(angle: f64) -> f64 {
    angle.cos()
}

#[cfg(not(target_arch = "wasm32"))]
pub fn sin(angle: f64) -> f64 {
    angle.sin()
}
