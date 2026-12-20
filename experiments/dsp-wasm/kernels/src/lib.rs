//! Synchronous DSP ABI shared by the AudioWorklet and native Wasmtime hosts.

use std::cell::UnsafeCell;

#[cfg(any(
    all(feature = "poly", feature = "fx-saturate"),
    not(any(feature = "poly", feature = "fx-saturate"))
))]
compile_error!("select exactly one DSP kernel feature");

#[cfg(not(all(target_arch = "wasm32", not(target_feature = "atomics"))))]
compile_error!("DSP state requires a single-threaded wasm32 instance");

#[cfg(feature = "poly")]
mod poly;
#[cfg(feature = "poly")]
use poly::Poly as Device;
#[cfg(feature = "fx-saturate")]
mod saturate;
#[cfg(feature = "fx-saturate")]
use saturate::Saturate as Device;

const SLOT_COUNT: usize = 8;
const EXTRA_SLOTS: usize = SLOT_COUNT - 1;
const MAX_FRAMES: usize = 8192;
const SMALL_FRAMES: usize = 512;
const MAX_SAMPLES: usize = MAX_FRAMES * 2;
const SMALL_SAMPLES: usize = SMALL_FRAMES * 2;
const INVALID: i32 = -1;
const NOT_INITIALIZED: i32 = -2;

struct InstanceCell<T>(UnsafeCell<T>);

// Each Wasm instance has its own unshared memory and exposes only synchronous
// calls. The kernel imports nothing, so calls cannot reenter a borrowed state.
unsafe impl<T> Sync for InstanceCell<T> {}

static SELECTED: InstanceCell<usize> = InstanceCell(UnsafeCell::new(0));
static DEVICES: [InstanceCell<Option<Device>>; SLOT_COUNT] =
    [const { InstanceCell(UnsafeCell::new(None)) }; SLOT_COUNT];
static CHECKPOINTS: [[InstanceCell<Option<Device>>; 2]; SLOT_COUNT] =
    [const { [const { InstanceCell(UnsafeCell::new(None)) }; 2] }; SLOT_COUNT];
static INPUT_LARGE: InstanceCell<[f32; MAX_SAMPLES]> =
    InstanceCell(UnsafeCell::new([0.0; MAX_SAMPLES]));
static OUTPUT_LARGE: InstanceCell<[f32; MAX_SAMPLES]> =
    InstanceCell(UnsafeCell::new([0.0; MAX_SAMPLES]));
static INPUT_SMALL: [InstanceCell<[f32; SMALL_SAMPLES]>; EXTRA_SLOTS] =
    [const { InstanceCell(UnsafeCell::new([0.0; SMALL_SAMPLES])) }; EXTRA_SLOTS];
static OUTPUT_SMALL: [InstanceCell<[f32; SMALL_SAMPLES]>; EXTRA_SLOTS] =
    [const { InstanceCell(UnsafeCell::new([0.0; SMALL_SAMPLES])) }; EXTRA_SLOTS];

fn selected_slot() -> usize {
    unsafe { *SELECTED.0.get() }
}

fn frame_capacity(slot: usize) -> usize {
    if slot == 0 { MAX_FRAMES } else { SMALL_FRAMES }
}

fn input_pointer(slot: usize) -> *mut f32 {
    if slot == 0 {
        INPUT_LARGE.0.get().cast()
    } else {
        small_samples_pointer(&INPUT_SMALL[slot - 1])
    }
}

fn output_pointer(slot: usize) -> *mut f32 {
    if slot == 0 {
        OUTPUT_LARGE.0.get().cast()
    } else {
        small_samples_pointer(&OUTPUT_SMALL[slot - 1])
    }
}

fn small_samples_pointer(cell: &InstanceCell<[f32; SMALL_SAMPLES]>) -> *mut f32 {
    cell.0.get().cast()
}

#[unsafe(no_mangle)]
pub extern "C" fn dsp_abi_version() -> i32 {
    4
}

#[unsafe(no_mangle)]
pub extern "C" fn dsp_kind() -> i32 {
    Device::KIND
}

#[unsafe(no_mangle)]
pub extern "C" fn dsp_latency() -> i32 {
    Device::LATENCY
}

#[unsafe(no_mangle)]
pub extern "C" fn dsp_select(slot: i32) -> i32 {
    let Ok(index) = usize::try_from(slot) else {
        return INVALID;
    };
    if index >= SLOT_COUNT {
        return INVALID;
    }
    unsafe { *SELECTED.0.get() = index };
    0
}

#[unsafe(no_mangle)]
pub extern "C" fn dsp_max_frames() -> i32 {
    frame_capacity(selected_slot()) as i32
}

#[unsafe(no_mangle)]
pub extern "C" fn dsp_param_count() -> i32 {
    Device::PARAM_COUNT
}

#[unsafe(no_mangle)]
pub extern "C" fn dsp_input_ptr() -> *mut f32 {
    input_pointer(selected_slot())
}

#[unsafe(no_mangle)]
pub extern "C" fn dsp_output_ptr() -> *mut f32 {
    output_pointer(selected_slot())
}

#[unsafe(no_mangle)]
pub extern "C" fn dsp_init(sample_rate: f64) -> i32 {
    if !sample_rate.is_finite() || sample_rate <= 0.0 {
        return INVALID;
    }
    let slot = selected_slot();
    unsafe {
        *DEVICES[slot].0.get() = Some(Device::new(sample_rate));
        for checkpoint in &CHECKPOINTS[slot] {
            *checkpoint.0.get() = None;
        }
        std::slice::from_raw_parts_mut(input_pointer(slot), frame_capacity(slot) * 2).fill(0.0);
        std::slice::from_raw_parts_mut(output_pointer(slot), frame_capacity(slot) * 2).fill(0.0);
    }
    0
}

fn with_device(call: impl FnOnce(&mut Device)) -> i32 {
    let Some(device) = (unsafe { &mut *DEVICES[selected_slot()].0.get() }) else {
        return NOT_INITIALIZED;
    };
    call(device);
    0
}

#[unsafe(no_mangle)]
pub extern "C" fn dsp_param(index: i32, value: f64) -> i32 {
    if !(0..Device::PARAM_COUNT).contains(&index) || !value.is_finite() {
        return INVALID;
    }
    with_device(|device| device.param(index, value))
}

#[unsafe(no_mangle)]
pub extern "C" fn dsp_note_on(note: f64, velocity: f64) -> i32 {
    if !note.is_finite() || !velocity.is_finite() {
        return INVALID;
    }
    with_device(|device| device.note_on(note, velocity))
}

#[unsafe(no_mangle)]
pub extern "C" fn dsp_note_off(note: f64) -> i32 {
    if !note.is_finite() {
        return INVALID;
    }
    with_device(|device| device.note_off(note))
}

#[unsafe(no_mangle)]
pub extern "C" fn dsp_expression(note: f64, bend: f64, slide: f64, pressure: f64) -> i32 {
    if !note.is_finite() || !bend.is_finite() || !slide.is_finite() || !pressure.is_finite() {
        return INVALID;
    }
    with_device(|device| device.expression(note, bend, slide, pressure))
}

#[unsafe(no_mangle)]
pub extern "C" fn dsp_panic() -> i32 {
    with_device(Device::panic)
}

#[unsafe(no_mangle)]
pub extern "C" fn dsp_checkpoint(slot: i32) -> i32 {
    let Ok(index) = usize::try_from(slot) else {
        return INVALID;
    };
    let Some(checkpoint) = CHECKPOINTS[selected_slot()].get(index) else {
        return INVALID;
    };
    let device = unsafe { &*DEVICES[selected_slot()].0.get() };
    if device.is_none() {
        return NOT_INITIALIZED;
    }
    unsafe { (*checkpoint.0.get()).clone_from(device) };
    0
}

#[unsafe(no_mangle)]
pub extern "C" fn dsp_restore(slot: i32) -> i32 {
    let Ok(index) = usize::try_from(slot) else {
        return INVALID;
    };
    let Some(state) = CHECKPOINTS[selected_slot()].get(index) else {
        return INVALID;
    };
    let checkpoint = unsafe { &*state.0.get() };
    if checkpoint.is_none() {
        return NOT_INITIALIZED;
    }
    unsafe { (*DEVICES[selected_slot()].0.get()).clone_from(checkpoint) };
    0
}

#[unsafe(no_mangle)]
pub extern "C" fn dsp_render(frames: i32) -> i32 {
    let slot = selected_slot();
    if !(1..=frame_capacity(slot) as i32).contains(&frames) {
        return INVALID;
    }
    let Some(device) = (unsafe { &mut *DEVICES[slot].0.get() }) else {
        return NOT_INITIALIZED;
    };
    let samples = 2 * frames as usize;
    let input = unsafe { std::slice::from_raw_parts(input_pointer(slot), samples) };
    let output = unsafe { std::slice::from_raw_parts_mut(output_pointer(slot), samples) };
    device.render(input, output);
    0
}
