// Run the same f32 and f64 assertions in the native and WebAssembly test runners.
#[cfg(target_arch = "wasm32")]
use wasm_bindgen_test::wasm_bindgen_test as test;
use wubl_mixer::{
    BLOCK, CLICK_FRAMES, MASTER_RING, QUANTUM, RATE, RING_TRACKS, RINGS, click_frames,
    click_sample, mix_direct, mix_into, mix_native, mix_ramp, native_clicks, output_native,
    output_web, peak_of,
};

#[test]
fn product_rounding_matches_each_live_backend() {
    // One ULP apart when the product is rounded before the addition.
    let src = [[0.3, -0.3], [0.6, -0.7]];
    let mut web = [[0.1, -0.1]; 2];
    let mut desktop = web;
    let gains = [0.1f32; 2];
    let web_gain = gains.map(f64::from);
    let native_peak = mix_native(&mut desktop, &src, gains, true, 0.0);
    let web_peak = mix_into(&mut web, &src, web_gain);
    assert_eq!(native_peak, 0.7f32 * gains[1]);
    assert_eq!(web_peak, f64::from(0.7f32) * web_gain[1]);
    assert_eq!(peak_of(&src, web_gain), web_peak);
    assert_eq!(desktop[0], [0.13, -0.13]);
    assert_eq!(web[0], [0.13f32.next_up(), -0.13f32.next_up()]);
}

#[test]
fn bus_meters_do_not_sum_twice_and_preserve_earlier_peaks() {
    let mut out = [[0.25, 1.0]; 3];
    let before = out;
    let pcm = [[0.75, -0.5], [-0.5, 0.0]];
    let peak = mix_native(&mut out, &pcm, [1.0, 2.0], false, 1.5);
    assert_eq!(peak, 1.5);
    assert_eq!(out, before);
    assert_eq!(peak_of(&pcm, [1.0, 2.0]), 1.0);
    assert_eq!(peak_of(&[], [1.0; 2]), 0.0);
}

#[test]
fn ramps_begin_at_the_first_frame_and_reach_the_endpoint_next_block() {
    let src = [[1.0, -0.5]; 4];
    let mut out = [[0.25; 2]; 4];
    let peak = mix_ramp(&mut out, &src, [0.0, 2.0], [1.0, 0.0]);
    assert_eq!(peak, 1.0);
    assert_eq!(out, [[0.25, -0.75], [0.5, -0.5], [0.75, -0.25], [1.0, 0.0]]);
    let mut flat = out;
    let gain = [0.15, 0.2];
    assert_eq!(
        mix_ramp(&mut out, &src, gain, gain),
        mix_into(&mut flat, &src, gain)
    );
    assert_eq!(out, flat);
    assert_eq!(mix_ramp(&mut out, &[], gain, [1.0; 2]), 0.0);
}

#[test]
fn ordered_mix_sums_direct_tracks_returns_and_the_master() {
    assert_eq!((RING_TRACKS, MASTER_RING, RINGS), (64, 72, 73));
    assert_eq!((RATE, BLOCK, QUANTUM), (48000, 512, 128));
    let pcm = [[0.5, 0.25]; 2];
    let mut out = [[0.0; 2]; 2];
    let mut direct = [1; RINGS];
    direct[1] = 0;
    let mut gains = [1.0; RINGS * 2];
    gains[0] = 0.5;
    let inputs = [0, 1, RING_TRACKS, MASTER_RING, RINGS].map(|i| (i, &pcm[..]));
    mix_direct(&mut out, inputs, &direct, &gains);
    assert_eq!(out, [[1.25, 0.75]; 2]);
    mix_direct(&mut out, inputs, &[1, 0], &[]);
    assert_eq!(out, [[1.25, 0.75]; 2]);
}

#[test]
fn master_meters_before_clip_and_clicks_bypass_gain() {
    let mut native = 0.0;
    let mut web = 0.0;
    assert_eq!(output_native(1.0, 0.0, 0.5, &mut native), 0.5);
    assert_eq!(output_web(-1.0, 2.0, 0.5, &mut web), -1.0);
    assert_eq!(output_native(1.25, 1.0, 0.25, &mut native), 1.0);
    assert_eq!((native, web), (1.5, 1.5));
}

#[test]
fn clicks_match_each_evaluation_order_and_duration() {
    assert_eq!(click_frames(44100.0), 1103);
    assert_eq!(click_frames(RATE as f64), CLICK_FRAMES);
    assert_eq!(click_sample(-1.0, false, 48000.0), 0.0);
    assert_eq!(click_sample(1200.0, true, 48000.0), 0.0);
    let waves = native_clicks();
    for (accent, hz, gain) in [(false, 1320.0, 0.32), (true, 1760.0, 0.5)] {
        for (i, &wave) in waves[usize::from(accent)].iter().enumerate() {
            let frame = i as f64;
            let angular = 2.0 * std::f64::consts::PI * hz;
            let env = (-frame / (48000.0 * 0.0035)).exp();
            let reference = (angular * frame / 48000.0).sin() * env * gain;
            assert_eq!(click_sample(frame, accent, 48000.0), reference);
            let seconds = frame / 48000.0;
            let exact = (angular * seconds).sin() * (-seconds / 0.0035).exp() * gain;
            assert_eq!(wave, exact as f32);
        }
    }
}
