//! Native synchronous consumer of the same bundled DSP modules as the AudioWorklet.

use anyhow::{Result, ensure};
use wasmtime::{
    Config, Engine, Instance, Memory, Module, Store, StoreLimits, StoreLimitsBuilder, TypedFunc,
};

#[cfg(not(target_endian = "little"))]
compile_error!("direct WASM PCM views require a little-endian host");

pub const WASM_MAX_FRAMES: usize = 8192;
const ABI_VERSION: i32 = 4;
const BUFFER_BYTES: usize = WASM_MAX_FRAMES * 2 * size_of::<f32>();
const MEMORY_BYTES: usize = 524_288;
const MEMORY_PAGES: u64 = 8;
const SETUP_FUEL: u64 = 2_000_000;
const EVENT_FUEL: u64 = 30_000;
const RENDER_BASE_FUEL: u64 = 20_000;
const RENDER_FRAME_FUEL: u64 = 18_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(i32)]
pub enum WasmDeviceKind {
    Poly = 1,
    FxSaturate = 2,
}

impl WasmDeviceKind {
    pub const fn param_ids(self) -> &'static [&'static str] {
        match self {
            Self::Poly => &[
                "wave1", "wave2", "detune", "tune2", "osc1", "osc2", "sub", "noise", "cutoff",
                "res", "envamt", "keytrk", "fatk", "fdec", "fsus", "frel", "atk", "dec", "sus",
                "rel", "glide", "unison", "spread", "drive",
            ],
            Self::FxSaturate => &["type", "drive", "tone", "out", "mix"],
        }
    }
}

/// Compile the two trusted artifacts before entering the audio path. Clones
/// share the compiled modules and can instantiate separate device states.
#[derive(Clone)]
pub struct WasmDspEngine {
    engine: Engine,
    poly: Module,
    saturate: Module,
}

impl WasmDspEngine {
    pub fn new() -> Result<Self> {
        let mut config = Config::new();
        config.consume_fuel(true);
        let engine = Engine::new(&config)?;
        let poly = Module::new(&engine, include_bytes!("../../wasm/poly.wasm"))?;
        let saturate = Module::new(&engine, include_bytes!("../../wasm/fx-saturate.wasm"))?;
        Ok(Self {
            engine,
            poly,
            saturate,
        })
    }

    pub fn instantiate(&self, kind: WasmDeviceKind, sample_rate: f64) -> Result<WasmKernel> {
        let module = match kind {
            WasmDeviceKind::Poly => &self.poly,
            WasmDeviceKind::FxSaturate => &self.saturate,
        };
        let limits = StoreLimitsBuilder::new()
            .memory_size(MEMORY_BYTES)
            .memories(1)
            .instances(1)
            .tables(1)
            .table_elements(128)
            .build();
        let mut store = Store::new(&self.engine, limits);
        store.limiter(|limits| limits);
        store.set_fuel(SETUP_FUEL)?;
        let instance = Instance::new(&mut store, module, &[])?;
        let abi = instance
            .get_typed_func::<(), i32>(&mut store, "dsp_abi_version")?
            .call(&mut store, ())?;
        let kind_id = instance
            .get_typed_func::<(), i32>(&mut store, "dsp_kind")?
            .call(&mut store, ())?;
        let frames = instance
            .get_typed_func::<(), i32>(&mut store, "dsp_max_frames")?
            .call(&mut store, ())?;
        let param_count = instance
            .get_typed_func::<(), i32>(&mut store, "dsp_param_count")?
            .call(&mut store, ())?;
        ensure!(
            abi == ABI_VERSION
                && kind_id == kind as i32
                && frames == WASM_MAX_FRAMES as i32
                && param_count == kind.param_ids().len() as i32,
            "incompatible WASM DSP ABI"
        );
        let latency = instance
            .get_typed_func::<(), i32>(&mut store, "dsp_latency")?
            .call(&mut store, ())?;
        let latency = usize::try_from(latency)?;
        let memory = instance
            .get_memory(&mut store, "memory")
            .ok_or_else(|| anyhow::anyhow!("missing WASM DSP memory"))?;
        let memory_type = memory.ty(&store);
        ensure!(
            memory_type.minimum() == MEMORY_PAGES
                && memory_type.maximum() == Some(MEMORY_PAGES)
                && memory.data_size(&store) == MEMORY_BYTES,
            "WASM DSP memory must be fixed at eight pages"
        );
        let input = buffer_address(&instance, &mut store, "dsp_input_ptr")?;
        let output = buffer_address(&instance, &mut store, "dsp_output_ptr")?;
        ensure!(
            input.abs_diff(output) >= BUFFER_BYTES,
            "overlapping WASM DSP buffers"
        );
        let init = instance.get_typed_func::<f64, i32>(&mut store, "dsp_init")?;
        check_status(init.call(&mut store, sample_rate)?, "initialization")?;
        Ok(WasmKernel {
            kind,
            latency,
            memory,
            input,
            output,
            param: instance.get_typed_func(&mut store, "dsp_param")?,
            note_on: instance.get_typed_func(&mut store, "dsp_note_on")?,
            note_off: instance.get_typed_func(&mut store, "dsp_note_off")?,
            expression: instance.get_typed_func(&mut store, "dsp_expression")?,
            panic: instance.get_typed_func(&mut store, "dsp_panic")?,
            checkpoint: instance.get_typed_func(&mut store, "dsp_checkpoint")?,
            restore: instance.get_typed_func(&mut store, "dsp_restore")?,
            render: instance.get_typed_func(&mut store, "dsp_render")?,
            store,
        })
    }
}

fn buffer_address(
    instance: &Instance,
    store: &mut Store<StoreLimits>,
    export: &str,
) -> Result<usize> {
    let pointer = instance
        .get_typed_func::<(), i32>(&mut *store, export)?
        .call(store, ())?;
    let address = usize::try_from(pointer)?;
    ensure!(
        address % align_of::<f32>() == 0 && address + BUFFER_BYTES <= MEMORY_BYTES,
        "invalid WASM DSP buffer address"
    );
    Ok(address)
}

fn check_status(code: i32, operation: &str) -> Result<()> {
    ensure!(code == 0, "WASM DSP {operation} failed ({code})");
    Ok(())
}

fn check_frames(frames: usize) -> Result<()> {
    ensure!(
        (1..=WASM_MAX_FRAMES).contains(&frames),
        "invalid WASM DSP segment length"
    );
    Ok(())
}

/// Independent DSP state and fixed input/output memory for one device.
pub struct WasmKernel {
    kind: WasmDeviceKind,
    latency: usize,
    store: Store<StoreLimits>,
    memory: Memory,
    input: usize,
    output: usize,
    param: TypedFunc<(i32, f64), i32>,
    note_on: TypedFunc<(f64, f64), i32>,
    note_off: TypedFunc<f64, i32>,
    expression: TypedFunc<(f64, f64, f64, f64), i32>,
    panic: TypedFunc<(), i32>,
    checkpoint: TypedFunc<i32, i32>,
    restore: TypedFunc<i32, i32>,
    render: TypedFunc<i32, i32>,
}

impl WasmKernel {
    pub const fn kind(&self) -> WasmDeviceKind {
        self.kind
    }

    pub const fn latency(&self) -> usize {
        self.latency
    }

    pub fn input_mut(&mut self, frames: usize) -> Result<&mut [f32]> {
        check_frames(frames)?;
        let end = self.input + frames * 2 * size_of::<f32>();
        Ok(bytemuck::cast_slice_mut(
            &mut self.memory.data_mut(&mut self.store)[self.input..end],
        ))
    }

    pub fn output(&self, frames: usize) -> Result<&[f32]> {
        check_frames(frames)?;
        let end = self.output + frames * 2 * size_of::<f32>();
        Ok(bytemuck::cast_slice(
            &self.memory.data(&self.store)[self.output..end],
        ))
    }

    pub fn param(&mut self, index: usize, value: f64) -> Result<()> {
        ensure!(
            index < self.kind.param_ids().len(),
            "invalid WASM DSP parameter index"
        );
        self.store.set_fuel(EVENT_FUEL)?;
        check_status(
            self.param.call(&mut self.store, (index as i32, value))?,
            "parameter",
        )
    }

    pub fn note_on(&mut self, note: f64, velocity: f64) -> Result<()> {
        self.store.set_fuel(EVENT_FUEL)?;
        check_status(
            self.note_on.call(&mut self.store, (note, velocity))?,
            "note-on",
        )
    }

    pub fn note_off(&mut self, note: f64) -> Result<()> {
        self.store.set_fuel(EVENT_FUEL)?;
        check_status(self.note_off.call(&mut self.store, note)?, "note-off")
    }

    pub fn expression(&mut self, note: f64, bend: f64, slide: f64, pressure: f64) -> Result<()> {
        self.store.set_fuel(EVENT_FUEL)?;
        check_status(
            self.expression
                .call(&mut self.store, (note, bend, slide, pressure))?,
            "expression",
        )
    }

    pub fn panic(&mut self) -> Result<()> {
        self.store.set_fuel(EVENT_FUEL)?;
        check_status(self.panic.call(&mut self.store, ())?, "panic")
    }

    /// Save this device's DSP state at the start of the current mixer block.
    pub fn checkpoint(&mut self) -> Result<()> {
        self.checkpoint_at(0)
    }

    pub fn checkpoint_at(&mut self, slot: usize) -> Result<()> {
        ensure!(slot < 2, "invalid checkpoint slot");
        self.store.set_fuel(EVENT_FUEL)?;
        check_status(
            self.checkpoint.call(&mut self.store, slot as i32)?,
            "checkpoint",
        )
    }

    /// Restore the DSP state, keeping both PCM views and the checkpoint intact.
    pub fn restore(&mut self) -> Result<()> {
        self.restore_at(0)
    }

    pub fn restore_at(&mut self, slot: usize) -> Result<()> {
        ensure!(slot < 2, "invalid checkpoint slot");
        self.store.set_fuel(EVENT_FUEL)?;
        check_status(self.restore.call(&mut self.store, slot as i32)?, "restore")
    }

    /// Process one segment. Effects read the PCM supplied in `input_mut`, so
    /// fill that view with zero for silence. Instruments ignore the input.
    pub fn render(&mut self, frames: usize) -> Result<()> {
        check_frames(frames)?;
        self.store
            .set_fuel(RENDER_BASE_FUEL + frames as u64 * RENDER_FRAME_FUEL)?;
        check_status(self.render.call(&mut self.store, frames as i32)?, "render")
    }
}

#[cfg(test)]
mod tests;
