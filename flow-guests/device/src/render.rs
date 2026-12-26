//! Work payloads store one raw interleaved stereo f32 frame per tick.
use crate::{Module, Note, Patch, identifier};
use flow_guest::{Block, Error, Result, Value};

const STEREO: usize = 8;
const STANDARD_BLOCK: u32 = 512;
const OFFLINE_LIMIT: u32 = 8 * STANDARD_BLOCK;

fn flag(meta: &Value, key: &str) -> bool {
    meta.get(key).and_then(Value::as_bool) == Some(true)
}

fn valid_tempo(bpm: f64) -> bool {
    bpm > 0.0 && bpm <= 9_007_199_254_740_991.0
}

fn validate_clock(meta: &Value) -> Result<()> {
    for name in ["hasInput", "hasSidechain", "offline", "recording"] {
        if meta.get(name).is_some() && !flag(meta, name) {
            return Err(Error::Invalid);
        }
    }
    let bpm = meta
        .get("bpm")
        .and_then(Value::as_f64)
        .ok_or(Error::Invalid)?;
    if !valid_tempo(bpm) || meta.get("playing").and_then(Value::as_bool).is_none() {
        return Err(Error::Invalid);
    }
    Ok(())
}

fn audio<'a, D: Module>(meta: &Value, raw: &'a [u8], frames: u32) -> Result<&'a [u8]> {
    let count = if flag(meta, "hasInput") {
        frames as usize * STEREO
    } else {
        0
    };
    // Neither module consumes a modulator. A malformed sidechain sample
    // stays silent, but the declared plane must occupy its full byte span.
    let sidechain = if flag(meta, "hasSidechain") {
        frames as usize * STEREO
    } else {
        0
    };
    checked_main::<D>(raw, count, sidechain)
}

fn checked_main<D: Module>(raw: &[u8], count: usize, sidechain: usize) -> Result<&[u8]> {
    if count > 0 && !D::EFFECT || raw.len() != count + sidechain {
        return Err(Error::Invalid);
    }
    // Summing several bounded device outputs can exceed ±4 on an effect bus.
    let input = &raw[..count];
    if input
        .as_chunks::<4>()
        .0
        .iter()
        .any(|b| !f32::from_le_bytes(*b).is_finite())
    {
        return Err(Error::Invalid);
    }
    Ok(input)
}

fn check_span<D: Module>(meta: &Value, frames: u32, block: u32, events: &[Value]) -> Result<()> {
    let valid = D::OFFLINE_SPANS
        && block == STANDARD_BLOCK
        && meta.get("offlineBlockFrames").and_then(Value::as_u32) == Some(block)
        && flag(meta, "offline")
        && !flag(meta, "recording")
        && !flag(meta, "hasSidechain")
        && flag(meta, "hasInput") == D::EFFECT
        && events.is_empty()
        && frames > block
        && frames <= OFFLINE_LIMIT
        && frames.is_multiple_of(block);
    if valid { Ok(()) } else { Err(Error::Invalid) }
}

fn read_frame(raw: &[u8], offset: usize) -> [f64; 2] {
    if raw.is_empty() {
        return [0.0; 2];
    }
    let bytes = &raw[offset..offset + STEREO];
    let channels = bytes.as_chunks::<4>().0;
    [
        f32::from_le_bytes(channels[0]).into(),
        f32::from_le_bytes(channels[1]).into(),
    ]
}

fn render(dsp: &mut impl Module, input: &[u8], output: &mut [u8], start: usize, end: usize) {
    for (i, dst) in output[start..end]
        .as_chunks_mut::<STEREO>()
        .0
        .iter_mut()
        .enumerate()
    {
        let [left, right] = dsp.sample(read_frame(input, start + i * STEREO));
        dst[..4].copy_from_slice(&(left as f32).to_le_bytes());
        dst[4..].copy_from_slice(&(right as f32).to_le_bytes());
    }
}

fn apply<D: Module>(dsp: &mut D, patch: &mut Patch<D::Control>, event: &Value) -> Result<()> {
    let number = |name| {
        event
            .get(name)
            .and_then(Value::as_f64)
            .ok_or(Error::Invalid)
    };
    let note = || {
        event
            .get("note")
            .and_then(Value::as_u32)
            .filter(|n| *n <= 127)
            .map(|n| n as u8)
            .ok_or(Error::Invalid)
    };
    match event.get("kind").and_then(Value::as_str) {
        Some("panic") => dsp.panic(),
        Some("param") => patch.change(dsp, identifier(event)?, number("value")?),
        Some("on") => dsp.note(Note::On(note()?, number("vel")?)),
        Some("off") => dsp.note(Note::Off(note()?)),
        Some("fx") => dsp.note(Note::Effect(note()?, identifier(event)?, number("value")?)),
        // No sample zones or module-defined data on these two devices.
        Some("zone" | "data") => {}
        _ => return Err(Error::Invalid),
    }
    Ok(())
}

pub(crate) fn process<D: Module>(
    dsp: &mut D,
    patch: &mut Patch<D::Control>,
    block: Block<'_>,
    block_frames: u32,
) -> Result<()> {
    let Block {
        start,
        count,
        input,
        output,
        meta,
    } = block;
    if !(1..=8192).contains(&count) || output.len() != count as usize * STEREO {
        return Err(Error::Invalid);
    }
    let meta = meta.ok_or(Error::Invalid)?;
    // A scalar denotes only a playing, event-free, unrecorded live interval.
    // The host selects this form using its own current-build approval.
    if let Some(bpm) = meta.as_f64() {
        if count != STANDARD_BLOCK || !valid_tempo(bpm) {
            return Err(Error::Invalid);
        }
        let bytes = if input.is_empty() { 0 } else { output.len() };
        let main = checked_main::<D>(input, bytes, 0)?;
        render(dsp, main, output, 0, output.len());
        return Ok(());
    }
    validate_clock(&meta)?;
    let input = audio::<D>(&meta, input, count)?;
    let events = meta
        .get("events")
        .and_then(Value::as_array)
        .ok_or(Error::Invalid)?;
    if meta.get("offlineBlockFrames").is_some() {
        check_span::<D>(&meta, count, block_frames, events)?;
        let size = block_frames as usize * STEREO;
        for at in (0..output.len()).step_by(size) {
            render(dsp, input, output, at, at + size);
        }
        return Ok(());
    }

    // Work intervals are half-open. Preserve the authored order, including ties.
    let mut cursor = 0;
    for event in events {
        let tick = event
            .get("t")
            .and_then(Value::as_i64)
            .ok_or(Error::Invalid)?;
        let offset = u64::try_from(tick)
            .ok()
            .and_then(|t| t.checked_sub(start))
            .filter(|t| *t < u64::from(count))
            .ok_or(Error::Invalid)? as usize
            * STEREO;
        if offset < cursor {
            return Err(Error::Invalid);
        }
        render(dsp, input, output, cursor, offset);
        apply(dsp, patch, event)?;
        cursor = offset;
    }
    render(dsp, input, output, cursor, output.len());
    Ok(())
}
