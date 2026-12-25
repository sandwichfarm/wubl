use super::*;

fn faders(at: u64, master: f32, preserve_routing: bool) -> Command {
    Command::Gains {
        at: Some(at),
        gains: [0.25; RINGS * 2],
        direct: [0; RINGS],
        master,
        preserve_routing,
    }
}

#[test]
fn rejects_malformed_control_messages_before_rendering() {
    for json in [
        r#"{"t":"expectTracks","mask":false}"#,
        r#"{"t":"gains","gains":[0],"master":1}"#,
        r#"{"t":"horizonBoost","ms":"50"}"#,
    ] {
        assert!(serde_json::from_str::<Command>(json).is_err());
    }
    let pipes = Pipes::new();
    pipes.command(faders(1, 0.5, false));
    pipes.command(Command::ExpectTracks {
        at: Some(1),
        mask: [1; RINGS],
    });
    assert_eq!(pipes.lost.load(Relaxed), 2);
    for (track, token, t0) in [(TRACKS, 1, None), (0, 0, None), (0, 1, Some(1))] {
        pipes.command(Command::PcmOpen { track, token, t0 });
    }
    assert_eq!(pipes.worker_routes_dirty.load(Relaxed), 0);
}

#[test]
fn stale_and_preserve_only_edits_never_rewind_the_route() {
    let mut m = setup();
    m.pipes.command(faders(1024, 0.75, true));
    m.pipes.command(Command::ExpectTracks {
        at: Some(1024),
        mask: [0; RINGS],
    });
    m.routing_at(1024);
    m.pipes.command(faders(512, 0.125, false));
    m.pipes.command(Command::ExpectTracks {
        at: Some(512),
        mask: [1; RINGS],
    });
    m.routing_at(1536);
    assert_eq!(m.master, 0.75);
    assert_eq!(m.direct, [1; RINGS]);
    assert_eq!(m.expected, [0; RINGS]);
}

#[test]
fn only_valid_aligned_worker_pcm_survives_an_interrupted_publication() {
    let mut m = setup();
    let p = m.pipes.clone();
    p.command(Command::PcmOpen {
        track: 0,
        token: 7,
        t0: Some(0),
    });
    let worker = || Block {
        worker_token: Some(7),
        ..block(0)
    };
    for data in [
        Block {
            track: RINGS,
            ..block(0)
        },
        block(1),
        block((B * SLOTS) as u64),
        Block {
            track: TRACKS,
            ..worker()
        },
        Block {
            worker_token: Some(0),
            ..worker()
        },
    ] {
        m.accept(data);
    }
    p.worker_routes[0].while_publishing(|| m.accept(worker()));
    assert_eq!(p.worker_routes_dirty.load(Relaxed), 1);
    assert!(!m.seen[0]);
    m.accept(worker());
    assert_eq!(p.worker_routes_dirty.load(Relaxed), 0);
    assert_eq!(m.next(), [0.5; 2]);
}

#[test]
fn listen_validation_and_future_boundaries_leave_earlier_audio_untouched() {
    let mut m = setup();
    let listen = |frame, blocks, tail_frames| Command::Listen {
        id: 1,
        track: None,
        frame,
        blocks,
        tail_frames,
    };
    for invalid in [
        listen(0, 0, None),
        listen(0, LISTEN_BLOCKS + 1, None),
        listen(0, 1, Some(0)),
        listen(u64::MAX, 1, None),
    ] {
        m.control(invalid);
        assert!(m.listen.is_none());
    }
    m.control(listen(1, 1, Some(1)));
    m.accept(block(0));
    m.accept(block(B as u64));
    let mut out = [0f32; B * 2];
    m.render(&mut out, 2, RATE, 0);
    assert!(m.pipes.listen.is_empty());
    assert!(out.iter().all(|&sample| sample == 0.5));
    m.render(&mut out, 2, RATE, 0);
    let captured = m.pipes.listen.pop().unwrap();
    assert_eq!(captured.frame, B as u64);
    assert_eq!(captured.samples, out);
}

#[test]
fn mono_output_reports_the_onset_after_a_long_gap_and_skips_stale_clicks() {
    let mut m = setup();
    let at = aligned(RATE * 11);
    m.report.frame = at;
    m.control(Command::Click {
        at: 0,
        accent: true,
    });
    m.control(Command::HorizonTrim { at: at + 1, ms: 30 });
    m.control(Command::HorizonBoost { ms: 20 });
    m.control(Command::Unmute);
    assert!(m.clicks.is_empty());
    m.gains[0] = 0.25;
    m.accept(block(at));
    let mut out = [0f32; 1];
    m.render(&mut out, 1, RATE, 0);
    assert_eq!(out[0], (0.125 + 0.5) * 0.5);
    assert_eq!(m.report.onset, at);
    assert_eq!(m.report.horizon, 40);
    let share = m.report.max_budget_share;
    m.report.observe_callback(Duration::ZERO, 0, RATE);
    assert_eq!(m.report.max_budget_share, share);
}

#[test]
fn overflow_of_both_timelines_is_counted_without_overwriting_earlier_edits() {
    let mut m = setup();
    for index in 0..=SLOTS {
        let at = (index * B) as u64;
        m.pipes.command(faders(at, index as f32, false));
        m.pipes.command(Command::ExpectTracks {
            at: Some(at),
            mask: [index as u8; RINGS],
        });
    }
    assert_eq!(m.pipes.lost.load(Relaxed), 2);
    m.routing_at((SLOTS * B) as u64);
    assert_eq!(m.master, (SLOTS - 1) as f32);
    assert_eq!(m.expected, [(SLOTS - 1) as u8; RINGS]);
}

#[test]
fn float_callbacks_preserve_fractional_stereo_phase_and_silence_extra_channels() {
    for rate in [44_100, 96_000] {
        let mut m = setup();
        // A continuous ramp across three source blocks has a closed-form
        // interpolated value at every device frame, including callback edges.
        for at in [0, B, 2 * B] {
            let mut input = block(at as u64);
            for (i, sample) in input.samples.as_chunks_mut::<2>().0.iter_mut().enumerate() {
                let x = (at + i + 1) as f32 / 2048.;
                *sample = [x, -x];
            }
            m.accept(input);
        }
        let mut output = vec![1f32; 1031 * 4];
        for chunk in output.chunks_mut(173 * 4) {
            m.render(chunk, 4, rate, 43);
        }
        for (i, &[left, right, third, fourth]) in output.as_chunks::<4>().0.iter().enumerate() {
            // The first hardware sample interpolates from the silent lead-in.
            let position = (i + 1) as f64 * RATE as f64 / rate as f64;
            let expected = ((position - 1.).max(0.) / 2048.) as f32;
            assert!((left - expected).abs() <= f32::EPSILON);
            assert_eq!(right, -left);
            assert_eq!([third, fourth], [0., 0.]);
        }
        assert_eq!(m.report.frame, 1031 * RATE / rate);
        assert_eq!(m.report.delay, 43);
        assert_eq!(m.phase, 1031 * RATE % rate);
    }
}
