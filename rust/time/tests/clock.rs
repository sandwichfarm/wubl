use wubl_time::{
    PPQ, TICKS_PER_BAR, TICKS_PER_STEP, TempoSegment, first_tick_at_or_after, format_position,
    frame_at, frames_per_tick, js_round, quantize_up, swing_tick, tick_at,
};

#[test]
fn anchors_match_the_previous_engine_in_both_directions() {
    // Captured at 7023da4. These positions exceed the range of 32-bit sample counters.
    let anchor = TempoSegment {
        tick0: 2_222_222.0,
        frame0: 90_123_456_789.0,
        bpm: 123.456,
    };
    for (tick, frame) in [
        (-1.0, 90_073_843_954.0),
        (0.0, 90_073_843_976.0),
        (2_222_221.0, 90_123_456_766.0),
        (2_222_222.0, anchor.frame0),
        (2_222_223.0, 90_123_456_811.0),
        (8_735_139_922.0, 285_092_550_317.0),
    ] {
        assert_eq!(frame_at(anchor, tick, 44_100.0), frame);
        assert_eq!(first_tick_at_or_after(anchor, frame, 44_100.0), tick);
        assert_eq!(tick_at(anchor, frame, 44_100.0), tick);
    }
    assert_eq!(frames_per_tick(120.0, 48_000.0), 25.0);
}

#[test]
fn inverse_corrects_both_kinds_of_rounding_error() {
    let seg = TempoSegment {
        tick0: -4_192_949.0,
        frame0: 234_940_599_800.0,
        bpm: 38.45,
    };
    assert_eq!(
        first_tick_at_or_after(seg, 235_290_147_425.0, 44_100.0),
        683_280.0
    );
    let at_zero = TempoSegment {
        tick0: 0.0,
        frame0: 0.0,
        bpm: 121.0,
    };
    assert_eq!(first_tick_at_or_after(at_zero, 24.5, 48_000.0), 2.0);
    assert_eq!(first_tick_at_or_after(at_zero, 1.0, 0.0), f64::INFINITY);
    assert!(first_tick_at_or_after(at_zero, f64::NAN, 1_000.0).is_nan());
    let huge = TempoSegment {
        tick0: 2_f64.powi(54),
        frame0: 0.0,
        bpm: 120.0,
    };
    assert_eq!(first_tick_at_or_after(huge, 25.0, 48_000.0), huge.tick0);
    assert_eq!(first_tick_at_or_after(huge, 0.0, 48_000.0), huge.tick0);
    let stopped = TempoSegment { bpm: 0.0, ..huge };
    assert_eq!(
        first_tick_at_or_after(stopped, 25.0, 48_000.0),
        stopped.tick0
    );
}

#[test]
fn random_windows_partition_every_frame_even_when_ticks_share_a_frame() {
    let mut seed = 0x291e0fc_u32;
    let mut random = |bound: u32| {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        f64::from(seed % bound)
    };
    for rate in [1_000.0, 44_100.0, 48_000.0, 88_200.0, 96_000.0, 192_000.0] {
        for _ in 0..2048 {
            let seg = TempoSegment {
                tick0: random(20_000_000) - 10_000_000.0,
                frame0: random(4_000_000_000) * 100.0,
                bpm: 20.0 + random(28_000) / 100.0,
            };
            let frame = seg.frame0 + random(200_001) - 100_000.0;
            let tick = first_tick_at_or_after(seg, frame, rate);
            assert!(frame_at(seg, tick - 1.0, rate) < frame);
            assert!(frame_at(seg, tick, rate) >= frame);
            assert_eq!(tick_at(seg, frame - 1.0, rate), tick - 1.0);
        }
    }
}

#[test]
fn grid_quantization_and_swing_keep_off_grid_notes() {
    assert_eq!((PPQ, TICKS_PER_BAR, TICKS_PER_STEP), (960.0, 3840.0, 240.0));
    assert_eq!(quantize_up(42.0, 0.0), 42.0);
    assert_eq!(quantize_up(-241.0, 240.0), -240.0);
    assert!(quantize_up(-1.0, 240.0).is_sign_negative());
    assert_eq!(quantize_up(240.0, 240.0), 240.0);
    assert_eq!(swing_tick(240.0, 0.0), 240.0);
    assert_eq!(swing_tick(240.0, 0.0125), 242.0);
    assert_eq!(swing_tick(720.0, 1.0), 840.0);
    for tick in [-240.0, 0.0, 239.0, 480.0, 720.5] {
        assert_eq!(swing_tick(tick, 1.0), tick);
    }
}

#[test]
fn rounding_and_display_follow_js() {
    assert_eq!(js_round(-1.5), -1.0);
    assert!(js_round(-0.5).is_sign_negative());
    assert_eq!(js_round(-0.5_f64 - f64::EPSILON), -1.0);
    assert_eq!(js_round(0.5_f64.next_down()), 0.0);
    assert_eq!(js_round(0.5), 1.0);
    assert_eq!(format_position(-1.0), "001.1.1");
    assert_eq!(format_position(3839.0), "001.4.4");
    assert_eq!(format_position(3840.0), "002.1.1");
    assert_eq!(format_position(3_840_000.0), "1001.1.1");
    assert_eq!(format_position(3.84e19), "10000000000000000.1.1");
    assert_eq!(format_position(3.84e24), "1e+21.1.1");
    assert_eq!(format_position(f64::INFINITY), "Infinity.NaN.NaN");
    assert_eq!(format_position(f64::NAN), "NaN.NaN.NaN");
}
