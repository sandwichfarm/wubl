use std::collections::BTreeMap;

use serde::Deserialize;
use wasmtime::{Instance, Memory, Store, StoreLimits, Trap};

use super::*;

// Check the guest ABI independently of the bundled Rust implementation.
const SLOT_COUNT: usize = 8;
const INVALID: i32 = -1;
const NOT_INITIALIZED: i32 = -2;

fn raw_instance(
    engine: &WasmDspEngine,
    kind: WasmDeviceKind,
) -> Result<(Store<StoreLimits>, Instance, Memory)> {
    let module = match kind {
        WasmDeviceKind::Poly => &engine.poly,
        WasmDeviceKind::FxSaturate => &engine.saturate,
    };
    let limits = StoreLimitsBuilder::new()
        .memory_size(MEMORY_BYTES)
        .memories(1)
        .instances(1)
        .tables(1)
        .table_elements(128)
        .build();
    let mut store = Store::new(&engine.engine, limits);
    store.limiter(|limits| limits);
    store.set_fuel(SETUP_FUEL)?;
    let instance = Instance::new(&mut store, module, &[])?;
    let memory = instance
        .get_memory(&mut store, "memory")
        .ok_or_else(|| anyhow::anyhow!("missing WASM DSP memory"))?;
    Ok((store, instance, memory))
}

fn raw_export(instance: &Instance, store: &mut Store<StoreLimits>, name: &str) -> Result<i32> {
    Ok(instance
        .get_typed_func::<(), i32>(&mut *store, name)?
        .call(store, ())?)
}

fn raw_output(
    memory: &Memory,
    store: &Store<StoreLimits>,
    address: usize,
    frames: usize,
) -> Vec<f32> {
    let end = address + frames * 2 * size_of::<f32>();
    bytemuck::cast_slice(&memory.data(store)[address..end]).to_vec()
}

fn ranges_overlap(a: (usize, usize), b: (usize, usize)) -> bool {
    a.0 < b.1 && b.0 < a.1
}

#[test]
fn expression_clamps_and_replays_with_the_voice_checkpoint() -> Result<()> {
    let engine = WasmDspEngine::new()?;
    let mut above_range = engine.instantiate(WasmDeviceKind::Poly, 48_000.0)?;
    let mut clamped = engine.instantiate(WasmDeviceKind::Poly, 48_000.0)?;
    for kernel in [&mut above_range, &mut clamped] {
        kernel.note_on(60.125, 0.8)?;
        kernel.note_on(67.0, 0.6)?;
        kernel.render(19)?;
        kernel.checkpoint()?;
    }
    assert!(above_range.expression(f64::NAN, 1., 0., 0.).is_err());
    assert!(
        above_range
            .expression(60.125, 1., f64::INFINITY, 0.)
            .is_err()
    );
    above_range.expression(60.125, 500., -5., 8.)?;
    clamped.expression(60.125, 48., -1., 1.)?;
    for kernel in [&mut above_range, &mut clamped] {
        kernel.render(128)?;
    }
    let expressed = clamped.output(128)?.to_vec();
    assert_eq!(above_range.output(128)?, expressed);

    above_range.restore()?;
    above_range.render(128)?;
    assert!(
        above_range
            .output(128)?
            .iter()
            .zip(&expressed)
            .any(|(a, b)| (a - b).abs() > 0.01)
    );
    above_range.restore()?;
    above_range.expression(60.125, 48., -1., 1.)?;
    above_range.render(128)?;
    assert_eq!(above_range.output(128)?, expressed);

    // Both voices enter release with the same expression history. Ignore updates afterwards.
    for kernel in [&mut above_range, &mut clamped] {
        kernel.note_off(60.125)?;
    }
    above_range.expression(60.125, -48., 0.7, 0.)?;
    for kernel in [&mut above_range, &mut clamped] {
        kernel.render(256)?;
    }
    assert_eq!(above_range.output(256)?, clamped.output(256)?);
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Reference {
    sample_rate: f64,
    devices: BTreeMap<String, Vec<Segment>>,
}

#[derive(Deserialize)]
struct Segment {
    frames: usize,
    #[serde(default)]
    params: BTreeMap<String, f64>,
    #[serde(default)]
    on: Vec<(f64, f64)>,
    #[serde(default)]
    off: Vec<f64>,
    #[serde(default)]
    panic: bool,
    check: Vec<(usize, f32)>,
}

#[test]
fn native_pcm_matches_the_typescript_reference() -> Result<()> {
    let fixture: Reference = serde_json::from_str(include_str!("../../reference.json"))?;
    let engine = WasmDspEngine::new()?;
    for (name, kind, latency) in [
        ("poly", WasmDeviceKind::Poly, 0),
        ("fx-saturate", WasmDeviceKind::FxSaturate, 21),
    ] {
        let mut kernel = engine.instantiate(kind, fixture.sample_rate)?;
        assert_eq!(kernel.latency(), latency);
        let mut t0 = 0;
        for step in &fixture.devices[name] {
            if step.panic {
                kernel.panic()?;
            }
            for (id, value) in &step.params {
                let index = kind.param_ids().iter().position(|&p| p == id).unwrap();
                kernel.param(index, *value)?;
            }
            for &(note, velocity) in &step.on {
                kernel.note_on(note, velocity)?;
            }
            for &note in &step.off {
                kernel.note_off(note)?;
            }
            if kind == WasmDeviceKind::FxSaturate {
                for (i, sample) in kernel.input_mut(step.frames)?.iter_mut().enumerate() {
                    let frame = t0 + i / 2;
                    *sample = if i % 2 == 0 {
                        ((frame * 73 % 129) as f32 - 64.0) / 32.0
                    } else {
                        ((frame * 47 % 89) as f32 - 44.0) / 64.0
                    };
                }
            }
            kernel.render(step.frames)?;
            let output = kernel.output(step.frames)?;
            for &(index, expected) in &step.check {
                assert!(
                    (output[index] - expected).abs() < 2e-6,
                    "{name} segment {t0} sample {index}: {} vs {expected}",
                    output[index]
                );
            }
            t0 += step.frames;
        }
    }
    Ok(())
}

#[test]
fn raw_slot_selection_has_fixed_disjoint_buffers_and_rejects_invalid_slots() -> Result<()> {
    let engine = WasmDspEngine::new()?;
    for kind in [WasmDeviceKind::Poly, WasmDeviceKind::FxSaturate] {
        let (mut store, instance, memory) = raw_instance(&engine, kind)?;
        let abi = instance.get_typed_func::<(), i32>(&mut store, "dsp_abi_version")?;
        assert_eq!(abi.call(&mut store, ())?, 4);
        assert_eq!(memory.data_size(&store), MEMORY_BYTES);
        let select = instance.get_typed_func::<i32, i32>(&mut store, "dsp_select")?;
        let render = instance.get_typed_func::<i32, i32>(&mut store, "dsp_render")?;
        let mut ranges = Vec::new();
        for slot in 0..SLOT_COUNT {
            assert_eq!(select.call(&mut store, slot as i32)?, 0);
            let frames = raw_export(&instance, &mut store, "dsp_max_frames")? as usize;
            assert_eq!(frames, if slot == 0 { WASM_MAX_FRAMES } else { 512 });
            assert_eq!(render.call(&mut store, (frames + 1) as i32)?, INVALID);
            assert_eq!(render.call(&mut store, frames as i32)?, NOT_INITIALIZED);
            let bytes = frames * 2 * size_of::<f32>();
            for name in ["dsp_input_ptr", "dsp_output_ptr"] {
                let address = usize::try_from(raw_export(&instance, &mut store, name)?)?;
                assert!(address + bytes <= MEMORY_BYTES);
                ranges.push((address, address + bytes));
            }
        }
        for (index, range) in ranges.iter().enumerate() {
            assert!(
                ranges
                    .iter()
                    .skip(index + 1)
                    .all(|other| !ranges_overlap(*range, *other))
            );
        }
        assert_eq!(select.call(&mut store, -1)?, -1);
        assert_eq!(raw_export(&instance, &mut store, "dsp_max_frames")?, 512);
        assert_eq!(select.call(&mut store, SLOT_COUNT as i32)?, -1);
        assert_eq!(raw_export(&instance, &mut store, "dsp_max_frames")?, 512);
    }
    Ok(())
}

#[test]
fn raw_slot_selection_keeps_device_and_checkpoint_state_independent() -> Result<()> {
    let engine = WasmDspEngine::new()?;
    let (mut bank_store, bank, bank_memory) = raw_instance(&engine, WasmDeviceKind::Poly)?;
    let (mut reference_store, reference, reference_memory) =
        raw_instance(&engine, WasmDeviceKind::Poly)?;
    let (mut slot_one_store, slot_one_reference, slot_one_memory) =
        raw_instance(&engine, WasmDeviceKind::Poly)?;
    let select = bank.get_typed_func::<i32, i32>(&mut bank_store, "dsp_select")?;
    let init = bank.get_typed_func::<f64, i32>(&mut bank_store, "dsp_init")?;
    let note_on = bank.get_typed_func::<(f64, f64), i32>(&mut bank_store, "dsp_note_on")?;
    let render = bank.get_typed_func::<i32, i32>(&mut bank_store, "dsp_render")?;
    let checkpoint = bank.get_typed_func::<i32, i32>(&mut bank_store, "dsp_checkpoint")?;
    let restore = bank.get_typed_func::<i32, i32>(&mut bank_store, "dsp_restore")?;
    let out = bank.get_typed_func::<(), i32>(&mut bank_store, "dsp_output_ptr")?;
    assert_eq!(init.call(&mut bank_store, 48_000.0)?, 0);
    assert_eq!(note_on.call(&mut bank_store, (60.0, 0.8))?, 0);
    assert_eq!(render.call(&mut bank_store, 512)?, 0);
    assert_eq!(checkpoint.call(&mut bank_store, 0)?, 0);

    let address = usize::try_from(out.call(&mut bank_store, ())?)?;
    let slot_zero_first = raw_output(&bank_memory, &bank_store, address, 512);
    assert_eq!(select.call(&mut bank_store, 1)?, 0);
    assert_eq!(restore.call(&mut bank_store, 0)?, NOT_INITIALIZED);
    assert_eq!(init.call(&mut bank_store, 48_000.0)?, 0);
    assert_eq!(note_on.call(&mut bank_store, (72.0, 0.7))?, 0);
    assert_eq!(render.call(&mut bank_store, 512)?, 0);
    let address = usize::try_from(out.call(&mut bank_store, ())?)?;
    let slot_one_output = raw_output(&bank_memory, &bank_store, address, 512);
    assert_ne!(slot_zero_first, slot_one_output);
    assert_eq!(select.call(&mut bank_store, 0)?, 0);
    let address = usize::try_from(out.call(&mut bank_store, ())?)?;
    assert_eq!(
        raw_output(&bank_memory, &bank_store, address, 512),
        slot_zero_first
    );

    let slot_one_init =
        slot_one_reference.get_typed_func::<f64, i32>(&mut slot_one_store, "dsp_init")?;
    let slot_one_note =
        slot_one_reference.get_typed_func::<(f64, f64), i32>(&mut slot_one_store, "dsp_note_on")?;
    let slot_one_render =
        slot_one_reference.get_typed_func::<i32, i32>(&mut slot_one_store, "dsp_render")?;
    let slot_one_out =
        slot_one_reference.get_typed_func::<(), i32>(&mut slot_one_store, "dsp_output_ptr")?;
    assert_eq!(slot_one_init.call(&mut slot_one_store, 48_000.0)?, 0);
    assert_eq!(slot_one_note.call(&mut slot_one_store, (72.0, 0.7))?, 0);
    assert_eq!(slot_one_render.call(&mut slot_one_store, 512)?, 0);
    let address = usize::try_from(slot_one_out.call(&mut slot_one_store, ())?)?;
    assert_eq!(
        raw_output(&slot_one_memory, &slot_one_store, address, 512),
        slot_one_output
    );

    let reference_init = reference.get_typed_func::<f64, i32>(&mut reference_store, "dsp_init")?;
    let reference_note =
        reference.get_typed_func::<(f64, f64), i32>(&mut reference_store, "dsp_note_on")?;
    let reference_render =
        reference.get_typed_func::<i32, i32>(&mut reference_store, "dsp_render")?;
    let reference_out =
        reference.get_typed_func::<(), i32>(&mut reference_store, "dsp_output_ptr")?;
    assert_eq!(reference_init.call(&mut reference_store, 48_000.0)?, 0);
    assert_eq!(reference_note.call(&mut reference_store, (60.0, 0.8))?, 0);
    assert_eq!(reference_render.call(&mut reference_store, 512)?, 0);
    let address = usize::try_from(reference_out.call(&mut reference_store, ())?)?;
    let _ = raw_output(&reference_memory, &reference_store, address, 512);
    assert_eq!(reference_render.call(&mut reference_store, 512)?, 0);
    let address = usize::try_from(reference_out.call(&mut reference_store, ())?)?;
    let expected_second = raw_output(&reference_memory, &reference_store, address, 512);

    assert_eq!(select.call(&mut bank_store, 0)?, 0);
    assert_eq!(render.call(&mut bank_store, 512)?, 0);
    let address = usize::try_from(out.call(&mut bank_store, ())?)?;
    let bank_second = raw_output(&bank_memory, &bank_store, address, 512);
    assert_eq!(bank_second, expected_second);
    assert_eq!(select.call(&mut bank_store, 1)?, 0);
    assert_eq!(render.call(&mut bank_store, 512)?, 0);
    let address = usize::try_from(out.call(&mut bank_store, ())?)?;
    let bank_slot_one_second = raw_output(&bank_memory, &bank_store, address, 512);
    assert_eq!(slot_one_render.call(&mut slot_one_store, 512)?, 0);
    let address = usize::try_from(slot_one_out.call(&mut slot_one_store, ())?)?;
    assert_eq!(
        bank_slot_one_second,
        raw_output(&slot_one_memory, &slot_one_store, address, 512)
    );
    assert_eq!(select.call(&mut bank_store, 0)?, 0);
    assert_eq!(restore.call(&mut bank_store, 0)?, 0);
    assert_eq!(render.call(&mut bank_store, 512)?, 0);
    let address = usize::try_from(out.call(&mut bank_store, ())?)?;
    assert_eq!(
        raw_output(&bank_memory, &bank_store, address, 512),
        expected_second
    );

    assert_eq!(select.call(&mut bank_store, 1)?, 0);
    assert_eq!(init.call(&mut bank_store, 48_000.0)?, 0);
    assert_eq!(restore.call(&mut bank_store, 0)?, NOT_INITIALIZED);
    assert_eq!(select.call(&mut bank_store, 0)?, 0);
    assert_eq!(restore.call(&mut bank_store, 0)?, 0);
    Ok(())
}

#[test]
fn render_bounds_cover_maximum_work_and_trap_without_fuel() -> Result<()> {
    let engine = WasmDspEngine::new()?;
    let mut poly = engine.instantiate(WasmDeviceKind::Poly, 384_000.0)?;
    poly.param(0, 3.0)?;
    poly.param(1, 3.0)?;
    poly.param(21, 1.0)?;
    for note in 107..115 {
        poly.note_on(f64::from(note), 1.0)?;
    }
    poly.render(WASM_MAX_FRAMES)?;
    assert!(
        poly.output(WASM_MAX_FRAMES)?
            .iter()
            .all(|sample| sample.is_finite())
    );
    assert!(
        poly.output(WASM_MAX_FRAMES)?
            .iter()
            .any(|sample| sample.abs() > 0.1)
    );
    assert!(poly.render(WASM_MAX_FRAMES + 1).is_err());
    assert!(poly.input_mut(0).is_err());
    assert!(poly.param(usize::MAX, 1.0).is_err());

    let mut fx = engine.instantiate(WasmDeviceKind::FxSaturate, 384_000.0)?;
    fx.input_mut(WASM_MAX_FRAMES)?.fill(4.0);
    fx.render(1)?;
    fx.param(0, 1.0)?;
    fx.render(128)?;
    fx.param(0, 2.0)?;
    fx.param(2, 100.0)?;
    fx.param(3, 12.0)?;
    fx.render(WASM_MAX_FRAMES)?;
    assert!(
        fx.output(WASM_MAX_FRAMES)?
            .iter()
            .all(|sample| sample.is_finite())
    );
    assert!(fx.memory.grow(&mut fx.store, 1).is_err());
    assert_eq!(fx.memory.data_size(&fx.store), MEMORY_BYTES);
    fx.store.set_fuel(0)?;
    let error = fx.render.call(&mut fx.store, 128).unwrap_err();
    assert_eq!(error.downcast_ref::<Trap>(), Some(&Trap::OutOfFuel));
    Ok(())
}

#[test]
fn checkpoints_restore_dsp_state_for_replaying_the_current_block() -> Result<()> {
    let engine = WasmDspEngine::new()?;
    for kind in [WasmDeviceKind::Poly, WasmDeviceKind::FxSaturate] {
        let mut kernel = engine.instantiate(kind, 48_000.0)?;
        assert!(kernel.restore().is_err());
        assert!(kernel.restore_at(1).is_err());
        assert!(kernel.restore_at(usize::MAX).is_err());
        assert!(kernel.checkpoint_at(2).is_err());
        kernel.note_on(60.0, 0.8)?;
        kernel.input_mut(128)?.fill(0.7);
        kernel.render(128)?;
        kernel.checkpoint()?;
        kernel.param(0, 1.0)?;
        kernel.note_on(62.0, 0.7)?;
        kernel.render(128)?;
        let expected = kernel.output(128)?.to_vec();
        kernel.checkpoint_at(1)?;
        kernel.render(128)?;
        let successor = kernel.output(128)?.to_vec();
        kernel.panic()?;
        kernel.render(128)?;
        kernel.restore()?;
        kernel.param(0, 1.0)?;
        kernel.note_on(62.0, 0.7)?;
        kernel.render(128)?;
        assert_eq!(kernel.output(128)?, expected);
        kernel.panic()?;
        kernel.restore_at(1)?;
        kernel.render(128)?;
        assert_eq!(kernel.output(128)?, successor);
    }
    Ok(())
}
