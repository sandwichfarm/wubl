mod processor;

use flow_guest::{Error, Value, map};
use processor::{Fixture, bits};
use wubl_flow_acid::Acid;

fn on(t: i32, note: i32) -> Value {
    map! { "kind" => "on", "t" => t, "note" => note, "vel" => 0.75 }
}

fn off(t: i32, note: i32) -> Value {
    map! { "kind" => "off", "t" => t, "note" => note }
}

fn effect(note: i32, id: &str) -> Value {
    map! { "kind" => "fx", "t" => 0, "note" => note, "id" => id, "value" => 1 }
}

fn param(id: &str, value: f64) -> Value {
    map! { "kind" => "param", "t" => 0, "id" => id, "value" => value }
}

#[test]
fn first_note_matches_the_reference_float32_bits_after_exactly_64_silent_frames() {
    let mut guest = Fixture::<Acid>::new();
    assert_eq!(guest.block(vec![on(0, 48)], &[]), Err(Error::Invalid));
    guest.configure();
    let pcm = guest.block(vec![on(64, 48)], &[]).unwrap();
    assert!(pcm[..64 * 8].iter().all(|b| *b == 0));
    // Interleaved stereo from the TypeScript Acid with its default patch.
    for (frame, sample) in [
        (64, 0xb7b1a222),
        (79, 0xbcaf1ec7),
        (159, 0x3bc6365b),
        (212, 0x3e1f00d3),
        (511, 0xbd32ac7c),
    ] {
        assert_eq!(bits(&pcm, frame), [sample; 2]);
    }
}

#[test]
fn stack_overflow_retrigger_release_and_both_poles_remain_bounded() {
    let mut guest = Fixture::<Acid>::new();
    guest.configure();
    let mut held = vec![
        param("resonance", 1.0),
        param("drive", 1.0),
        param("reso", 1.0),
    ];
    held.extend((30..48).map(|note| on(note, note)));
    held.extend([off(62, 47), off(80, 31)]);
    guest.block(held, &[]).unwrap();
    let release = (30..47).rev().map(|note| off(47 - note, note)).collect();
    guest.block(release, &[]).unwrap();
    let tied = vec![
        effect(41, "accent"),
        on(0, 41),
        off(0, 41),
        effect(55, "slide"),
        effect(55, "accent"),
        effect(47, "unknown"),
        on(0, 55),
        off(412, 55),
    ];
    guest.block(tied, &[]).unwrap();
    for _ in 0..3 {
        guest.block(vec![], &[]).unwrap();
    }
    assert_eq!(guest.block(vec![], &[]).unwrap(), vec![0; 4096]);
    let change = vec![
        param("wave", 1.0),
        param("poles", 1.0),
        param("cutoff", 8000.0),
        effect(39, "slide"),
        on(0, 39),
    ];
    assert_ne!(guest.block(change, &[]).unwrap(), vec![0; 4096]);
    let panic = map! { "kind" => "panic", "t" => 91 };
    let pcm = guest.block(vec![panic], &[]).unwrap();
    assert!(pcm[91 * 8..].iter().all(|b| *b == 0));
}

#[test]
fn patch_update_is_atomic_and_held_across_configure() {
    let mut guest = Fixture::<Acid>::new();
    guest
        .patch(map! { "cutoff" => 3000, "unknown" => 42 })
        .unwrap();
    guest.configure();
    let get = map! { "type" => "state.get", "id" => "save" };
    let before = guest.signal(get.clone()).unwrap().unwrap();
    let params = before.get("state").unwrap().get("params").unwrap();
    assert_eq!(params.get("cutoff").unwrap().as_f64(), Some(3000.0));
    assert!(params.get("unknown").is_none());
    assert_eq!(
        guest.patch(map! { "cutoff" => 500, "level" => "bad" }),
        Err(Error::Invalid)
    );
    guest
        .signal(map! { "type" => "state.set", "state" => Value::Null })
        .unwrap();
    assert_eq!(guest.signal(get), Ok(Some(before)));
}

#[test]
fn drawing_during_a_drag_can_only_request_scheduled_changes() {
    let mut guest = Fixture::<Acid>::new();
    guest.configure();
    let frame = map! { "type" => "frame", "time" => 10 };
    let first = guest.surface(frame.clone()).unwrap();
    assert_eq!(first.get("draw").unwrap().as_array().unwrap().len(), 10);
    guest.block(vec![on(0, 48)], &[]).unwrap();
    let point = |kind: &str, id, x| map! { "type" => kind, "pointerId" => id, "x" => x, "y" => 50 };
    guest.surface(point("pointerdown", 7, 100));
    assert_eq!(guest.surface(point("pointermove", 8, 200)), None);
    let response = guest.surface(point("pointermove", 7, 200)).unwrap();
    assert_eq!(response.get("params").unwrap().as_array().unwrap().len(), 2);
    let dragging = guest.surface(frame.clone()).unwrap();
    assert_eq!(dragging.get("draw").unwrap().as_array().unwrap().len(), 11);
    guest.surface(point("pointercancel", 8, 0));
    guest.surface(point("pointerup", 7, 0));
    guest.patch(map! { "poles" => 1 }).unwrap();
    assert_ne!(first, guest.surface(frame).unwrap());
    for key in ["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Enter"] {
        let edits = guest
            .surface(map! { "type" => "keydown", "key" => key, "shift" => key == "ArrowLeft" });
        assert_eq!(edits.is_some(), key != "Enter");
    }
    assert_eq!(guest.surface(map! { "type" => "other" }), None);
}

#[test]
fn events_require_integer_times_within_the_half_open_interval() {
    let mut guest = Fixture::<Acid>::new();
    guest.configure();
    for events in [
        vec![on(512, 46)],
        vec![on(50, 46), off(40, 46)],
        vec![map! { "t" => 1 }],
    ] {
        assert_eq!(guest.block(events, &[]), Err(Error::Invalid));
    }
}

#[test]
fn an_attack_during_release_retriggers_without_a_gap() {
    let mut guest = Fixture::<Acid>::new();
    guest.configure();
    let pcm = guest
        .block(vec![on(0, 40), off(101, 40), on(109, 47)], &[])
        .unwrap();
    // A non-slide retrigger during release keeps the VCA and oscillator alive.
    assert_ne!(bits(&pcm, 108), [0; 2]);
    assert_ne!(bits(&pcm, 109), [0; 2]);
    assert_ne!(bits(&pcm, 108), bits(&pcm, 109));
}

#[test]
fn bad_clocks_and_unsolicited_binary_signals_fail_without_affecting_the_next_block() {
    let mut guest = Fixture::<Acid>::new();
    guest.configure();
    let invalid = [
        map! { "bpm" => 0, "playing" => true },
        map! { "bpm" => 120, "playing" => true, "offline" => false },
    ];
    for clock in invalid {
        assert_eq!(guest.work(clock, &[], 512), Err(Error::Invalid));
    }
    assert_eq!(guest.work(Value::Null, &[], 8193), Err(Error::Invalid));
    assert_eq!(
        guest.signal(map! { "type" => "capture", "id" => "frame" }),
        Ok(None)
    );
    let state = map! { "type" => "state.get", "id" => "request" };
    assert_eq!(
        guest.signal_data(state, b"unexpected"),
        Err(Error::Unsupported)
    );
    let meta = map! {
        "bpm" => 120, "playing" => true, "hasSidechain" => true,
        "events" => vec![map! { "t" => 0, "kind" => "data", "data" => "ignored" }],
    };
    let sidechain = f32::NAN.to_le_bytes().repeat(1024);
    assert_eq!(guest.work(meta, &sidechain, 512).unwrap(), vec![0; 4096]);
}

#[test]
fn the_session_clock_cannot_change_during_configuration() {
    for rate in [7999, 768001] {
        assert!(matches!(
            Fixture::<Acid>::at_rate(rate),
            Err(Error::Invalid)
        ));
    }
    let mut guest = Fixture::<Acid>::at_rate(44100).unwrap();
    assert_eq!(
        guest.signal(map! { "type" => "configure" }),
        Err(Error::Unsupported)
    );
    assert_eq!(
        guest.signal(processor::configuration(44100)),
        Ok(Some(map! { "type" => "ready" }))
    );
    let mut reference = Fixture::<Acid>::at_rate(44100).unwrap();
    reference.signal(processor::configuration(44100)).unwrap();
    for player in [&mut guest, &mut reference] {
        player.block(vec![on(17, 47)], &[]).unwrap();
    }
    assert_eq!(
        guest.signal(processor::configuration(48000)),
        Err(Error::Invalid)
    );
    // Direct native callbacks retain state on rejection. The outer Wasm
    // session treats the same error as fatal and can no longer be used.
    assert_eq!(guest.block(vec![], &[]), reference.block(vec![], &[]));
}

#[test]
fn the_source_mailbox_allocates_only_for_metadata() {
    processor::mailbox::check::<Acid>(vec![], 4);
    processor::mailbox::check::<Acid>(vec![on(17, 47), off(96, 47)], 16);
}

#[test]
fn scalar_tempo_never_makes_an_instrument_an_effect() {
    let mut guest = Fixture::<Acid>::new();
    guest.configure();
    assert_eq!(guest.work(120.into(), &[0; 4096], 512), Err(Error::Invalid));
    assert_eq!(guest.block(vec![], &[0; 4096]), Err(Error::Invalid));
    assert_eq!(guest.work(120.into(), &[], 512).unwrap(), vec![0; 4096]);
}

#[test]
fn malformed_gestures_are_ignored_and_wrong_fields_fail_before_dispatch() {
    let mut guest = Fixture::<Acid>::new();
    assert_eq!(guest.surface(map! { "type" => "frame", "time" => 1 }), None);
    guest.configure();
    for message in [
        map! { "type" => "state.get" },
        map! { "type" => "state.get", "id" => "" },
        map! { "type" => "state.set" },
        map! { "type" => "surface" },
    ] {
        assert_eq!(guest.signal(message), Err(Error::Invalid));
    }
    assert_eq!(guest.patch(Value::Null), Err(Error::Invalid));
    let frame = map! { "type" => "frame", "time" => 7 };
    let before = guest.surface(frame.clone());
    for event in [
        Value::Null,
        map! { "type" => false },
        map! { "type" => "frame" },
        map! { "type" => "pointerup" },
        map! { "type" => "keydown" },
        map! { "type" => "keydown", "key" => 1 },
    ] {
        assert_eq!(guest.surface(event), None);
    }
    for kind in ["pointerdown", "pointermove"] {
        for event in [
            map! { "type" => kind },
            map! { "type" => kind, "pointerId" => 1 },
            map! { "type" => kind, "pointerId" => 1, "x" => 0 },
        ] {
            assert_eq!(guest.surface(event), None);
        }
    }
    assert_eq!(guest.surface(frame), before);
}

#[test]
fn clock_and_scheduled_changes_require_every_declared_field() {
    let mut guest = Fixture::<Acid>::new();
    guest.configure();
    for metadata in [
        map! { "bpm" => 120, "playing" => true },
        map! { "bpm" => 120 },
        map! { "playing" => true },
    ] {
        assert_eq!(guest.work(metadata, &[], 512), Err(Error::Invalid));
    }
    for event in [
        map! { "kind" => "panic" },
        map! { "t" => 0, "kind" => "param" },
        map! { "t" => 0, "kind" => "param", "id" => "level" },
        map! { "t" => 0, "kind" => "on", "note" => 45 },
        map! { "t" => 0, "kind" => "on", "note" => 128, "vel" => 1 },
        map! { "t" => 0, "kind" => "off" },
        map! { "t" => 0, "kind" => "fx" },
        map! { "t" => 0, "kind" => "fx", "note" => 45 },
        map! { "t" => 0, "kind" => "fx", "note" => 45, "id" => "slide" },
    ] {
        assert_eq!(guest.block(vec![event], &[]), Err(Error::Invalid));
    }
}
