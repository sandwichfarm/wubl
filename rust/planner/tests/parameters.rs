//! The Rust caller supplies a parameter lookup at each block and at stop.
//! Run these same public calls on both targets, independent of the JS resolver.
#[cfg(target_arch = "wasm32")]
use wasm_bindgen_test::wasm_bindgen_test as test;
use wubl_planner::{ClipInfo, Event, Payload, Planner, Revision, Take, TrackPatch};

fn recording() -> Planner {
    // At 120 BPM and 1920 Hz, each transport tick lasts exactly one frame.
    let mut planner = Planner::new(1920., 4.);
    planner.revise(Revision {
        bpm: 120.,
        count: 1,
        tracks: vec![TrackPatch {
            instrument: Some(3),
            slots: 1,
            ..TrackPatch::default()
        }],
        ..Revision::default()
    });
    let clip = ClipInfo {
        length: 16.,
        ..ClipInfo::default()
    };
    planner.set_clip(0, 0, Some(clip), &[0., 8., 60., 1., 1., -50., 0.75]);
    planner.set_recording(true);
    assert!(planner.launch(0, Some(0)));
    planner
}

#[test]
fn stop_restores_the_latest_parameter_value_and_closes_the_recorded_take() {
    let mut planner = recording();
    let first = planner.plan(false, false, &|device, param| {
        assert_eq!((device, param), (3, 50));
        Some(0.25)
    });
    assert_eq!(
        first.notes[0],
        [
            Event::new(0., Payload::Param(50, 0.75)),
            Event::new(0., Payload::On(60., 1.)),
        ]
    );
    planner.stop(&|device, param| ((device, param) == (3, 50)).then_some(0.5));
    assert_eq!(
        planner.drain_takes().0,
        [Take {
            track: 0,
            slot: 0,
            start: 0.,
            length: 4.,
            offset: 0.,
        }]
    );
    let release = planner.plan(false, false, &|_, _| None);
    assert!(!release.playing);
    assert_eq!(
        release.notes[0],
        [
            Event::new(4., Payload::Off(60.)),
            Event::new(4., Payload::Param(50, 0.5)),
        ]
    );
}

#[test]
fn losing_a_parameter_before_stop_releases_the_note_without_a_stale_restore() {
    let mut planner = recording();
    let value = std::cell::Cell::new(Some(0.25));
    let lookup = |_, _| value.get();
    planner.plan(false, false, &lookup);
    value.set(None);
    planner.stop(&lookup);
    value.set(Some(0.5));
    let release = planner.plan(false, false, &lookup);
    assert_eq!(release.notes[0], [Event::new(4., Payload::Off(60.))]);
}
