//! CPU-only timing for the bundled Wasmtime modules at the native mixer rate.
//! Rebuild the guest binaries for each arm before running this example.

use anyhow::{Result, ensure};
use std::time::Instant;
use wubl_dsp_wasmtime::{WasmDeviceKind, WasmDspEngine, WasmKernel};

const RATE: f64 = 48_000.0;
const FRAMES: usize = 512;
const WARMUP: usize = 32;
const PITCHES: [f64; 8] = [48., 55., 60., 63., 65., 67., 72., 74.];

fn main() -> Result<()> {
    let blocks = std::env::args()
        .nth(1)
        .map(|arg| arg.parse::<usize>())
        .transpose()?
        .unwrap_or(1000);
    ensure!(
        (1..=100_000).contains(&blocks),
        "expected 1 to 100000 blocks"
    );
    let engine = WasmDspEngine::new()?;
    println!(
        "workload,blocks,pcm_checksum,checkpoint_p50_us,render_mean_us,render_p50_us,render_p95_us,render_p99_us"
    );

    for voices in [0, 1, 4, 8] {
        let mut poly = engine.instantiate(WasmDeviceKind::Poly, RATE)?;
        poly.param(7, 0.0)?;
        for &pitch in &PITCHES[..voices] {
            poly.note_on(pitch, 0.75)?;
        }
        measure(
            &format!("poly_{voices}_voices"),
            poly,
            blocks,
            None,
            |_, _| Ok(()),
        )?;
    }
    let mut poly = engine.instantiate(WasmDeviceKind::Poly, RATE)?;
    for &pitch in &PITCHES[..4] {
        poly.note_on(pitch, 0.75)?;
    }
    measure("poly_automated", poly, blocks, None, automate_poly)?;

    let input: [f32; FRAMES * 2] = std::array::from_fn(|i| {
        let n = i as f64;
        ((n * 0.132).sin() * 0.31 + (n * 0.19).sin() * 0.65) as f32
    });
    let mut fx = engine.instantiate(WasmDeviceKind::FxSaturate, RATE)?;
    fx.param(1, 8.0)?;
    fx.param(4, 75.0)?;
    measure("saturate_stable", fx, blocks, Some(&input), |_, _| Ok(()))?;
    let fx = engine.instantiate(WasmDeviceKind::FxSaturate, RATE)?;
    measure("saturate_automated", fx, blocks, Some(&input), automate_fx)
}

fn automate_poly(kernel: &mut WasmKernel, block: usize) -> Result<()> {
    if block.is_multiple_of(9) {
        kernel.param(2, (block % 51) as f64)?;
        kernel.param(3, (block % 49) as f64 - 24.0)?;
        kernel.param(21, (block % 2) as f64)?;
        kernel.expression(48.0, (block % 16) as f64 - 8.0, 0.25, 0.5)?;
    }
    Ok(())
}

fn automate_fx(kernel: &mut WasmKernel, block: usize) -> Result<()> {
    if block.is_multiple_of(48) {
        kernel.param(0, ((block / 48) % 3) as f64)?;
    }
    if block.is_multiple_of(21) {
        kernel.param(1, (block % 13) as f64)?;
        kernel.param(2, (block % 201) as f64 - 100.0)?;
        kernel.param(4, (block % 101) as f64)?;
    }
    Ok(())
}

fn measure(
    name: &str,
    mut kernel: WasmKernel,
    blocks: usize,
    input: Option<&[f32]>,
    mut automate: impl FnMut(&mut WasmKernel, usize) -> Result<()>,
) -> Result<()> {
    let mut checkpoint = Vec::with_capacity(blocks);
    let mut render = Vec::with_capacity(blocks);
    let mut checksum = 0xcbf29ce484222325u64;
    for block in 0..WARMUP + blocks {
        let start = Instant::now();
        kernel.checkpoint_at(block % 2)?;
        let checkpoint_us = start.elapsed().as_secs_f64() * 1_000_000.0;
        automate(&mut kernel, block)?;
        if let Some(input) = input {
            kernel.input_mut(FRAMES)?.copy_from_slice(input);
        }
        let start = Instant::now();
        kernel.render(FRAMES)?;
        let render_us = start.elapsed().as_secs_f64() * 1_000_000.0;
        if block >= WARMUP {
            checkpoint.push(checkpoint_us);
            render.push(render_us);
            for sample in kernel.output(FRAMES)? {
                checksum = (checksum ^ u64::from(sample.to_bits())).wrapping_mul(0x100000001b3);
            }
        }
    }
    let mean = render.iter().sum::<f64>() / blocks as f64;
    checkpoint.sort_unstable_by(f64::total_cmp);
    render.sort_unstable_by(f64::total_cmp);
    println!(
        "{name},{blocks},{checksum:016x},{:.3},{mean:.3},{:.3},{:.3},{:.3}",
        percentile(&checkpoint, 50),
        percentile(&render, 50),
        percentile(&render, 95),
        percentile(&render, 99),
    );
    Ok(())
}

fn percentile(sorted: &[f64], percent: usize) -> f64 {
    sorted[(sorted.len() * percent).div_ceil(100) - 1]
}
