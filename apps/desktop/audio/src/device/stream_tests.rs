use super::virtual_host::{scenario, Scenario};
use super::*;
use ::cpal::{SupportedBufferSize, SupportedStreamConfig};
use std::sync::mpsc;

fn fixture(device: Device) -> Arc<Mutex<Mixer>> {
    scenario(|s| {
        *s = Scenario {
            devices: vec![device],
            input: Some(device),
            output: Some(device),
            ..Default::default()
        }
    });
    Arc::new(Mutex::new(Mixer::new(Pipes::new())))
}

#[test]
fn enumerates_each_available_id_once_and_preserves_per_direction_defaults() {
    let interface = Device::new("studio", SampleFormat::F32);
    let mut headset = Device::new("headphones", SampleFormat::I16);
    headset.interface = InterfaceType::Bluetooth;
    headset.input = false;
    let mut mic = Device::new("mic", SampleFormat::U16);
    mic.name = None;
    mic.output = false;
    let mut unknown = mic;
    unknown.uid = None;
    scenario(|s| {
        *s = Scenario {
            devices: vec![interface, headset, mic, unknown, interface],
            output: Some(headset),
            input: Some(mic),
            ..Default::default()
        }
    });
    let devices = list(false);
    assert_eq!(devices.outputs.len(), 2);
    assert_eq!(devices.inputs.len(), 2);
    assert_eq!(devices.outputs[0].id, public_id("studio"));
    assert!(!devices.outputs[0].default);
    assert!(devices.outputs[1].bluetooth && devices.outputs[1].default);
    assert_eq!(devices.inputs[1].name, "Unknown device");
    assert!(devices.inputs[1].default);
    assert!(find(&public_id("headphones"), false).is_none());
    assert!(find(&public_id("mic"), true).is_none());
    scenario(|s| s.fail_listing = true);
    assert!(list(false).inputs.is_empty());
    assert!(find(&public_id("studio"), true).is_none());
    assert_eq!(list(true).outputs.len(), 3);
}

#[test]
fn reported_bluetooth_survives_a_missing_system_id() {
    let mut device = Device::new("mobile", SampleFormat::I16);
    device.uid = None;
    device.interface = InterfaceType::Bluetooth;
    assert_eq!(describe(&device), ("mobile".into(), true));
}

#[cfg(target_os = "macos")]
#[test]
fn core_audio_identifies_bluetooth_when_the_description_is_unavailable() {
    let mut device = Device::new("headset", SampleFormat::I16);
    device.name = None;
    system::present(c"headset", 0.53);
    assert_eq!(describe(&device), ("Unknown device".into(), true));
}

#[test]
fn every_supported_sample_format_runs_both_real_callbacks_at_the_device_clock() {
    for format in [
        SampleFormat::F32,
        SampleFormat::I16,
        SampleFormat::I24,
        SampleFormat::I32,
        SampleFormat::U16,
    ] {
        let device = Device::new("duplex", format);
        let mixer = fixture(device);
        let pipes = Pipes::new();
        let recording = input(pipes.clone(), Some(&public_id("duplex"))).unwrap();
        assert!(!recording.gone() && !recording.stale());
        let tick = pipes.capture.pop().unwrap();
        assert!(tick.as_chunks::<2>().0.iter().all(|&s| s == [0.5, 0.]));
        let device = open(Some(&public_id("duplex")), false, &mixer);
        assert!(device.stream.is_some());
        assert_eq!(device.info.rate, 48_000);
        assert!(!device.info.missing);
        assert_eq!(device.raw.as_deref(), Some("duplex"));
        assert_eq!(scenario(|s| s.silence.clone()), [true]);
    }
}

#[test]
fn an_unavailable_mixer_lock_writes_silence_without_advancing_the_clock() {
    let device = Device::new("output", SampleFormat::U16);
    let pipes = Pipes::new();
    let mixer = Arc::new(Mutex::new(Mixer::new(pipes.clone())));
    let held = mixer.lock().unwrap();
    let _stream = open_device(&device, &mixer).unwrap();
    assert_eq!(pipes.frame.load(Relaxed), 0);
    assert!(scenario(|s| *s.silence.last().unwrap()));
    drop(held);
    let _stream = open_device(&device, &mixer).unwrap();
    assert_eq!(pipes.frame.load(Relaxed), B as u64);
    assert_eq!(pipes.reports.pop().unwrap().delay, 480);
}

#[test]
fn mono_resampling_carries_phase_across_callbacks_and_overflow_replaces_the_oldest_block() {
    let mut device = Device::new("mono", SampleFormat::F32);
    device.format = Some(SupportedStreamConfig::new(
        1,
        24_000,
        SupportedBufferSize::Unknown,
        SampleFormat::F32,
    ));
    let _mixer = fixture(device);
    let pipes = Pipes::new();
    let _input = input(pipes.clone(), None).unwrap();
    let first = pipes.capture.pop().unwrap();
    assert_eq!(first[..4], [0.25, 0.25, 0.5, 0.5]);
    assert!(first[4..].iter().all(|&sample| sample == 0.5));
    assert!(pipes
        .capture
        .pop()
        .unwrap()
        .iter()
        .all(|&sample| sample == 0.5));
    device.callbacks = 10;
    scenario(|s| s.input = Some(device));
    let _input = input(pipes.clone(), None).unwrap();
    assert_eq!(pipes.dropped.load(Relaxed), 4);
    assert_eq!(pipes.capture.len(), 16);
    assert!(pipes
        .capture
        .pop()
        .unwrap()
        .iter()
        .all(|&sample| sample == 0.5));
}

#[test]
fn failed_streams_report_the_device_state_and_fall_back_to_the_default_or_silence() {
    let other = Device::new("other", SampleFormat::F32);
    let mixer = fixture(other);
    let broken = Device::new("bad", SampleFormat::F64);
    scenario(|s| {
        s.devices.push(broken);
        s.input = Some(broken);
    });
    let opened = open(Some(&public_id("bad")), false, &mixer);
    assert_eq!(opened.info.name, "other");
    assert!(opened.info.missing);
    assert!(opened
        .info
        .error
        .unwrap()
        .contains("Unsupported output format"));
    assert!(input(Pipes::new(), None)
        .err()
        .unwrap()
        .to_string()
        .contains("Unsupported input format"));
    assert!(input(Pipes::new(), Some("not present")).is_err());
    let mut failing = other;
    failing.play_fails = true;
    scenario(|s| {
        s.output = Some(failing);
        s.input = Some(failing);
    });
    assert!(open(None, false, &mixer).stream.is_none());
    assert!(input(Pipes::new(), None).is_err());
    failing.format = None;
    scenario(|s| s.input = Some(failing));
    assert!(open_device(&failing, &mixer).is_err());
    assert!(input(Pipes::new(), None).is_err());
    scenario(|s| {
        s.output = None;
        s.input = None;
    });
    assert_eq!(
        open(None, false, &mixer).info.error.as_deref(),
        Some("No default audio output")
    );
    assert!(input(Pipes::new(), None).is_err());
    let muted = open(Some("sim-muted"), true, &mixer);
    assert_eq!(muted.info.capture.as_deref(), Some("Simulated Capture"));
}

#[test]
fn late_error_callbacks_cannot_lower_severity_or_change_the_next_stream() {
    let mut device = Device::new("input", SampleFormat::F32);
    device.error = Some(ErrorKind::StreamInvalidated);
    let _mixer = fixture(device);
    let first = input(Pipes::new(), None).unwrap();
    let second = input(Pipes::new(), None).unwrap();
    assert!(first.stale() && !first.gone());
    let mut late = report(&first.trouble);
    late(ErrorKind::PermissionDenied.into());
    late(ErrorKind::Xrun.into());
    assert!(first.gone() && !first.stale());
    assert!(second.stale());
}

#[test]
fn switching_outputs_keeps_the_same_clock_and_reports_the_simulated_unmute() {
    let (tx, rx) = mpsc::channel();
    tx.send(Ask::Unmute).unwrap();
    tx.send(Ask::Play(Some("sim-headset".into()))).unwrap();
    drop(tx);
    let p = Pipes::new();
    output(p.clone(), Some("sim-muted".into()), true, rx);
    scenario(|s| {
        assert_eq!(s.events[0]["driver"], "simulated");
        assert_eq!(s.events[1]["output"]["muted"], true);
        assert_eq!(s.events[2]["output"]["muted"], false);
        assert!(s.events[2]["output"]["capture"].is_null());
        assert_eq!(s.events[3]["output"]["rate"], 44_100);
    });
    assert_eq!(p.frame.load(Relaxed), 3 * 128);
}

#[cfg(not(target_os = "linux"))]
#[test]
fn a_device_is_outdated_only_if_its_default_format_changes_or_a_chosen_output_returns() {
    let device = Device::new("output", SampleFormat::F32);
    let mixer = fixture(device);
    let mut opened = open_device(&device, &mixer).unwrap();
    assert!(!outdated(&opened, None));
    assert!(!outdated(&opened, Some("fixed")));
    opened.info.missing = true;
    assert!(outdated(&opened, Some(&public_id("output"))));
    opened.info.rate = 44_100;
    assert!(outdated(&opened, None));
    opened.info.rate = 48_000;
    opened.info.channels = 1;
    assert!(outdated(&opened, None));
    scenario(|s| s.output = Some(Device::new("other", SampleFormat::F32)));
    assert!(outdated(&opened, None));
    scenario(|s| s.output.as_mut().unwrap().format = None);
    assert!(!outdated(&opened, None));
    scenario(|s| s.output = None);
    assert!(!outdated(&opened, None));
}

#[test]
fn the_stream_reports_build_errors_and_skips_an_empty_device_identifier() {
    let mut device = Device::new("webcam", SampleFormat::I16);
    device.build_fails = true;
    let mixer = fixture(device);
    assert!(input(Pipes::new(), None).is_err());
    assert!(open_device(&device, &mixer).is_err());
    device.build_fails = false;
    device.uid = None;
    scenario(|s| s.output = Some(device));
    let (tx, rx) = mpsc::channel();
    tx.send(Ask::Unmute).unwrap();
    drop(tx);
    output(Pipes::new(), None, false, rx);
    scenario(|s| {
        assert_eq!(s.events[0]["driver"], "in-memory CPAL");
        assert!(s.events[1]["output"]["id"].is_null());
    });
}

#[cfg(not(target_os = "linux"))]
#[test]
fn a_previously_missing_choice_stays_on_the_default_if_it_still_cannot_open() {
    let device = Device::new("desk", SampleFormat::F32);
    let mixer = fixture(device);
    let mut opened = open_device(&device, &mixer).unwrap();
    opened.info.missing = true;
    opened.info.error = Some("unavailable".into());
    assert!(!outdated(&opened, Some(&public_id("desk"))));
    opened.info.error = None;
    assert!(!outdated(&opened, Some("unplugged")));
}

#[cfg(target_os = "linux")]
#[test]
fn alsa_keeps_the_fallback_stream_without_probing_the_default_again() {
    let first = Device::new("desk", SampleFormat::F32);
    let _mixer = fixture(first);
    let next = Device::new("headphones", SampleFormat::F32);
    scenario(|s| s.replacements.extend([Some(first), Some(next)]));
    let (tx, rx) = mpsc::channel();
    tx.send(Ask::Unmute).unwrap();
    tx.send(Ask::Unmute).unwrap();
    drop(tx);
    output(Pipes::new(), Some("unplugged".into()), false, rx);
    scenario(|s| {
        assert_eq!(s.events.len(), 2);
        assert_eq!(s.events[1]["output"]["name"], "desk");
        assert_eq!(s.events[1]["output"]["missing"], true);
        assert_eq!(s.replacements.len(), 1);
    });
}

#[test]
fn alsa_port_suffixes_require_a_numeric_client_id() {
    assert!(!push_port("Other :0"));
    assert!(!push_port("Other usb:1"));
    assert!(push_port("Ableton Push Live Port 12:0"));
}

// A real channel drives the output loop. The keeper closes it once a changed
// output is reported, with a bounded timeout in case recovery regresses.
fn recover(pipes: Arc<Pipes>) -> Vec<serde_json::Value> {
    let (sender, receiver) = mpsc::channel();
    let (done, finished) = mpsc::channel();
    let keeper = std::thread::spawn(move || {
        let _ = finished.recv_timeout(Duration::from_secs(5));
        drop(sender);
    });
    scenario(|s| {
        s.on_output = Some(Box::new(move |count| {
            if count == 2 {
                let _ = done.send(());
            }
        }))
    });
    output(pipes, None, false, receiver);
    keeper.join().unwrap();
    scenario(|s| std::mem::take(&mut s.events))
}

#[test]
fn a_stream_error_reopens_on_the_replacement_while_the_project_clock_advances() {
    let replacement = Device::new("second", SampleFormat::F32);
    let _mixer = fixture(replacement);
    let mut first = Device::new("first", SampleFormat::F32);
    first.error = Some(ErrorKind::DeviceNotAvailable);
    scenario(|s| s.replacements.push_back(Some(first)));
    let pipes = Pipes::new();
    let events = recover(pipes.clone());
    assert_eq!(events[1]["output"]["name"], "first");
    assert_eq!(events[2]["output"]["name"], "second");
    assert_eq!(pipes.frame.load(Relaxed), 2 * B as u64);
}

#[test]
fn a_missing_output_uses_the_silent_clock_until_the_device_returns() {
    let _mixer = fixture(Device::new("returned", SampleFormat::F32));
    scenario(|s| s.replacements.extend([None, None]));
    let pipes = Pipes::new();
    let events = recover(pipes.clone());
    assert_eq!(events[0]["driver"], "none");
    assert!(events[1]["output"]["id"].is_null());
    assert_eq!(events[2]["output"]["name"], "returned");
    assert!(pipes.frame.load(Relaxed) > RATE);
}

#[cfg(not(target_os = "linux"))]
#[test]
fn default_device_changes_require_two_consecutive_observations() {
    let new = Device::new("new", SampleFormat::F32);
    let _mixer = fixture(new);
    let old = Device::new("old", SampleFormat::F32);
    scenario(|s| s.replacements.extend([Some(old), Some(new), Some(old)]));
    let events = recover(Pipes::new());
    assert_eq!(events[1]["output"]["name"], "old");
    assert_eq!(events[2]["output"]["name"], "new");
}

#[cfg(target_os = "macos")]
#[test]
fn output_watch_reports_a_changed_system_volume_even_when_the_device_stays() {
    let _mixer = fixture(Device::new("desk", SampleFormat::F32));
    system::present(c"desk", 0.61);
    let pipes = Pipes::new();
    let clock = pipes.clone();
    scenario(|s| {
        s.on_poll = Some(Box::new(move || {
            clock.frame.fetch_add(128, Relaxed);
            system::present(c"desk", 0.73);
        }))
    });
    let events = recover(pipes);
    assert_eq!(events[1]["output"]["bluetooth"], true);
    assert_eq!(events[1]["output"]["volume"], serde_json::json!(0.61f32));
    assert_eq!(events[2]["output"]["volume"], serde_json::json!(0.73f32));
}

#[cfg(not(target_os = "macos"))]
#[test]
fn unmute_without_system_controls_does_not_invent_a_volume_change() {
    let _mixer = fixture(Device::new("desk", SampleFormat::F32));
    let (tx, rx) = mpsc::channel();
    tx.send(Ask::Unmute).unwrap();
    drop(tx);
    output(Pipes::new(), None, false, rx);
    scenario(|s| {
        assert_eq!(s.events.len(), 2);
        let output = &s.events[1]["output"];
        assert_eq!(output["name"], "desk");
        for field in ["volume", "muted", "capture"] {
            assert_eq!(output.get(field), Some(&serde_json::Value::Null));
        }
    });
}

#[test]
fn a_frame_advance_resets_the_stall_deadline_even_on_a_late_poll() {
    let start = Instant::now();
    let mut moved = (0, start);
    let resumed = start + STALL + POLL;
    assert!(!stalled(&mut moved, 128, resumed));
    assert!(!stalled(&mut moved, 128, resumed + STALL - POLL));
    assert!(stalled(&mut moved, 128, resumed + STALL));
}

#[test]
fn a_stalled_stream_is_reopened_even_if_the_default_device_is_unchanged() {
    let _mixer = fixture(Device::new("stalled", SampleFormat::F32));
    let (tx, rx) = mpsc::channel();
    tx.send(Ask::Unmute).unwrap();
    drop(tx);
    output(Pipes::new(), None, false, rx);
    scenario(|s| s.events.clear());
    let pipes = Pipes::new();
    #[cfg(not(target_os = "linux"))]
    {
        let clock = pipes.clone();
        scenario(|s| {
            s.on_poll = Some(Box::new(move || {
                clock.frame.fetch_add(128, Relaxed);
            }))
        });
    }
    let events = recover(pipes.clone());
    assert_eq!(events[2]["output"]["name"], "stalled");
    assert_eq!(pipes.frame.load(Relaxed), (2 * B) as u64);
}

#[test]
fn the_silent_clock_survives_a_lock_poisoned_by_an_old_callback() {
    let pipes = Pipes::new();
    let mixer = Arc::new(Mutex::new(Mixer::new(pipes.clone())));
    let failed = mixer.clone();
    let panic = std::panic::catch_unwind(std::panic::AssertUnwindSafe(move || {
        let _held = failed.lock().unwrap();
        panic!("device callback failed");
    }));
    assert!(panic.is_err());
    let mut out = [1.; 256];
    render_silently(&mixer, &mut out);
    assert_eq!(out, [0.; 256]);
    assert_eq!(pipes.frame.load(Relaxed), 128);
}
