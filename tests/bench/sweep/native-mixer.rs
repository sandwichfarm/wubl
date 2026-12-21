// Included in a disposable copy of each revision's mixer test module. The
// caller supplies all audio. No CPAL stream, device selection or MIDI input.
#[test]
fn paired_mixer_fixture() {
    for rate in [44_100, RATE, 96_000] {
        for tracks in [0, 8, 32, 64, RINGS] {
            benchmark_mix(rate, tracks);
        }
    }
}

fn benchmark_mix(rate: u64, tracks: usize) {
    use std::hint::black_box;
    let mut m = setup();
    m.master = 0.7;
    for t in 0..tracks {
        m.direct[t] = u8::from(t % 9 != 1);
        m.gains[t * 2] = 0.76 - t as f32 * 0.007;
        m.gains[t * 2 + 1] = 0.1 + t as f32 * 0.009;
    }
    let mut out = [0f32; 2 * B];
    let mut times = Vec::new();
    let mut callback = 0;
    let mut next = 0;
    let mut samples = 0;
    let mut digest = 0xcbf29ce484222325_u64;
    let mut signal = 0.0_f32;
    while m.report.frame < 512 * 384 {
        while next < m.report.frame + 3 * B as u64 {
            for t in 0..tracks {
                let mut packet = block(next);
                packet.track = t;
                for (i, sample) in packet.samples.iter_mut().enumerate() {
                    let k = next as usize + 11 * t + 3 * i;
                    *sample = ((k % 97) as f32 - 48.0) / 256.0;
                }
                m.accept(packet);
            }
            next += B as u64;
        }
        let frames = if rate == RATE {
            128
        } else {
            [128, 31, 256, 511, 79, 512, 97][callback % 7]
        };
        let dst = &mut out[..2 * frames];
        let start = std::time::Instant::now();
        m.render(black_box(&mut *dst), 2, rate, 0);
        let elapsed = start.elapsed().as_nanos() as u64;
        for v in black_box(dst) {
            digest = (digest ^ u64::from(v.to_bits())).wrapping_mul(0x100000001b3);
            signal = signal.max(v.abs());
        }
        times.push(elapsed);
        samples += frames;
        callback += 1;
    }
    assert_eq!(signal > 0., tracks > 0);
    assert_eq!(m.report.starved, [0; RINGS]);
    assert_eq!(m.report.late, 0);
    times.sort_unstable();
    println!(
        "MIXFIXTURE {rate} {tracks} {digest:016x} {samples} {callback} {} {} {}",
        times.iter().sum::<u64>(),
        times[times.len() / 2],
        times[times.len() * 99 / 100]
    );
}
