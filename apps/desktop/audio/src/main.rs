mod device;
mod mixer;
mod routing_timeline;
mod system;
mod worker_pcm;

use mixer::{Block, Command, Pipes, B, MAX_SAFE_INT, RINGS, TRACKS};
use serde_json::json;
use std::{
    io::{self, Read, Write},
    sync::{
        atomic::{AtomicBool, Ordering::Relaxed},
        mpsc, Arc,
    },
    time::Duration,
};

// u32 little-endian byte length, then a tag and payload. 0 = JSON, 1 = PCM, 3 = worker PCM.
// Only the control threads touch the pipes. EOF releases every OS handle.
fn send(bytes: &[u8]) {
    let mut out = io::stdout().lock();
    if out
        .write_all(&(bytes.len() as u32).to_le_bytes())
        .and_then(|_| out.write_all(bytes))
        .and_then(|_| out.flush())
        .is_err()
    {
        std::process::exit(0)
    }
}
fn send_json(value: serde_json::Value) {
    let mut bytes = vec![0];
    serde_json::to_writer(&mut bytes, &value).unwrap();
    send(&bytes)
}

// The stdin reader and the telemetry thread carry the studio's blocks in and its clocks out. At the default QoS a
// build on every core can pause them for hundreds of ms while the device callback (real time) plays on, starving
// the mixer: they run as user-interactive work instead.
#[cfg(target_os = "macos")]
fn interactive() {
    extern "C" {
        fn pthread_set_qos_class_self_np(qos: u32, relative: i32) -> i32;
    }
    const QOS_CLASS_USER_INTERACTIVE: u32 = 0x21;
    unsafe {
        pthread_set_qos_class_self_np(QOS_CLASS_USER_INTERACTIVE, 0);
    }
}
#[cfg(not(target_os = "macos"))]
fn interactive() {}

fn telemetry(p: Arc<Pipes>) {
    interactive();
    let mut last_meter = 0;
    loop {
        publish_pending(&p, &mut last_meter, send_json, send);
        std::thread::sleep(Duration::from_millis(1));
    }
}

/// A delayed reader needs one current clock, but all pending MIDI events.
fn publish_pending(
    p: &Pipes,
    last_meter: &mut u64,
    mut send_json: impl FnMut(serde_json::Value),
    mut send: impl FnMut(&[u8]),
) {
    if let Some(mut r) = p.reports.pop() {
        while let Some(newer) = p.reports.pop() {
            r = newer;
        }
        send_json(
            json!({"t":"clock","frame":r.frame,"target":r.target,"restart":r.restart,"horizon":r.horizon,"delay":r.delay}),
        );
        if r.frame / 1024 != *last_meter {
            *last_meter = r.frame / 1024;
            send_json(
                json!({"t":"meters","frame":r.frame,"peaks":&r.peaks[..],"master":r.master,"starved":&r.starved[..],
                    "callbacks":r.callbacks,"dropped":p.dropped.load(Relaxed),"lost":p.lost.load(Relaxed),"late":r.late,"onset":r.onset,
                    "margin":r.margin,"maxMicros":r.max_micros,"buffer":r.buffer,
                    "maxBudgetShare":r.max_budget_share,
                    "callbackRate":r.callback_rate,"overBudgetCallbacks":r.over_budget_callbacks}),
            );
        }
    }
    while let Some((frame, note, velocity)) = p.midi.pop() {
        send_json(json!({"t":"midi","frame":frame,"note":note,"velocity":velocity}));
    }
    if let Some(block) = p.listen.pop() {
        let mut msg = [0u8; 16 + B * 8];
        msg[0] = 2;
        msg[1..5].copy_from_slice(&block.id.to_le_bytes());
        msg[5..13].copy_from_slice(&block.frame.to_le_bytes());
        msg[13] = u8::from(block.raw) | (u8::from(block.missing_frames > 0) << 1);
        msg[14..16].copy_from_slice(&block.missing_frames.to_le_bytes());
        for (dst, s) in msg[16..]
            .as_chunks_mut::<4>()
            .0
            .iter_mut()
            .zip(block.samples)
        {
            dst.copy_from_slice(&s.to_le_bytes());
        }
        send(&msg);
    }
    if let Some(block) = p.capture.pop() {
        let mut msg = [0u8; 1 + B * 8];
        msg[0] = 1;
        for (dst, s) in msg[1..].as_chunks_mut::<4>().0.iter_mut().zip(block) {
            dst.copy_from_slice(&s.to_le_bytes());
        }
        send(&msg)
    }
}

// The input lives on its own thread. Opening a device can take a long time (a first macOS permission check, a
// Bluetooth headset switching profile, a sample-rate change): the stdin loop must keep draining the studio's blocks
// meanwhile, or the bridge's backlog watchdog takes the whole engine down. A cpal Stream is not Send, so this thread
// opens, owns and drops it, and answers each request itself.
enum Mic {
    Device(device::Input),
    Simulated(Arc<AtomicBool>),
}
impl Drop for Mic {
    fn drop(&mut self) {
        if let Mic::Simulated(stop) = self {
            stop.store(true, Relaxed)
        }
    }
}

// --test-clock: an input that is slow to open (longer than the bridge's backlog allows a stalled reader) and then
// plays a 440 Hz tone at -6 dBFS, so CI can arm the input end to end with no microphone.
pub const SIMULATED_OPEN: Duration = Duration::from_millis(1500);
fn simulated_input(p: Arc<Pipes>) -> Mic {
    std::thread::sleep(SIMULATED_OPEN);
    let stop = Arc::new(AtomicBool::new(false));
    let done = stop.clone();
    std::thread::spawn(move || {
        let start = std::time::Instant::now();
        let mut frame = 0u64;
        while !done.load(Relaxed) {
            let mut block = [0f32; B * 2];
            for (i, s) in block.as_chunks_mut::<2>().0.iter_mut().enumerate() {
                let x = 0.5
                    * (std::f64::consts::TAU * 440. * (frame + i as u64) as f64
                        / mixer::RATE as f64)
                        .sin();
                s[0] = x as f32;
                s[1] = x as f32;
            }
            frame += B as u64;
            if p.capture.force_push(block).is_some() {
                p.dropped.fetch_add(1, Relaxed);
            }
            let at = start + Duration::from_secs_f64(frame as f64 / mixer::RATE as f64);
            std::thread::sleep(at.saturating_duration_since(std::time::Instant::now()));
        }
    });
    Mic::Simulated(stop)
}

struct Arm {
    on: bool,
    device: Option<String>,
}

fn microphone(
    p: Arc<Pipes>,
    test: bool,
    mut read: impl FnMut(Duration) -> Result<Arm, mpsc::RecvTimeoutError>,
    mut send_json: impl FnMut(serde_json::Value),
) {
    let open = |device: Option<&str>| {
        if test {
            return Ok(simulated_input(p.clone()));
        }
        device::input(p.clone(), device).map(Mic::Device)
    };
    let mut mic: Option<Mic> = None;
    let mut chosen = None;
    let mut reopened: Vec<std::time::Instant> = Vec::new();
    loop {
        let arm = match read(Duration::from_millis(250)) {
            Ok(arm) => arm,
            Err(mpsc::RecvTimeoutError::Disconnected) => return,
            Err(mpsc::RecvTimeoutError::Timeout) => {
                let Some(Mic::Device(input)) = &mic else {
                    continue;
                };
                let (stale, gone) = (input.stale(), input.gone());
                if !stale && !gone {
                    continue;
                }
                // A headset that opens its microphone changes its sample rate, which ends the stream: open it again.
                // A device that keeps doing so, or is gone, is a failure.
                mic = None;
                reopened.retain(|t| t.elapsed() < Duration::from_secs(10));
                if stale && reopened.len() < 3 {
                    reopened.push(std::time::Instant::now());
                    mic = open(chosen.as_deref()).ok();
                }
                if mic.is_none() {
                    send_json(json!({"t":"inputError","message":"Microphone disconnected"}));
                }
                continue;
            }
        };
        if !arm.on || arm.device != chosen {
            mic = None;
            while p.capture.pop().is_some() {}
        }
        if arm.on && mic.is_none() {
            match open(arm.device.as_deref()) {
                Ok(opened) => mic = Some(opened),
                Err(e) => {
                    send_json(json!({"t":"input","error":e.to_string()}));
                    continue;
                }
            }
        }
        chosen = arm.device;
        send_json(json!({"t":"input","active":mic.is_some()}));
    }
}

fn decode(data: &[u8], epoch: u64) -> Option<Block> {
    let (&[kind, track], data) = data.split_first_chunk::<2>()?;
    let (frame, data) = data.split_first_chunk::<8>()?;
    let (pcm, tracks, worker_token) = match kind {
        1 => (data, RINGS, None),
        3 => {
            let (token, pcm) = data.split_first_chunk::<8>()?;
            let token = u64::from_le_bytes(*token);
            if !(1..=MAX_SAFE_INT).contains(&token) {
                return None;
            }
            (pcm, TRACKS, Some(token))
        }
        _ => return None,
    };
    let track = usize::from(track);
    if track >= tracks || pcm.len() != B * 8 {
        return None;
    }
    let at = u64::from_le_bytes(*frame);
    if !at.is_multiple_of(B as u64) || at > MAX_SAFE_INT {
        return None;
    }
    let mut block = Block {
        track,
        at,
        epoch,
        worker_token,
        samples: [0.; B * 2],
    };
    for (sample, bytes) in block.samples.iter_mut().zip(pcm.as_chunks::<4>().0.iter()) {
        *sample = f32::from_le_bytes(*bytes);
        if !sample.is_finite() {
            return None;
        }
    }
    Some(block)
}

fn write_devices(
    devices: &device::Devices,
    mut out: impl Write,
) -> Result<(), Box<dyn std::error::Error>> {
    serde_json::to_writer(&mut out, devices)?;
    writeln!(out)?;
    Ok(())
}

fn run() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let test = args.iter().any(|a| a == "--test-clock");
    // --list-devices: say which devices there are, as one line of JSON, and end. A separate run, because finding them
    // can take a while (Linux opens each one) and must not hold up the one that plays.
    if args.iter().any(|a| a == "--list-devices") {
        return write_devices(&device::list(test), io::stdout().lock());
    }
    // --start-frame N: a restart carries the studio's clock on, so the schedule it already holds stays valid.
    let start = args
        .iter()
        .position(|a| a == "--start-frame")
        .and_then(|i| args.get(i + 1))
        .map(|v| v.parse::<u64>().map_err(|_| "Bad --start-frame"))
        .transpose()?
        .unwrap_or(0);
    // --output ID: the device the person chose (an id from --list-devices); the system default without it.
    let chosen = args
        .iter()
        .position(|a| a == "--output")
        .and_then(|i| args.get(i + 1))
        .cloned();
    let p = Pipes::starting(start);
    let (output, choices) = mpsc::channel();
    let output_pipes = p.clone();
    std::thread::spawn(move || device::output(output_pipes, chosen, test, choices));
    let (midi, reservations) = mpsc::channel();
    start_midi(&p, &args, reservations, test);
    let reader = p.clone();
    std::thread::spawn(move || telemetry(reader));
    let (mic, requests) = mpsc::channel();
    let input_pipes = p.clone();
    let input_thread = std::thread::spawn(move || {
        microphone(
            input_pipes,
            test,
            |wait| requests.recv_timeout(wait),
            send_json,
        )
    });
    interactive();
    read_commands(
        io::stdin().lock(),
        &p,
        Channels {
            test,
            mic: &mic,
            output: &output,
            midi: &midi,
        },
        send_json,
    )?;
    drop(mic);
    let _ = input_thread.join();
    Ok(())
}

fn start_midi(p: &Arc<Pipes>, args: &[String], reservations: mpsc::Receiver<bool>, test: bool) {
    if !test {
        device::midi(
            p.clone(),
            args.iter().any(|a| a == "--reserve-push"),
            move |delay| reservations.recv_timeout(delay),
        );
    }
}

struct Channels<'a> {
    test: bool,
    mic: &'a mpsc::Sender<Arm>,
    output: &'a mpsc::Sender<device::Ask>,
    midi: &'a mpsc::Sender<bool>,
}

fn read_commands(
    mut input: impl Read,
    p: &Pipes,
    channels: Channels<'_>,
    mut send_json: impl FnMut(serde_json::Value),
) -> Result<(), Box<dyn std::error::Error>> {
    let Channels {
        test,
        mic,
        output,
        midi,
    } = channels;
    let mut epoch = 0;
    let mut data = [0u8; 8192];
    let mut header = [0u8; 4];
    while input.read_exact(&mut header).is_ok() {
        let len = u32::from_le_bytes(header) as usize;
        if !(2..=data.len()).contains(&len) {
            return Err("Bad audio packet size".into());
        }
        input.read_exact(&mut data[..len])?;
        match data[0] {
            1 | 3 => {
                let block = decode(&data[..len], epoch).ok_or("Invalid PCM block")?;
                if p.blocks.push(block).is_err() {
                    p.dropped.fetch_add(1, Relaxed);
                }
            }
            0 => {
                let cmd: Command = serde_json::from_slice(&data[1..len])?;
                match cmd {
                    Command::Input { arm, device } => {
                        mic.send(Arm { on: arm, device })
                            .map_err(|_| "Audio input thread stopped")?;
                        continue;
                    }
                    Command::ReservePush { on } => {
                        if test {
                            // The simulated engine never opens any MIDI ports.
                            send_json(json!({"t":"reservePush","on":on}));
                        } else if midi.send(on).is_err() {
                            send_json(
                                json!({"t":"reservePush","error":"MIDI input thread stopped"}),
                            );
                        }
                        continue;
                    }
                    Command::Unmute => {
                        output
                            .send(device::Ask::Unmute)
                            .map_err(|_| "Audio output thread stopped")?;
                        continue;
                    }
                    Command::Output { device } => {
                        output
                            .send(device::Ask::Play(device))
                            .map_err(|_| "Audio output thread stopped")?;
                        continue;
                    }
                    Command::Flush => epoch += 1,
                    Command::Gains { gains, master, .. }
                        if gains
                            .iter()
                            .chain([&master])
                            .any(|g| !g.is_finite() || g.abs() > 64.) =>
                    {
                        return Err("Invalid gain".into())
                    }
                    _ => {}
                }
                p.command(cmd);
            }
            _ => return Err("Unknown packet type".into()),
        }
    }
    Ok(())
}

fn main() {
    if let Err(e) = run() {
        send_json(json!({"t":"error","message":e.to_string()}));
        std::process::exit(1)
    }
}

#[cfg(test)]
mod stream_tests;

#[cfg(test)]
mod tests {
    #[test]
    fn worker_pcm_packets_require_a_track_and_positive_safe_token() {
        let mut packet = [0; 18 + super::B * 8];
        packet[0] = 3;
        assert!(super::decode(&packet, 0).is_none());
        packet[10..18].copy_from_slice(&43u64.to_le_bytes());
        packet[2..10].copy_from_slice(&512u64.to_le_bytes());
        packet[18..22].copy_from_slice(&0.25f32.to_le_bytes());
        let decoded = super::decode(&packet, 7).unwrap();
        assert_eq!(
            (
                decoded.worker_token,
                decoded.at,
                decoded.epoch,
                decoded.samples[0]
            ),
            (Some(43), 512, 7, 0.25)
        );
        packet[1] = super::TRACKS as u8;
        assert!(super::decode(&packet, 0).is_none());
        packet[1] = 0;
        packet[10..18].copy_from_slice(&u64::MAX.to_le_bytes());
        assert!(super::decode(&packet, 0).is_none());
    }

    #[test]
    fn validate_packets() {
        let mut p = [0u8; 4106];
        p[0] = 1;
        assert!(super::decode(&p, 0).is_some());
        assert!(super::decode(&p[1..], 0).is_none());
        p[1] = 40; // the master chain's ring
        assert!(super::decode(&p, 0).is_some());
        p[1] = super::RINGS as u8;
        assert!(super::decode(&p, 0).is_none());
        p[1] = 1;
        p[10..14].copy_from_slice(&f32::NAN.to_le_bytes());
        assert!(super::decode(&p, 0).is_none());
    }
}
