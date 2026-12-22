//! Offline WSOLA. Score possible continuations at quarter resolution, with
//! a 40 ms Hann window, half-window steps and a ±10 ms search radius.
//! Only adjacent grains overlap. Combining them directly bounds scratch
//! storage by the window size even for a ten-minute source.

use crate::at_least_one;
use std::f64::consts::TAU;
use wubl_time::js_round;

#[cfg(all(feature = "bindings", target_arch = "wasm32"))]
use wasm_bindgen::prelude::*;

type Frame = [f32; 2];
const STRIDE: usize = 4;

fn frame(input: &[Frame], at: isize) -> Frame {
    input.get(at as usize).copied().unwrap_or_default()
}

fn sum_channels(input: &[Frame], start: isize, values: &mut [f64]) {
    for (i, value) in values.iter_mut().enumerate() {
        let [l, r] = frame(input, start + (i * STRIDE) as isize);
        *value = f64::from(l) + f64::from(r);
    }
}

struct Search {
    radius: isize,
    reference: Vec<f64>,
    candidates: Vec<f64>,
}

impl Search {
    fn new(hop: usize, radius: usize) -> Self {
        let len = hop.div_ceil(STRIDE);
        Self {
            radius: radius as isize,
            reference: vec![0.0; len],
            candidates: vec![0.0; len + 2 * radius / STRIDE],
        }
    }

    fn align(&mut self, input: &[Frame], continuation: isize, target: isize) -> isize {
        let start = target - self.radius;
        sum_channels(input, continuation, &mut self.reference);
        sum_channels(input, start, &mut self.candidates);
        let mut best_score = f64::NEG_INFINITY;
        let mut best = target;
        // Score four adjacent offsets together. Every sum stays in sample
        // order and equal scores retain the earliest candidate.
        let count = self.candidates.len() + 1 - self.reference.len();
        let mut offset = 0;
        while offset + 4 <= count {
            let mut scores = [0.0; 4];
            for (&a, b) in self
                .reference
                .iter()
                .zip(self.candidates[offset..].windows(4))
            {
                for j in 0..4 {
                    scores[j] += a * b[j];
                }
            }
            for (j, score) in scores.into_iter().enumerate() {
                if score > best_score {
                    best_score = score;
                    best = start + ((offset + j) * STRIDE) as isize;
                }
            }
            offset += 4;
        }
        for i in offset..count {
            let score = self
                .reference
                .iter()
                .zip(&self.candidates[i..])
                .fold(0.0, |s, (a, b)| s + a * b);
            if score > best_score {
                best_score = score;
                best = start + (i * STRIDE) as isize;
            }
        }
        best
    }
}

struct Window {
    head: f64,
    tail: f64,
    gain: f64,
    first_gain: f64,
}

fn inverse(weight: f32) -> f64 {
    let weight = f64::from(weight);
    if weight > 1e-3 { 1.0 / weight } else { 0.0 }
}

fn hann(hop: usize) -> Vec<Window> {
    let weight = |i| (0.5 - 0.5 * (TAU * i as f64 / (hop * 2) as f64).cos()) as f32;
    (0..hop)
        .map(|i| {
            let head = weight(i);
            let tail = weight(i + hop);
            Window {
                head: f64::from(head),
                tail: f64::from(tail),
                gain: inverse(head + tail),
                first_gain: inverse(head),
            }
        })
        .collect()
}

/// Round at exactly the original Float32 accumulation and output boundaries.
/// The initial addition to +0 also preserves signed-zero behavior.
fn blend(prev: f32, current: f32, window: &Window, gain: f64) -> f32 {
    let tail = (0.0 + f64::from(prev) * window.tail) as f32;
    let sum = (f64::from(tail) + f64::from(current) * window.head) as f32;
    (f64::from(sum) * gain) as f32
}

#[cfg_attr(all(feature = "bindings", target_arch = "wasm32"), wasm_bindgen)]
pub fn stretch(pcm: &[f32], ratio: f64, sample_rate: f64) -> Vec<f32> {
    let ratio = ratio.clamp(0.25, 4.0);
    if (ratio - 1.0).abs() < 1e-6 {
        return pcm.to_vec();
    }
    let input = pcm.as_chunks::<2>().0;
    let frames = at_least_one(input.len() as f64 * ratio) as usize;
    let hop = (js_round(sample_rate * 0.04) as usize).max(64) / 2;
    let window = hann(hop);
    let mut search = Search::new(hop, js_round(sample_rate * 0.01) as usize);
    let mut output = Vec::with_capacity(frames * 2);
    let mut continuation = -(hop as isize);
    for o in (0..frames).step_by(hop) {
        let current = if o == 0 {
            0
        } else {
            search.align(input, continuation, js_round(o as f64 / ratio) as isize)
        };
        for (i, w) in window.iter().take(frames - o).enumerate() {
            let prev = frame(input, continuation + i as isize);
            let next = frame(input, current + i as isize);
            let gain = if o == 0 { w.first_gain } else { w.gain };
            output.push(blend(prev[0], next[0], w, gain));
            output.push(blend(prev[1], next[1], w, gain));
        }
        continuation = current + hop as isize;
    }
    output
}
