//! DeviceHost interop fixture. One resident sample and one note per Work.
use flow_guest::{Block, Error, Offer, Processor, Result, Signal, Value, export, map};

const STEREO: usize = 8;
const MAX_FRAMES: usize = 5 * 1024 * 1024 / STEREO;

fn text<'a>(meta: &'a Value, key: &str) -> Result<&'a str> {
    meta.get(key)
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty() && s.encode_utf16().count() <= 256)
        .ok_or(Error::Invalid)
}

fn index(meta: &Value, key: &str) -> Result<usize> {
    Ok(meta
        .get(key)
        .and_then(Value::as_u32)
        .ok_or(Error::Invalid)? as usize)
}

fn valid_pcm(bytes: &[u8]) -> bool {
    bytes
        .as_chunks::<4>()
        .0
        .iter()
        .all(|v| (-4.0..=4.0).contains(&f32::from_le_bytes(*v)))
}

// A single forward zone starts on the corresponding note's absolute tick.
fn attack(zone: &Value, on: &Value, start: u64) -> Result<usize> {
    let tick = zone
        .get("t")
        .and_then(Value::as_i64)
        .ok_or(Error::Invalid)?;
    if text(zone, "kind")? != "zone"
        || text(on, "kind")? != "on"
        || on.get("t") != zone.get("t")
        || index(zone, "note")? != index(on, "note")?
        || index(zone, "semis")? != 0
        || index(zone, "gain")? != 1
        || index(on, "vel")? != 1
        || zone
            .get("reverse")
            .is_some_and(|v| v.as_bool() != Some(false))
    {
        return Err(Error::Invalid);
    }
    usize::try_from(tick - start as i64).map_err(|_| Error::Invalid)
}

#[derive(Default)]
struct Sample {
    id: String,
    serial: i64,
    frames: usize,
    chunks: u32,
    pcm: Vec<u8>,
}

impl Sample {
    fn pending(&self) -> bool {
        self.pcm.len() != self.frames * STEREO
    }

    fn chunk(&mut self, meta: &Value, data: &[u8]) -> Result<Value> {
        let id = text(meta, "id")?;
        let serial = meta
            .get("serial")
            .and_then(Value::as_i64)
            .ok_or(Error::Invalid)?;
        let frames = index(meta, "frames")?;
        let offset = index(meta, "offset")?;
        if !(1..=MAX_FRAMES).contains(&frames)
            || offset != self.pcm.len() / STEREO
            || data.is_empty()
            || !data.len().is_multiple_of(STEREO)
            || offset + data.len() / STEREO > frames
            || !valid_pcm(data)
        {
            return Err(Error::Invalid);
        }
        if self.id.is_empty() {
            if serial != self.serial + 1 {
                return Err(Error::Invalid);
            }
            self.pcm
                .try_reserve_exact(frames * STEREO)
                .map_err(|_| Error::Space)?;
            self.id = id.into();
            self.serial = serial;
            self.frames = frames;
        } else if !self.pending() || self.id != id || serial != self.serial || frames != self.frames
        {
            return Err(Error::Invalid);
        }
        // The SDK loan ends on return. Acknowledge only validated, owned bytes.
        self.pcm.extend_from_slice(data);
        self.chunks += 1;
        let next = (self.pcm.len() / STEREO) as u32;
        Ok(map! { "type" => "sample.ack", "id" => id, "serial" => serial, "offset" => next })
    }

    fn forget(&mut self, id: &str) {
        if self.id == id {
            self.id.clear();
            self.frames = 0;
            self.chunks = 0;
            self.pcm.clear();
        }
    }
}

struct Proof {
    configured: bool,
    max_bytes: u32,
    gain: f64,
    sample: Sample,
}

impl Proof {
    fn snapshot(&self) -> Value {
        let device = map! {
            "serial" => self.sample.serial, "chunks" => self.sample.chunks,
            "frames" => self.sample.frames as u32, "maxBytes" => self.max_bytes,
        };
        map! { "params" => map! { "gain" => self.gain }, "device" => device }
    }
}

impl Processor for Proof {
    fn open(offer: Offer) -> Result<(Self, Value)> {
        let gain =
            map! { "id" => "gain", "name" => "GAIN", "min" => 0, "max" => 1, "default" => 1 };
        let page = map! { "name" => "PROOF", "params" => vec![Value::from("gain")] };
        let hello = map! {
            "type" => "hello", "transport" => "flow", "protocol" => "0.6.0",
            "params" => vec![gain], "pages" => vec![page], "encodings" => vec![Value::from("f32")],
            "samples" => true, "sidechain" => true,
        };
        let guest = Self {
            configured: false,
            max_bytes: offer.max_bytes,
            gain: 1.0,
            sample: Sample::default(),
        };
        Ok((guest, hello))
    }

    fn signal(&mut self, signal: Signal<'_>) -> Result<Option<Value>> {
        let meta = &signal.meta;
        let kind = text(meta, "type")?;
        if self.configured && kind == "sample.chunk" {
            return self.sample.chunk(meta, signal.data).map(Some);
        }
        if self.sample.pending() || !signal.data.is_empty() {
            return Err(Error::Invalid);
        }
        match kind {
            "configure" => {
                if text(meta, "protocol")? != "0.6.0"
                    || text(meta, "encoding")? != "f32"
                    || index(meta, "channels")? != 2
                    || index(meta, "sampleRate")? != 48000
                    || index(meta, "blockFrames")? != 512
                {
                    return Err(Error::Unsupported);
                }
                self.configured = true;
                Ok(Some(map! { "type" => "ready" }))
            }
            "sample.drop" => {
                self.sample.forget(text(meta, "id")?);
                Ok(None)
            }
            "state.get" => Ok(Some(map! {
                "type" => "state", "id" => text(meta, "id")?, "state" => self.snapshot(),
            })),
            "state.set" => {
                self.gain = meta
                    .get("state")
                    .and_then(|s| s.get("params"))
                    .and_then(|p| p.get("gain"))
                    .and_then(Value::as_f64)
                    .filter(|v| (0.0..=1.0).contains(v))
                    .ok_or(Error::Invalid)?;
                Ok(None)
            }
            _ => Err(Error::Invalid),
        }
    }

    fn process(&mut self, block: Block<'_>) -> Result<()> {
        let meta = block.meta.ok_or(Error::Invalid)?;
        if !self.configured
            || self.sample.pending()
            || block.count != 512
            || block.output.len() != 512 * STEREO
            || meta.get("hasInput").is_some()
        {
            return Err(Error::Invalid);
        }
        let side = match meta.get("hasSidechain") {
            Some(Value::Bool(true)) if block.input.len() == block.output.len() => block.input,
            None if block.input.is_empty() => &[],
            _ => return Err(Error::Invalid),
        };
        let events = meta
            .get("events")
            .and_then(Value::as_array)
            .ok_or(Error::Invalid)?;
        if events.is_empty() {
            return Ok(());
        }
        let [zone, on] = events else {
            return Err(Error::Invalid);
        };
        let offset = attack(zone, on, block.start)?;
        let start = index(zone, "start")?;
        let length = index(zone, "frames")?;
        if offset >= 512 || !(1..=512 - offset).contains(&length) {
            return Err(Error::Invalid);
        }
        if text(zone, "sample")? != self.sample.id {
            return Ok(());
        }
        if start > self.sample.frames || length > self.sample.frames - start {
            return Err(Error::Invalid);
        }
        let pcm = self.sample.pcm.as_chunks::<4>().0;
        let modulation = if valid_pcm(side) {
            side.as_chunks::<4>().0
        } else {
            &[]
        };
        let out = block.output.as_chunks_mut::<4>().0;
        for i in 0..length * 2 {
            let at = offset * 2 + i;
            let sample = f32::from_le_bytes(pcm[start * 2 + i]);
            let extra = modulation.get(at).copied().map_or(0.0, f32::from_le_bytes);
            let mixed = (f64::from(sample) + f64::from(extra)) * self.gain;
            out[at] = (mixed.clamp(-4.0, 4.0) as f32).to_le_bytes();
        }
        Ok(())
    }
}

export!(
    Proof,
    profile = "wubl.audio/1",
    name = "sample-proof",
    role = "instrument",
    max_bytes = 65536
);
