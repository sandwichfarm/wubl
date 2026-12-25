//! Exercise the real framed stdin/stdout protocol without a sound card or MIDI.
//! The sole command builder always passes --test-clock.

use serde_json::{json, Value};
use std::{
    io::{Read, Write},
    process::{Child, Command, Stdio},
    sync::mpsc::{self, Receiver},
    thread,
    time::{Duration, Instant},
};
use wubl_mixer::{BLOCK, RINGS};

const LIMIT: Duration = Duration::from_secs(10);

fn simulated() -> Command {
    let mut command = Command::new(env!("CARGO_BIN_EXE_wubl-audio"));
    command.arg("--test-clock");
    command
}

fn expect_exit(child: &mut Child, code: i32) {
    let deadline = Instant::now() + LIMIT;
    loop {
        if let Some(status) = child.try_wait().unwrap() {
            assert_eq!(status.code(), Some(code));
            return;
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            panic!("audio helper did not exit after disconnect");
        }
        thread::sleep(Duration::from_millis(10));
    }
}

struct Driver {
    child: Child,
    replies: Receiver<Vec<u8>>,
}

impl Driver {
    fn open(args: &[&str]) -> Self {
        let mut child = simulated()
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut stream = child.stdout.take().unwrap();
        let (sender, replies) = mpsc::channel();
        thread::spawn(move || {
            let mut size = [0; 4];
            while stream.read_exact(&mut size).is_ok() {
                let length = u32::from_le_bytes(size) as usize;
                if !(2..=65536).contains(&length) {
                    break;
                }
                let mut packet = vec![0; length];
                if stream.read_exact(&mut packet).is_err() || sender.send(packet).is_err() {
                    break;
                }
            }
        });
        Self { child, replies }
    }

    fn send(&mut self, packet: &[u8]) {
        let mut frame = Vec::with_capacity(packet.len() + 4);
        frame.extend((packet.len() as u32).to_le_bytes());
        frame.extend(packet);
        self.child
            .stdin
            .as_mut()
            .unwrap()
            .write_all(&frame)
            .unwrap();
    }

    fn control(&mut self, command: Value) {
        let mut packet = vec![0];
        serde_json::to_writer(&mut packet, &command).unwrap();
        self.send(&packet);
    }

    fn receive<T>(&self, filter: impl Fn(Vec<u8>) -> Option<T>) -> T {
        let deadline = Instant::now() + LIMIT;
        loop {
            let wait = deadline.saturating_duration_since(Instant::now());
            let packet = self.replies.recv_timeout(wait).expect("audio helper reply");
            if let Some(value) = filter(packet) {
                return value;
            }
        }
    }

    fn event(&self, name: &str) -> Value {
        self.receive(|packet| {
            if packet[0] != 0 {
                return None;
            }
            let event: Value = serde_json::from_slice(&packet[1..]).unwrap();
            assert!(event["t"] != "error" || name == "error", "{event}");
            (event["t"] == name).then_some(event)
        })
    }

    fn block(&self, tag: u8) -> Vec<u8> {
        self.receive(|packet| (packet[0] == tag).then_some(packet))
    }

    fn finish(mut self, code: i32) {
        drop(self.child.stdin.take());
        expect_exit(&mut self.child, code);
    }

    fn rejects(self, message: &str) {
        assert_eq!(self.event("error")["message"], message);
        self.finish(1);
    }
}

impl Drop for Driver {
    fn drop(&mut self) {
        // Reap the child even when a test panics before closing stdin.
        if self.child.try_wait().is_ok_and(|status| status.is_none()) {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }
}

#[test]
fn losing_the_reader_before_startup_takes_precedence_over_the_failure_reply() {
    // Close the reader before spawn. The same invalid start frame exits 1
    // when the error can be sent, so a zero exit proves the broken-pipe path.
    let (reader, writer) = std::io::pipe().unwrap();
    drop(reader);
    let mut child = simulated()
        .args(["--start-frame", "invalid"])
        .stdin(Stdio::piped())
        .stdout(writer)
        .spawn()
        .unwrap();
    expect_exit(&mut child, 0);
    assert!(child.stdin.is_some());
}

#[test]
fn enumerates_only_simulated_devices_and_preserves_a_restarted_clock() {
    let result = simulated().arg("--list-devices").output().unwrap();
    assert!(result.status.success());
    let devices: Value = serde_json::from_slice(&result.stdout).unwrap();
    assert_eq!(devices["inputs"][0]["id"], "sim-mic");
    assert_eq!(devices["outputs"][0]["id"], "sim-speakers");
    assert_eq!(devices["outputs"][1]["bluetooth"], true);

    let mut driver = Driver::open(&["--start-frame", "4294967296", "--output", "sim-muted"]);
    assert_eq!(driver.event("ready")["driver"], "simulated");
    let muted = driver.event("output");
    assert_eq!(muted["output"]["muted"], true);
    assert_eq!(muted["output"]["capture"], "Simulated Capture");
    driver.control(json!({"t":"unmute"}));
    let unmuted = driver.event("output");
    assert_eq!(unmuted["output"]["muted"], false);
    assert!(unmuted["output"]["capture"].is_null());

    driver.control(json!({"t":"output", "device":"sim-headset"}));
    let headset = driver.event("output");
    assert_eq!(headset["output"]["id"], "sim-headset");
    assert_eq!(headset["output"]["rate"], 44100);
    driver.control(json!({"t":"output", "device":"disconnected"}));
    let fallback = driver.event("output");
    assert_eq!(fallback["output"]["missing"], true);
    assert_eq!(fallback["output"]["id"], "sim-speakers");
    let frame = driver.event("clock")["frame"].as_u64().unwrap();
    assert!(frame > u32::MAX as u64);
    assert!(driver.event("meters")["frame"].as_u64().unwrap() >= frame);
    driver.finish(0);
}

#[test]
fn opening_the_synthetic_microphone_keeps_controls_live_and_emits_stereo() {
    let mut driver = Driver::open(&[]);
    driver.event("ready");
    driver.control(json!({"t":"input", "arm":true, "device":"sim-mic"}));
    driver.control(json!({"t":"reservePush", "on":true}));
    assert_eq!(driver.event("reservePush")["on"], true);
    assert_eq!(driver.event("input")["active"], true);
    // A continuous 440 Hz tone at 48 kHz crosses zero 9 or 10 times per block.
    for _ in 0..2 {
        let packet = driver.block(1);
        assert_eq!(packet.len(), 1 + BLOCK * 8);
        let mut peak = 0f32;
        let mut last = None;
        let mut crossings = 0;
        for frame in packet[1..].as_chunks::<8>().0 {
            assert_eq!(frame[..4], frame[4..]);
            let sample = f32::from_le_bytes(frame[..4].try_into().unwrap());
            assert!(sample.is_finite());
            peak = peak.max(sample.abs());
            let sign = sample.is_sign_positive();
            if last.is_some_and(|previous| previous != sign) {
                crossings += 1;
            }
            last = Some(sign);
        }
        assert!((0.49..=0.5).contains(&peak));
        assert!((9..=10).contains(&crossings));
    }
    driver.control(json!({"t":"input", "arm":false}));
    assert_eq!(driver.event("input")["active"], false);
    driver.control(json!({"t":"reservePush", "on":false}));
    assert_eq!(driver.event("reservePush")["on"], false);
    driver.event("meters");
    driver.finish(0);
}

fn pcm(frame: u64, token: Option<u64>, sample: f32) -> Vec<u8> {
    let mut packet = vec![if token.is_some() { 3 } else { 1 }, 0];
    packet.extend(frame.to_le_bytes());
    if let Some(value) = token {
        packet.extend(value.to_le_bytes());
    }
    for _ in 0..BLOCK {
        packet.extend(sample.to_le_bytes());
        packet.extend((-sample).to_le_bytes());
    }
    packet
}

fn assert_listen(packet: &[u8], frame: u64, audio: &[u8]) {
    assert_eq!(packet.len(), 16 + BLOCK * 8);
    assert_eq!(&packet[1..5], &17u32.to_le_bytes());
    assert_eq!(&packet[5..13], &frame.to_le_bytes());
    assert_eq!(packet[13], 1, "raw strip, no missing frames");
    assert_eq!(&packet[14..16], &[0, 0]);
    assert_eq!(&packet[16..], audio);
}

#[test]
fn listens_across_the_worker_cutover_without_truncating_sample_positions() {
    let mut driver = Driver::open(&["--start-frame", "4294967296"]);
    driver.event("ready");
    let current = driver.event("clock")["frame"].as_u64().unwrap();
    // Schedule within the 32-block ring, leaving room for the reader and CI.
    let first = (current.div_ceil(BLOCK as u64) + 24) * BLOCK as u64;
    let second = first + BLOCK as u64;
    let ordinary = pcm(first, None, 0.125);
    let worker = pcm(second, Some(41), -0.75);
    driver.control(json!({
        "t":"gains", "gains":vec![0.5; RINGS * 2], "master":1.0, "direct":vec![0; RINGS]
    }));
    driver.control(json!({"t":"pcmOpen", "track":0, "token":41, "t0":second}));
    driver.control(json!({"t":"listen","track":0,"id":17,"frame":first,"blocks":2}));
    driver.send(&ordinary);
    driver.send(&worker);
    assert_listen(&driver.block(2), first, &ordinary[10..]);
    assert_listen(&driver.block(2), second, &worker[18..]);
    driver.control(json!({"t":"pcmClose", "track":0, "token":41}));
    driver.control(json!({"t":"flush"}));
    driver.finish(0);
}

#[test]
fn rejects_bad_frames_gains_and_pcm_at_the_pipe_boundary() {
    Driver::open(&["--start-frame", "invalid"]).rejects("Bad --start-frame");
    for (packet, reason) in [
        (vec![0], "Bad audio packet size"),
        (vec![9, 0], "Unknown packet type"),
        (vec![1, 0], "Invalid PCM block"),
        (vec![3, 0], "Invalid PCM block"),
        (pcm(1, None, 0.0), "Invalid PCM block"),
        (pcm(1 << 53, None, 0.0), "Invalid PCM block"),
        (pcm(0, Some(0), 0.0), "Invalid PCM block"),
        (pcm(0, None, f32::NAN), "Invalid PCM block"),
    ] {
        let mut driver = Driver::open(&[]);
        driver.send(&packet);
        driver.rejects(reason);
    }
    let mut driver = Driver::open(&[]);
    driver.control(json!({"t":"gains","master":65.0,"gains":vec![1.0; RINGS * 2]}));
    driver.rejects("Invalid gain");
}
