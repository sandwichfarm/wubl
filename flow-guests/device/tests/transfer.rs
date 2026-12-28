mod processor;

use flow_guest::{Error, Value, map};
use processor::{Fixture, bits};
use wubl_flow_device::Module;
use wubl_flow_saturate::Saturate;

fn impulse() -> Vec<u8> {
    let mut input = vec![0; 4096];
    input[..4].copy_from_slice(&1.0_f32.to_le_bytes());
    input[4..8].copy_from_slice(&(-0.5_f32).to_le_bytes());
    input
}

#[test]
fn independent_channels_match_the_reference_stereo_impulse() {
    let mut guest = Fixture::<Saturate>::new();
    guest.configure();
    let input = impulse();
    let pcm = guest.block(vec![], &input).unwrap();
    // Raw reference bits from the TypeScript effect at 48 kHz.
    for (frame, pair) in [
        (18, [0x3d5eb060, 0xbcf7dec7]),
        (21, [0x3f25ccdf, 0xbedf5261]),
        (24, [0x3da6ff90, 0xbd489b05]),
        (39, [0xba53715a, 0x3a13a5ca]),
        (511, [0xba0090df, 0x39b3b785]),
    ] {
        assert_eq!(bits(&pcm, frame), pair);
    }
    let panic = map! { "kind" => "panic", "t" => 0 };
    assert_eq!(guest.block(vec![panic], &[]).unwrap(), vec![0; 4096]);
}

#[test]
fn finite_bus_headroom_reaches_saturate_unchanged() {
    let mut guest = Fixture::<Saturate>::new();
    guest.configure();
    // Feed the same bus directly into the DSP, bypassing Work validation.
    let mut direct = Saturate::new(48000.0);
    for (key, param) in Saturate::params() {
        direct.param(key, param.value());
    }
    let mut bus = [[0.0_f32; 2]; 512];
    bus[0] = [4.25, -6.5];
    bus[127] = [-4.25, 8.0];
    let input: Vec<_> = bus.iter().flatten().flat_map(|x| x.to_le_bytes()).collect();
    let actual = guest.block(vec![], &input).unwrap();
    for (frame, sample) in bus.into_iter().enumerate() {
        let wet = direct.sample(sample.map(f64::from));
        assert_eq!(bits(&actual, frame), wet.map(|x| (x as f32).to_bits()));
    }
}

#[test]
fn dry_mix_is_exact_during_oversampling_and_curve_switches_keep_both_channels_bounded() {
    let mut guest = Fixture::<Saturate>::new();
    guest.configure();
    guest
        .patch(map! { "mix" => 0, "drive" => 12, "tone" => 100, "out" => 12 })
        .unwrap();
    let input = impulse();
    let dry = guest.block(vec![], &input).unwrap();
    assert_eq!(bits(&dry, 21), bits(&input, 0));
    assert_eq!(dry[..21 * 8], [0; 21 * 8]);
    guest
        .patch(map! { "mix" => 100, "type" => 1, "tone" => -100 })
        .unwrap();
    let input = 3.99_f32.to_le_bytes().repeat(1024);
    for mode in [1, 2] {
        guest.patch(map! { "type" => mode }).unwrap();
        for _ in 0..3 {
            let wet = guest.block(vec![], &input).unwrap();
            assert_ne!(wet, dry);
        }
    }
}

#[test]
fn grouped_input_preserves_original_block_order() {
    let mut grouped = Fixture::<Saturate>::new();
    let mut separate = Fixture::<Saturate>::new();
    grouped.configure();
    separate.configure();
    let input = impulse();
    let span = map! {
        "events" => Value::Array(vec![]), "playing" => true, "bpm" => 120, "hasInput" => true,
        "offline" => true, "offlineBlockFrames" => 512,
    };
    let pcm = grouped.work(span.clone(), &input.repeat(2), 1024).unwrap();
    let first = separate.block(vec![], &input).unwrap();
    let second = separate.block(vec![], &input).unwrap();
    assert_eq!(pcm, [first, second].concat());
    assert_eq!(grouped.work(span, &input, 512), Err(Error::Invalid));
}

#[test]
fn malformed_samples_and_configs_fail_before_a_channel_advances() {
    let mut guest = Fixture::<Saturate>::new();
    let configure = map! { "type" => "configure", "channels" => 1 };
    assert_eq!(guest.signal(configure), Err(Error::Unsupported));
    guest.configure();
    let on = map! { "t" => 0, "kind" => "on", "note" => 44, "vel" => 1.0 };
    let off = map! { "t" => 1, "kind" => "off", "note" => 44 };
    let fx = map! { "t" => 1, "kind" => "fx", "note" => 44, "id" => "slide", "value" => 1 };
    let data = map! { "t" => 2, "kind" => "data" };
    assert_eq!(
        guest.block(vec![on, off, fx, data], &[]).unwrap(),
        vec![0; 4096]
    );
    assert_eq!(guest.surface(map! { "type" => "frame" }), None);
    assert_eq!(guest.surface(map! { "type" => "frame", "time" => 0 }), None);
    assert_eq!(
        guest.signal(map! { "type" => "capture", "id" => "1" }),
        Ok(None)
    );
    let mut input = impulse();
    assert_eq!(guest.block(vec![], &input[1..]), Err(Error::Invalid));
    for bad in [f32::NAN, f32::INFINITY, f32::NEG_INFINITY] {
        input[4092..].copy_from_slice(&bad.to_le_bytes());
        assert_eq!(guest.block(vec![], &input), Err(Error::Invalid));
    }
    assert_eq!(guest.block(vec![], &[]).unwrap(), vec![0; 4096]);
}

#[test]
fn the_effect_mailbox_allocates_only_for_metadata() {
    processor::mailbox::check::<Saturate>(vec![], 5);
    let gain = map! { "kind" => "param", "t" => 9, "id" => "drive", "value" => 7 };
    processor::mailbox::check::<Saturate>(vec![gain], 13);
}

#[test]
fn scalar_tempo_cannot_authorize_an_invalid_main_plane_or_clock() {
    let mut guest = Fixture::<Saturate>::new();
    guest.configure();
    let mut input = impulse();
    for tempo in [
        Value::Integer(0),
        Value::Integer(-1),
        Value::Integer(1 << 53),
        Value::Float(f64::NAN),
        Value::Float(f64::INFINITY),
    ] {
        assert_eq!(guest.work(tempo, &input, 512), Err(Error::Invalid));
    }
    let bpm = Value::Float(117.5);
    for size in [128, 511, 513, 8192] {
        assert_eq!(guest.work(bpm.clone(), &[], size), Err(Error::Invalid));
    }
    for plane in [&input[4..], &input.repeat(2)] {
        assert_eq!(guest.work(bpm.clone(), plane, 512), Err(Error::Invalid));
    }
    input[4092..].copy_from_slice(&f32::INFINITY.to_le_bytes());
    assert_eq!(guest.work(bpm.clone(), &input, 512), Err(Error::Invalid));
    assert_eq!(guest.work(bpm, &[], 512).unwrap(), vec![0; 4096]);
}

#[test]
fn stereo_f32_and_a_bounded_block_size_are_mandatory() {
    let mut guest = Fixture::<Saturate>::new();
    for (field, value, error) in [
        ("sampleRate", 44100.into(), Error::Invalid),
        ("channels", 1.into(), Error::Unsupported),
        ("encoding", "i16b64".into(), Error::Unsupported),
        ("blockFrames", 0.into(), Error::Invalid),
        ("blockFrames", 8193.into(), Error::Invalid),
    ] {
        let mut message = processor::configuration(48000);
        if let Value::Map(fields) = &mut message {
            fields.iter_mut().find(|(k, _)| k == field).unwrap().1 = value;
        }
        assert_eq!(guest.signal(message), Err(error));
    }
}

#[test]
fn grouping_requires_a_complete_event_free_offline_effect_bus() {
    let mut guest = Fixture::<Saturate>::new();
    guest.configure();
    let span = map! {
        "bpm" => 120, "playing" => true, "events" => Value::Array(vec![]),
        "hasInput" => true, "offline" => true, "offlineBlockFrames" => 512,
    };
    for frames in [1023, 4608] {
        let input = vec![0; frames * 8];
        assert_eq!(
            guest.work(span.clone(), &input, frames as u32),
            Err(Error::Invalid)
        );
    }
    let input = vec![0; 8192];
    let mut acid = Fixture::<wubl_flow_acid::Acid>::new();
    acid.configure();
    for key in [
        "offline",
        "hasInput",
        "offlineBlockFrames",
        "events",
        "recording",
        "hasSidechain",
    ] {
        let mut bad = span.clone();
        let data = match key {
            "hasSidechain" => input.repeat(2),
            "hasInput" => vec![],
            _ => input.clone(),
        };
        if let Value::Map(fields) = &mut bad {
            fields.retain(|(k, _)| k != key);
            let value = match key {
                "offlineBlockFrames" => Some(128.into()),
                "events" => Some(Value::Array(vec![map! { "kind" => "panic", "t" => 0 }])),
                "recording" | "hasSidechain" => Some(true.into()),
                _ => None,
            };
            if let Some(value) = value {
                fields.push((key.into(), value));
            }
        }
        if key == "hasInput" {
            assert_eq!(acid.work(bad.clone(), &data, 1024), Err(Error::Invalid));
        }
        assert_eq!(guest.work(bad, &data, 1024), Err(Error::Invalid));
    }
    let mut small = processor::configuration(48000);
    if let Value::Map(fields) = &mut small {
        fields
            .iter_mut()
            .find(|(k, _)| k == "blockFrames")
            .unwrap()
            .1 = 128.into();
    }
    guest.signal(small).unwrap();
    assert_eq!(guest.work(span, &input, 1024), Err(Error::Invalid));
}

#[test]
fn effect_restore_and_clock_validation_precede_processing() {
    let mut guest = Fixture::<Saturate>::new();
    let get = map! { "type" => "state.get", "id" => "patch" };
    assert_eq!(
        guest.signal_data(get.clone(), &[0]),
        Err(Error::Unsupported)
    );
    guest.patch(map! { "mix" => 39 }).unwrap();
    let patch = guest.signal(get.clone()).unwrap().unwrap();
    guest.configure();
    assert_eq!(guest.signal(get), Ok(Some(patch)));
    for events in [
        vec![map! { "kind" => "unknown", "t" => 1 }],
        vec![
            map! { "kind" => "panic", "t" => 2 },
            map! { "kind" => "panic", "t" => 1 },
        ],
    ] {
        assert_eq!(guest.block(events, &impulse()), Err(Error::Invalid));
    }
}
