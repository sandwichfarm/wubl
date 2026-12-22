//! Test-only profiler linked into Wasm with rustc's --extern force.
//! The application and its generated bindings do not depend on this crate.

#![cfg(target_arch = "wasm32")]

use std::cell::RefCell;

thread_local! {
    static PROFILE: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

/// Return length and pointer in a single i64. JS reads the memory synchronously
/// before another snapshot can reuse the allocation.
#[unsafe(no_mangle)]
pub extern "C" fn capture_profile() -> u64 {
    PROFILE.with_borrow_mut(|bytes| {
        bytes.clear();
        // SAFETY: Each test creates a single-threaded instance with private
        // linear memory. No other thread can read or mutate these counters.
        unsafe { minicov::capture_coverage(bytes).expect("capture Wasm profile") };
        ((bytes.len() as u64) << 32) | (bytes.as_ptr() as u64)
    })
}
