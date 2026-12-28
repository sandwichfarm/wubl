use crate::{
    Layout,
    delay::DelayBank,
    rings::{Rings, bit, is_return, mask, send_index},
};
use wubl_mixer::{RING_TRACKS, RINGS, mix_ramp};

#[cfg(target_arch = "wasm32")]
use crate::planes::Accumulator;
use crate::planes::{Output, Planes};

#[derive(Default)]
struct Gains {
    rings: Vec<f32>,
    sends: Vec<f32>,
}

impl Gains {
    fn set(&mut self, rings: &[f32], sends: &[f32]) {
        self.rings.clear();
        self.sends.clear();
        self.rings.extend_from_slice(rings);
        self.sends.extend_from_slice(sends);
    }

    fn edge(&self, source: usize, bus: usize) -> [f64; 2] {
        if is_return(bus) {
            [f64::from(self.sends[send_index(source, bus)]); 2]
        } else {
            let at = source * 2;
            [self.rings[at].into(), self.rings[at + 1].into()]
        }
    }
}

struct Bus {
    ring: usize,
    inputs: u128,
    waiting: u128,
    fired: bool,
}

impl Bus {
    /// Resolve just one bus at a time. Its start callback can synchronously
    /// return the result and release a different bus before the scan resumes.
    fn release(&mut self, source: u128) -> bool {
        if self.fired || (source != 0 && self.waiting & source == 0) {
            return false;
        }
        self.waiting &= !source;
        self.fired = self.waiting == 0;
        self.fired
    }
}

pub(crate) struct Block {
    pub t0: f64,
    pub generation: u32,
    pub sources: Vec<u8>,
    pub pending: u128,
    frames: usize,
    readers: [u8; RINGS],
    buses: Vec<Bus>,
    pub planes: Planes,
    start: Gains,
    end: Gains,
    keys: Vec<f64>,
    delay_out: Vec<i32>,
    delay_sends: Vec<i32>,
}

impl Block {
    pub fn new() -> Self {
        Self {
            t0: 0.,
            generation: 0,
            sources: Vec::new(),
            pending: 0,
            frames: 0,
            readers: [0; RINGS],
            buses: Vec::new(),
            planes: Planes::new(),
            start: Gains::default(),
            end: Gains::default(),
            keys: Vec::new(),
            delay_out: Vec::new(),
            delay_sends: Vec::new(),
        }
    }

    pub fn reset(&mut self, t0: f64, frames: usize, sources: &[u8], plan: &Layout) {
        self.t0 = t0;
        self.frames = frames;
        self.keys.clear();
        self.delay_out.clear();
        self.delay_sends.clear();
        self.sources.clear();
        self.sources.extend_from_slice(sources);
        self.pending = mask(sources) | mask(&plan.consumers);
        self.readers = plan.readers;
        #[cfg(target_arch = "wasm32")]
        self.planes.views.reset();
        self.buses.clear();
        for &consumer in &plan.consumers {
            let ring = consumer as usize;
            let inputs = plan.inputs[ring] & self.pending;
            self.buses.push(Bus {
                ring,
                inputs,
                waiting: inputs,
                fired: false,
            });
        }
    }

    pub fn align(&mut self, keys: &[f64], out: &[i32], sends: &[i32]) {
        self.keys.extend_from_slice(keys);
        self.delay_out.extend_from_slice(out);
        self.delay_sends.extend_from_slice(sends);
    }

    pub fn key(&self, ring: usize) -> f64 {
        self.keys.get(ring).copied().unwrap_or(ring as f64)
    }

    pub fn schedule(&mut self, r0: &[f32], s0: &[f32], r1: &[f32], s1: &[f32]) {
        self.start.set(r0, s0);
        self.end.set(r1, s1);
        for bus in &mut self.buses {
            if is_return(bus.ring) {
                for source in Rings(self.pending & ((1u128 << RING_TRACKS) - 1)) {
                    let send = send_index(source, bus.ring);
                    if s0[send] > 0. || s1.get(send).is_some_and(|&gain| gain > 0.) {
                        bus.inputs |= bit(source);
                        self.readers[source] += 1;
                    }
                }
                bus.waiting = bus.inputs;
            }
        }
    }

    pub fn wants(&self, ring: usize) -> bool {
        self.pending & bit(ring) != 0
    }

    pub fn finish(&mut self, ring: usize, write: impl FnOnce(&mut Planes, usize)) -> bool {
        if !self.wants(ring) {
            return false;
        }
        self.pending &= !bit(ring);
        if self.readers[ring] != 0 {
            self.planes.clear(ring);
            write(&mut self.planes, self.frames * 2);
        }
        true
    }

    pub fn ready(&mut self, source: usize) -> Option<(usize, u128)> {
        for bus in &mut self.buses {
            if bus.release(bit(source)) {
                return Some((bus.ring, bus.inputs));
            }
        }
        None
    }

    fn delay(&self, source: usize, bus: usize) -> i32 {
        if self.delay_out.is_empty() {
            0
        } else if is_return(bus) {
            self.delay_sends[send_index(source, bus)]
        } else {
            self.delay_out[source]
        }
    }

    /// A moving gain or compensated edge uses the resident Rust kernel.
    /// An idle return's latency alone must not force PCM through linear memory.
    #[cfg(target_arch = "wasm32")]
    pub fn select(&mut self, kernel: Option<&Accumulator>) {
        self.planes.views.kernel = kernel.cloned();
        let ramp = !self.end.rings.is_empty();
        if !ramp && self.delay_out.is_empty() {
            return;
        }
        for bus in &self.buses {
            let ring = bus.ring;
            if Rings(bus.inputs).any(|s| {
                self.delay(s, ring) > 0
                    || (ramp && self.start.edge(s, ring) != self.end.edge(s, ring))
            }) {
                self.planes.views.reserve(ring, bus.inputs);
            }
        }
    }

    #[cfg(target_arch = "wasm32")]
    pub fn settle(&mut self, source: usize) {
        self.planes.views.settle(source, self.frames * 2);
    }

    pub fn sum(&mut self, bus: usize, inputs: u128, delays: &mut DelayBank) -> Output {
        #[cfg(target_arch = "wasm32")]
        if self.planes.views.direct(bus) {
            let dst = Output::new_with_length((self.frames * 2) as u32);
            for source in Rings(inputs) {
                delays.forget_edge(self.key(source), self.key(bus));
                self.readers[source] -= 1;
                let last = self.readers[source] == 0;
                self.planes
                    .contribute(source, &dst, self.start.edge(source, bus), last);
            }
            return dst;
        }
        let mut dst = vec![0.; self.frames * 2];
        let end = if self.end.rings.is_empty() {
            &self.start
        } else {
            &self.end
        };
        for source in Rings(inputs) {
            self.readers[source] -= 1;
            let pcm = self.planes.samples(source);
            let input = delays.edge(
                (self.key(source), self.key(bus)),
                self.t0,
                self.delay(source, bus),
                pcm,
                self.frames,
            );
            if !input.is_empty() {
                mix_ramp(
                    dst.as_chunks_mut::<2>().0,
                    input.as_chunks::<2>().0,
                    self.start.edge(source, bus),
                    end.edge(source, bus),
                );
            }
        }
        #[cfg(target_arch = "wasm32")]
        return Output::from(dst.as_slice());
        #[cfg(not(target_arch = "wasm32"))]
        dst
    }
}
