#[path = "../../tests/processor.rs"]
mod processor;

use flow_guest::{Error, Value, map};
use processor::{Fixture, bits};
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
    assert_eq!(guest.block(vec![on], &[]).unwrap(), vec![0; 4096]);
    assert_eq!(guest.surface(map! { "type" => "frame" }), None);
    assert_eq!(
        guest.signal(map! { "type" => "capture", "id" => "1" }),
        Ok(None)
    );
    let mut input = impulse();
    input[4088..4092].copy_from_slice(&f32::NAN.to_le_bytes());
    assert_eq!(guest.block(vec![], &input), Err(Error::Invalid));
    assert_eq!(guest.block(vec![], &input[1..]), Err(Error::Invalid));
    assert_eq!(guest.block(vec![], &[]).unwrap(), vec![0; 4096]);
}
