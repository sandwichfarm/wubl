//! Charge the real compiled binding separately from the Wubl callbacks.
use super::allocations::measure;
use flow_guest::{Description, Error, Guest, Value, decode, encode, map};
use std::hint::black_box;
use wubl_flow_device::{Audio, Module};

fn configured<D: Module>() -> Guest<Audio<D>> {
    let role = if D::EFFECT { "effect" } else { "instrument" };
    let id = Description::new("wubl.audio/1", "fixture", role, 65536);
    let mut guest = Guest::new(id);
    let mut reply = [0; 65536];
    let offer = map! {
        "profile" => "wubl.audio/1", "minor" => 0, "rate" => 48000,
        "maxBytes" => 65536, "capacity" => 256,
    };
    guest.call(1, &encode(&offer).unwrap(), &mut reply).unwrap();
    let bytes = encode(&super::configuration(48000)).unwrap();
    let mut signal = (bytes.len() as u32).to_le_bytes().to_vec();
    signal.extend(bytes);
    signal.resize(signal.len().next_multiple_of(8), 0);
    guest.call(5, &signal, &mut reply).unwrap();
    guest
}

fn request(meta: &[u8], frames: u32, input: &[u8]) -> Vec<u8> {
    let mut packet = vec![0; 8];
    for field in [frames, meta.len() as u32, input.len() as u32, frames * 8] {
        packet.extend(field.to_le_bytes());
    }
    packet.extend(meta);
    packet.resize(packet.len().next_multiple_of(8), 0);
    packet.extend(input);
    packet
}

pub fn check<D: Module>(events: Vec<Value>, map_limit: usize) {
    let mut guest = configured::<D>();
    let mut metadata = map! { "bpm" => 120, "playing" => true, "events" => events };
    if D::EFFECT
        && let Value::Map(fields) = &mut metadata
    {
        fields.push(("hasInput".into(), true.into()));
    }
    check_packet(&mut guest, metadata, &[128, 512, 8192], map_limit);
    for bpm in [Value::Integer(120), Value::Float(121.5)] {
        check_packet(&mut guest, bpm, &[512], 0);
    }
    let missing = request(&[], 512, &[]);
    assert_eq!(guest.call(3, &missing, &mut [0; 4096]), Err(Error::Invalid));
    // Keep the output inside the SDK ceiling while violating the profile.
    for frames in [512, 8193] {
        let mut short = request(&encode(&120.into()).unwrap(), frames, &[]);
        short[20..24].copy_from_slice(&8u32.to_le_bytes());
        assert_eq!(
            configured::<D>().call(3, &short, &mut [0; 8]),
            Err(Error::Invalid)
        );
    }
}

fn check_packet<D: Module>(
    guest: &mut Guest<Audio<D>>,
    metadata: Value,
    counts: &[u32],
    limit: usize,
) {
    let bytes = encode(&metadata).unwrap();
    let (decoded, codec_allocations) = measure(|| decode(black_box(&bytes)));
    assert!(decoded.is_ok());
    assert!(
        codec_allocations <= limit,
        "metadata allocations {codec_allocations} exceed {limit}"
    );
    // Existing bounded CBOR metadata is decoded once per call. PCM must
    // neither allocate a staging area nor change that count with its size.
    for &frames in counts {
        let size = frames as usize * 8;
        let mut output = vec![0xff; size + 8];
        let input = if D::EFFECT { vec![0; size] } else { vec![] };
        let packet = request(&bytes, frames, &input);
        let before = packet.clone();
        let (written, total) = measure(|| guest.call(3, &packet, &mut output));
        assert_eq!(written, Ok(size));
        eprintln!(
            "MAILBOX effect={} frames={frames} events={:?} tempo={:?} codec={codec_allocations} total={total}",
            D::EFFECT,
            metadata
                .get("events")
                .and_then(Value::as_array)
                .map(|a| a.len()),
            metadata.as_f64()
        );
        assert_eq!(
            total, codec_allocations,
            "staging allocation at {frames} frames"
        );
        assert_eq!(packet, before);
        assert!(
            output[..size]
                .as_chunks::<4>()
                .0
                .iter()
                .all(|sample| { f32::from_le_bytes(*sample).is_finite() })
        );
        assert_eq!(&output[size..], &[0xff; 8]);
    }
}
