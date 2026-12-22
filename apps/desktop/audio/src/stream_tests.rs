//! Exercise the real pipe reader, telemetry and input state machines. No child
//! process, microphone, system audio or human interaction is needed here.
use super::*;
use cpal::ErrorKind;
use serde_json::Value;
use std::sync::mpsc::RecvTimeoutError::{Disconnected, Timeout};

#[test]
fn delayed_telemetry_coalesces_clocks_but_keeps_all_notes_and_binary_replies() {
    let pipes = Pipes::new();
    pipes.reports.force_push(mixer::Report {
        frame: 512,
        ..Default::default()
    });
    pipes.reports.force_push(mixer::Report {
        frame: 1024,
        target: 3072,
        ..Default::default()
    });
    pipes.midi.push((600, 60, 110)).unwrap();
    pipes.midi.push((701, 60, 0)).unwrap();
    pipes.listen.force_push(mixer::ListenBlock {
        id: 17,
        frame: 1 << 39,
        raw: true,
        missing_frames: 97,
        samples: [-0.5; B * 2],
    });
    pipes.capture.force_push([0.75; B * 2]);
    let mut messages = Vec::new();
    let mut packets = Vec::new();
    let mut meter = 0;
    let mut drain = || {
        publish_pending(
            &pipes,
            &mut meter,
            |msg| messages.push(msg),
            |packet| packets.push(packet.to_vec()),
        )
    };
    drain();
    pipes.reports.force_push(mixer::Report {
        frame: 1536,
        ..Default::default()
    });
    drain();
    drain();
    assert_eq!(meter, 1);
    assert_eq!(messages.len(), 5);
    assert_eq!(messages[0]["frame"], 1024);
    assert_eq!(messages[1]["t"], "meters");
    assert_eq!(
        messages[2],
        json!({"t":"midi","frame":600,"note":60,"velocity":110})
    );
    assert_eq!(
        messages[3],
        json!({"t":"midi","frame":701,"note":60,"velocity":0})
    );
    assert_eq!(messages[4]["frame"], 1536);
    assert_eq!(packets.len(), 2);
    assert_eq!(packets[0][0], 2);
    assert_eq!(packets[0][5..13], (1u64 << 39).to_le_bytes());
    assert_eq!(packets[0][13..16], [3, 97, 0]);
    assert_eq!(packets[0][16..20], (-0.5f32).to_le_bytes());
    assert_eq!(packets[1][0], 1);
    assert_eq!(packets[1][1..5], 0.75f32.to_le_bytes());
}

#[test]
fn reserving_push_before_polling_keeps_keyboard_notes() {
    for reserved in [false, true] {
        let pipes = Pipes::new();
        let mut args = vec![String::from("--output")];
        if reserved {
            args.push("--reserve-push".into());
        }
        let (sender, receiver) = mpsc::channel();
        drop(sender);
        start_midi(&pipes, &args, receiver, false);
        let notes: Vec<_> = std::iter::from_fn(|| pipes.midi.pop()).collect();
        assert_eq!(notes.contains(&(0, 80, 100)), !reserved);
        assert!(notes.contains(&(0, 60, 110)));
    }
}

#[test]
fn test_clock_skips_the_midi_monitor_even_when_push_is_reserved() {
    let pipes = Pipes::new();
    let (sender, receiver) = mpsc::channel();
    drop(sender);
    start_midi(&pipes, &["--reserve-push".into()], receiver, true);
    assert!(pipes.midi.is_empty());
}

fn arm(on: bool) -> Arm {
    Arm { on, device: None }
}

fn responses(
    pipes: &Arc<Pipes>,
    test_clock: bool,
    commands: Vec<Result<Arm, mpsc::RecvTimeoutError>>,
) -> Vec<Value> {
    let mut commands = commands.into_iter();
    let mut replies = Vec::new();
    microphone(
        pipes.clone(),
        test_clock,
        |delay| {
            assert_eq!(delay, Duration::from_millis(250));
            commands.next().unwrap_or(Err(Disconnected))
        },
        |m| replies.push(m),
    );
    replies
}

#[test]
fn the_input_reopens_at_most_three_times_and_reports_an_unplugged_device() {
    let pipes = Pipes::new();
    device::fixture_input(Some(ErrorKind::StreamInvalidated));
    let events = responses(
        &pipes,
        false,
        vec![
            Ok(arm(true)),
            Err(Timeout),
            Err(Timeout),
            Err(Timeout),
            Err(Timeout),
            Err(Timeout),
        ],
    );
    assert_eq!(events[0], json!({"t":"input","active":true}));
    assert_eq!(events[1]["t"], "inputError");
    assert_eq!(pipes.capture.len(), 4);
    device::fixture_input(Some(ErrorKind::DeviceNotAvailable));
    let gone = responses(&pipes, false, vec![Ok(arm(true)), Err(Timeout)]);
    assert_eq!(gone[1]["message"], "Microphone disconnected");
    assert_eq!(pipes.capture.len(), 5);
}

#[test]
fn the_input_survives_repeated_arm_and_failed_switch_and_clears_queued_audio_on_disarm() {
    let pipes = Pipes::new();
    device::fixture_input(None);
    let events = responses(
        &pipes,
        false,
        vec![
            Ok(arm(true)),
            Ok(arm(true)),
            Err(Timeout),
            Ok(Arm {
                on: true,
                device: Some("missing".into()),
            }),
            Ok(arm(false)),
        ],
    );
    assert_eq!(events[0], events[1]);
    assert_eq!(events[2]["error"], "The chosen input is not connected");
    assert_eq!(events[3], json!({"t":"input","active":false}));
    assert!(pipes.capture.is_empty());
}

#[test]
fn test_clock_arms_a_synthetic_input_even_when_the_selected_device_is_missing() {
    let pipes = Pipes::new();
    let events = responses(
        &pipes,
        true,
        vec![
            Ok(Arm {
                on: true,
                device: Some("missing".into()),
            }),
            Err(Timeout),
            Ok(arm(false)),
        ],
    );
    assert_eq!(
        events,
        [
            json!({"t":"input","active":true}),
            json!({"t":"input","active":false}),
        ]
    );
}

#[test]
fn synthetic_capture_counts_overflow_and_stops_when_disarmed() {
    let pipes = Pipes::new();
    // The first generated block fits. The next one must replace the oldest.
    for _ in 1..pipes.capture.capacity() {
        pipes.capture.force_push([0.; B * 2]);
    }
    let input = simulated_input(pipes.clone());
    let start = std::time::Instant::now();
    while pipes.dropped.load(Relaxed) == 0 && start.elapsed() < Duration::from_secs(3) {
        std::thread::sleep(Duration::from_millis(2));
    }
    assert!(pipes.dropped.load(Relaxed) > 0);
    drop(input);
    while Arc::strong_count(&pipes) > 1 && start.elapsed() < Duration::from_secs(3) {
        std::thread::sleep(Duration::from_millis(2));
    }
    assert_eq!(Arc::strong_count(&pipes), 1);
    assert_eq!(pipes.capture.len(), pipes.capture.capacity());
    let last = std::iter::from_fn(|| pipes.capture.pop()).last().unwrap();
    assert!(last
        .as_chunks::<2>()
        .0
        .iter()
        .all(|[l, r]| l == r && l.abs() <= 0.5));
    assert!(last.iter().any(|s| s.abs() > 0.49));
}

fn packet(body: &[u8]) -> Vec<u8> {
    let mut bytes = (body.len() as u32).to_le_bytes().to_vec();
    bytes.extend_from_slice(body);
    bytes
}

fn control(json: Value) -> Vec<u8> {
    let mut bytes = vec![0];
    serde_json::to_writer(&mut bytes, &json).unwrap();
    packet(&bytes)
}

fn exchange(data: &[u8], pipes: &Pipes, channels: Channels<'_>) -> Result<Vec<Value>, String> {
    let mut replies = Vec::new();
    read_commands(data, pipes, channels, |m| replies.push(m)).map_err(|e| e.to_string())?;
    Ok(replies)
}

fn without_receivers(data: &[u8], pipes: &Pipes) -> Result<Vec<Value>, String> {
    let (mic, _) = mpsc::channel();
    let (output, _) = mpsc::channel();
    let (midi, _) = mpsc::channel();
    let channels = Channels {
        test: false,
        mic: &mic,
        output: &output,
        midi: &midi,
    };
    exchange(data, pipes, channels)
}

#[test]
fn a_closed_worker_reports_its_own_channel_and_only_push_receives_a_recoverable_error() {
    let pipes = Pipes::new();
    for (command, error) in [
        (
            json!({"t":"input","arm":true}),
            "Audio input thread stopped",
        ),
        (json!({"t":"unmute"}), "Audio output thread stopped"),
        (
            json!({"t":"output","device":"speaker"}),
            "Audio output thread stopped",
        ),
    ] {
        assert_eq!(
            without_receivers(&control(command), &pipes).unwrap_err(),
            error
        );
    }
    let request = control(json!({"t":"reservePush","on":true}));
    let reply = without_receivers(&request, &pipes).unwrap();
    assert_eq!(reply[0]["error"], "MIDI input thread stopped");
}

#[test]
fn interleaved_controls_reach_their_own_queues_and_only_test_clock_acks_push_immediately() {
    let script = [
        json!({"t":"input","arm":true,"device":"desk"}),
        json!({"t":"reservePush","on":true}),
        json!({"t":"unmute"}),
        json!({"t":"gains","master":64.0,"gains":vec![-64.; RINGS * 2]}),
        json!({"t":"output","device":"speaker"}),
        json!({"t":"input","arm":false}),
    ]
    .into_iter()
    .flat_map(control)
    .collect::<Vec<_>>();
    for test in [false, true] {
        let pipes = Pipes::new();
        let (midi, reservations) = mpsc::channel();
        let (output, choices) = mpsc::channel();
        let (mic, requests) = mpsc::channel();
        let channels = Channels {
            test,
            midi: &midi,
            output: &output,
            mic: &mic,
        };
        let replies = exchange(&script, &pipes, channels).unwrap();
        let first = requests.try_recv().unwrap();
        assert!(first.on);
        assert_eq!(first.device.as_deref(), Some("desk"));
        assert!(!requests.try_recv().unwrap().on);
        assert!(matches!(choices.try_recv(), Ok(device::Ask::Unmute)));
        assert!(matches!(choices.try_recv(), Ok(device::Ask::Play(Some(d))) if d == "speaker"));
        if test {
            assert_eq!(replies, [json!({"t":"reservePush","on":true})]);
            assert!(reservations.try_recv().is_err());
        } else {
            assert!(replies.is_empty());
            assert!(reservations.try_recv().unwrap());
        }
    }
}

#[test]
fn bad_command_framing_stops_before_a_following_flush() {
    for (body, error) in [
        (packet(&[0]), "Bad audio packet size"),
        (8193u32.to_le_bytes().to_vec(), "Bad audio packet size"),
        (packet(&[9, 0]), "Unknown packet type"),
    ] {
        let pipes = Pipes::new();
        let stream = [body, control(json!({"t":"flush"}))].concat();
        assert_eq!(without_receivers(&stream, &pipes).unwrap_err(), error);
        assert!(pipes.commands.is_empty());
        assert_eq!(pipes.dropped.load(Relaxed), 0);
    }
}

#[test]
fn pcm_requires_the_complete_header_and_exactly_one_stereo_block() {
    for (kind, header) in [(1, 10), (3, 18)] {
        let length = header + B * 8;
        let mut data = vec![0; length + 1];
        data[0] = kind;
        if kind == 3 {
            data[10] = 1;
        }
        for cut in 0..length {
            assert!(decode(&data[..cut], 0).is_none());
        }
        assert!(decode(&data[..length], 0).is_some());
        assert!(decode(&data, 0).is_none());
    }
}

#[test]
fn device_listing_reports_a_closed_pipe_even_at_the_final_newline() {
    let devices = device::list(true);
    let mut expected = serde_json::to_vec(&devices).unwrap();
    expected.push(b'\n');
    let mut bytes = vec![0; expected.len()];
    for cut in [0, expected.len() / 2, expected.len() - 1] {
        assert!(write_devices(&devices, &mut bytes[..cut]).is_err());
    }
    write_devices(&devices, bytes.as_mut_slice()).unwrap();
    assert_eq!(bytes, expected);
}

#[test]
fn queue_pressure_never_rewinds_the_epoch_or_turns_bad_pcm_into_a_drop() {
    let pipes = Pipes::new();
    let mut pcm = [0; 10 + B * 8];
    pcm[0] = 1;
    let block = packet(&pcm);
    let mut stream = control(json!({"t":"flush"}));
    for _ in 0..=pipes.blocks.capacity() {
        stream.extend_from_slice(&block);
    }
    assert!(without_receivers(&stream, &pipes).unwrap().is_empty());
    assert_eq!(pipes.blocks.pop().unwrap().epoch, 1);
    assert_eq!(pipes.dropped.load(Relaxed), 1);
    for at in [1u64, MAX_SAFE_INT + 1] {
        pcm[2..10].copy_from_slice(&at.to_le_bytes());
        assert_eq!(
            without_receivers(&packet(&pcm), &pipes).unwrap_err(),
            "Invalid PCM block"
        );
    }
    assert_eq!(pipes.dropped.load(Relaxed), 1);
    assert!(without_receivers(&block[..13], &pipes).is_err());
    assert!(without_receivers(&packet(&[0, b'{']), &pipes).is_err());
    assert!(decode(&[3, 0], 1).is_none());
    assert!(decode(&[1, 0], 1).is_none());
}

#[test]
fn rejects_json_numbers_that_overflow_an_f32_gain() {
    let pipes = Pipes::new();
    for level in [1.0e100f64, -1.0e100, 64.01] {
        let data = control(json!({"t":"gains","master":level,"gains":vec![1.; RINGS * 2]}));
        assert_eq!(
            without_receivers(&data, &pipes).unwrap_err(),
            "Invalid gain"
        );
    }
}

#[test]
fn repeated_healthy_input_polls_leave_the_original_stream_and_capture_queue_alone() {
    let pipes = Pipes::new();
    device::fixture_input(None);
    let events = responses(
        &pipes,
        false,
        vec![
            Ok(arm(true)),
            Err(Timeout),
            Err(Timeout),
            Err(Timeout),
            Err(Timeout),
        ],
    );
    assert_eq!(events, vec![json!({"t":"input","active":true})]);
    // The test driver publishes one block per open. No poll should re-arm it.
    assert_eq!(pipes.capture.len(), 1);
}
