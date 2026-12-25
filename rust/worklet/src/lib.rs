//! Import-free worklet ABI. Each AudioWorkletProcessor owns one instance.
//! Views are created at initialization and remain valid for the instance's
//! lifetime. A port event completes synchronously before the next process call.
mod clicks;
mod controls;
mod listen;
mod pcm;
mod render;

use listen::{Listening, MAX_BLOCKS, Window};
use render::{MAX_OUTPUT, Mixer};
use std::cell::RefCell;
use wubl_mixer::{BLOCK, RATE, RINGS};

const VERSION: u32 = 1;
const MAX_FRAME: f64 = 9_007_199_254_740_991.;

thread_local! {
    static MIXER: RefCell<Mixer> = RefCell::new(Mixer::new(RATE as f64));
}

fn frame(n: f64) -> Option<u64> {
    ((0.0..=MAX_FRAME).contains(&n) && n.fract() == 0.).then_some(n as u64)
}

fn block(n: f64) -> Option<u64> {
    frame(n).filter(|v| v.is_multiple_of(BLOCK as u64))
}

fn ring(n: f64, tracks: usize) -> Option<usize> {
    frame(n).filter(|&v| v < tracks as u64).map(|v| v as usize)
}

fn token(n: f64) -> Option<u64> {
    frame(n).filter(|&v| v != 0)
}

#[cfg_attr(target_arch = "wasm32", unsafe(no_mangle))]
pub extern "C" fn init(rate: f64) -> u32 {
    if !(8000.0..=384000.0).contains(&rate) {
        return 0;
    }
    pcm::SAMPLES.with(|_| ());
    MIXER.with_borrow_mut(|m| {
        if rate != RATE as f64 {
            m.clicks = clicks::Clicks::new(rate);
        }
    });
    VERSION
}

/// Byte addresses for the worklet's cached views, then fixed buffer dimensions.
/// All output buffers are private to the mixer. JS copies only completed events.
#[cfg_attr(target_arch = "wasm32", unsafe(no_mangle))]
pub extern "C" fn area(id: u32) -> usize {
    MIXER.with_borrow_mut(|m| match id {
        0 => m.next.gains.as_mut_ptr() as usize,
        1 => m.next.direct.as_mut_ptr() as usize,
        2 => m.mask.as_mut_ptr() as usize,
        3 => m.request.as_mut_ptr() as usize,
        4 => m.output.left.as_ptr() as usize,
        5 => m.output.right.as_ptr() as usize,
        6 => m.output.events.as_ptr() as usize,
        7 => m.output.peaks.as_ptr() as usize,
        8 => m.output.starved.as_ptr() as usize,
        9 => m.output.listen.as_ptr() as usize,
        10 => RINGS,
        11 => BLOCK,
        12 => MAX_OUTPUT,
        13 => render::FIELDS,
        _ => 0,
    })
}

#[cfg_attr(target_arch = "wasm32", unsafe(no_mangle))]
pub extern "C" fn tracks(n: f64) {
    if let Some(count) = ring(n, RINGS + 1) {
        MIXER.with_borrow_mut(|m| m.resize(count));
    }
}

#[cfg_attr(target_arch = "wasm32", unsafe(no_mangle))]
pub extern "C" fn flush() {
    MIXER.with_borrow_mut(Mixer::flush);
}

#[cfg_attr(target_arch = "wasm32", unsafe(no_mangle))]
pub extern "C" fn quiet(until: f64, reset: bool) {
    if let Some(end) = frame(until) {
        MIXER.with_borrow_mut(|m| {
            m.quiet_until = if reset { end } else { m.quiet_until.max(end) };
        });
    }
}

#[cfg_attr(target_arch = "wasm32", unsafe(no_mangle))]
pub extern "C" fn click(now: f64, at: f64, accent: bool) {
    if let (Some(now), Some(at)) = (frame(now), frame(at)) {
        MIXER.with_borrow_mut(|m| m.clicks.queue(now, at, accent));
    }
}

#[cfg_attr(target_arch = "wasm32", unsafe(no_mangle))]
pub extern "C" fn gains(now: f64, at: f64, master: f64, preserve: bool) {
    if let (Some(now), Some(at)) = (frame(now), block(at)) {
        MIXER.with_borrow_mut(|m| {
            m.next.master = master;
            m.controls.gains(now, at, m.next, preserve);
        });
    }
}

#[cfg_attr(target_arch = "wasm32", unsafe(no_mangle))]
pub extern "C" fn expect(now: f64, at: f64) {
    if let (Some(now), Some(at)) = (frame(now), block(at)) {
        MIXER.with_borrow_mut(|m| m.controls.expect(now, at, m.mask));
    }
}

#[cfg_attr(target_arch = "wasm32", unsafe(no_mangle))]
pub extern "C" fn open(now: f64, track: f64, generation: f64, from: f64) -> bool {
    MIXER.with_borrow_mut(|m| {
        let Some(track) = ring(track, m.tracks) else {
            return false;
        };
        let (Some(now), Some(token), Some(from)) = (frame(now), token(generation), block(from))
        else {
            return false;
        };
        m.pcm.open(now, track, token, from)
    })
}

#[cfg_attr(target_arch = "wasm32", unsafe(no_mangle))]
pub extern "C" fn close(now: f64, track: f64, generation: f64, until: f64) {
    MIXER.with_borrow_mut(|m| {
        if let (Some(now), Some(track), Some(token), Some(end)) = (
            frame(now),
            ring(track, m.tracks),
            token(generation),
            block(until),
        ) {
            m.pcm.close(now, track, token, end);
        }
    });
}

fn reserve(now: f64, track: f64, start: u64, len: usize, token: Option<u64>) -> usize {
    MIXER.with_borrow_mut(|m| {
        let (Some(now), Some(track)) = (frame(now), ring(track, m.tracks)) else {
            return 0;
        };
        m.pcm.reserve(now, track, start..start + len as u64, token)
    })
}

/// Ordinary writes can contain partial blocks. The host splits a write at
/// slot boundaries. The normal case is one block and one bulk copy.
#[cfg_attr(target_arch = "wasm32", unsafe(no_mangle))]
pub extern "C" fn ordinary(now: f64, track: f64, at: f64, len: usize) -> usize {
    let Some(start) = frame(at) else { return 0 };
    if len == 0 || len > BLOCK - start as usize % BLOCK {
        return 0;
    }
    reserve(now, track, start, len, None)
}

/// A private worker port has no access to the ordinary write or any controls.
#[cfg_attr(target_arch = "wasm32", unsafe(no_mangle))]
pub extern "C" fn worker(now: f64, track: f64, at: f64, generation: f64) -> usize {
    let (Some(start), Some(token)) = (block(at), token(generation)) else {
        return 0;
    };
    reserve(now, track, start, BLOCK, Some(token))
}

fn request(m: &Mixer, now: f64) -> Option<Window> {
    let [id, track, start, blocks, tail] = m.request;
    let blocks = ring(blocks, MAX_BLOCKS + 1)?;
    let tail = ring(tail, BLOCK + 1)?;
    if blocks == 0 || tail == 0 {
        return None;
    }
    Some(Window {
        id: frame(id)?,
        track: if track == -1. {
            None
        } else {
            Some(ring(track, m.tracks)?)
        },
        frame: frame(now)?
            .max(frame(start)?)
            .next_multiple_of(BLOCK as u64),
        blocks,
        tail,
    })
}

#[cfg_attr(target_arch = "wasm32", unsafe(no_mangle))]
pub extern "C" fn listen(now: f64) {
    MIXER.with_borrow_mut(|m| m.listening = request(m, now).map(Listening::new));
}

/// Returns the number of ordered event records in the output table.
#[cfg_attr(target_arch = "wasm32", unsafe(no_mangle))]
pub extern "C" fn process(now: f64, frames: usize) -> usize {
    let Some(start) = frame(now) else { return 0 };
    if frames > MAX_OUTPUT {
        return 0;
    }
    MIXER.with_borrow_mut(|m| pcm::SAMPLES.with_borrow(|samples| m.process(samples, start, frames)))
}

#[cfg(test)]
mod tests;
