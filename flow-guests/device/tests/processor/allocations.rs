//! Test executable only. Gate allocations on the calling thread so that the
//! parallel test runner and other callback tests cannot pollute the count.
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;

thread_local! {
    static COUNT: Cell<usize> = const { Cell::new(0) };
}

#[global_allocator]
static ALLOCATOR: Counter = Counter;

struct Counter;

// SAFETY: The counter uses constant TLS with no destructor or heap access.
// Every allocation and deallocation is delegated unchanged to System.
unsafe impl GlobalAlloc for Counter {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        COUNT.with(|count| count.set(count.get().wrapping_add(1)));
        // SAFETY: We pass through the caller's validated request.
        unsafe { System.alloc(layout) }
    }

    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        // SAFETY: This same allocator returned the original pointer.
        unsafe { System.dealloc(ptr, layout) }
    }
}

pub fn measure<R>(f: impl FnOnce() -> R) -> (R, usize) {
    let before = COUNT.get();
    let result = f();
    (result, COUNT.get().wrapping_sub(before))
}

#[test]
fn the_counter_observes_a_deliberate_heap_copy() {
    let source = std::hint::black_box([0u8; 4096]);
    let (copy, observed) = measure(|| std::hint::black_box(source.to_vec()));
    assert_eq!(copy, source);
    assert_eq!(observed, 1);
}
