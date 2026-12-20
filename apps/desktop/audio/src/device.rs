//! The sound devices: which there are, the output the mixer plays to (and keeps playing to when devices come, go or
//! change format) and the input.
use crate::{
    mixer::{Mixer, Pipes, B, RATE},
    send_json, system,
};
use cpal::{
    traits::{DeviceTrait, HostTrait, StreamTrait},
    BufferSize, Device, Error, ErrorKind, InterfaceType, SampleFormat, Stream, StreamConfig,
    SupportedBufferSize,
};
use serde::Serialize;
use std::{
    sync::{
        atomic::{AtomicU8, Ordering::Relaxed},
        mpsc::{Receiver, RecvTimeoutError},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

/// How often the output is looked at: its stream, its format, the system volume.
const POLL: Duration = Duration::from_millis(250);
/// A stream whose clock stood still this long is opened again (the desktop app restarts the process after 4 s).
const STALL: Duration = Duration::from_secs(2);
/// With no device at all the clock runs on in silence, and a device is looked for this often.
const RETRY: Duration = Duration::from_secs(1);

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Found {
    pub id: String,
    pub name: String,
    pub bluetooth: bool,
    pub default: bool,
}

#[derive(Serialize, Debug)]
pub struct Devices {
    pub outputs: Vec<Found>,
    pub inputs: Vec<Found>,
}

/// The id the studio keeps. The system's own id can hold a hardware address (a Bluetooth headset's is its MAC), and
/// this one ends up in settings files and in what an agent reads: a hash says which device just as well (FNV-1a).
fn public_id(raw: &str) -> String {
    let hash = raw.bytes().fold(0xcbf2_9ce4_8422_2325u64, |h, b| {
        (h ^ b as u64).wrapping_mul(0x0100_0000_01b3)
    });
    format!("dev-{hash:016x}")
}
fn id_of(device: &Device) -> Option<String> {
    device.id().ok().map(|id| public_id(id.id()))
}
fn describe(device: &Device) -> (String, bool) {
    let bluetooth = device.id().is_ok_and(|id| system::bluetooth(id.id()));
    device.description().map_or_else(
        |_| ("Unknown device".into(), bluetooth),
        |d| {
            (
                d.name().to_string(),
                bluetooth || d.interface_type() == InterfaceType::Bluetooth,
            )
        },
    )
}

pub fn list(test: bool) -> Devices {
    if test {
        return simulated_devices();
    }
    let host = cpal::default_host();
    let found = |devices: Vec<Device>, default: Option<Device>| {
        let default = default.as_ref().and_then(id_of);
        let mut list: Vec<Found> = Vec::new();
        for device in devices {
            let Some(id) = id_of(&device) else { continue };
            if list.iter().any(|f| f.id == id) {
                continue;
            }
            let (name, bluetooth) = describe(&device);
            list.push(Found {
                default: default.as_ref() == Some(&id),
                id,
                name,
                bluetooth,
            });
        }
        list
    };
    Devices {
        outputs: found(
            host.output_devices()
                .map(Iterator::collect)
                .unwrap_or_default(),
            host.default_output_device(),
        ),
        inputs: found(
            host.input_devices()
                .map(Iterator::collect)
                .unwrap_or_default(),
            host.default_input_device(),
        ),
    }
}

/// --test-clock: devices with no hardware behind them, so CI can pick, miss and mute one.
fn simulated_devices() -> Devices {
    let dev = |id: &str, name: &str, bluetooth, default| Found {
        id: id.into(),
        name: name.into(),
        bluetooth,
        default,
    };
    Devices {
        outputs: vec![
            dev("sim-speakers", "Simulated Speakers", false, true),
            dev("sim-headset", "Simulated Headset", true, false),
            dev("sim-muted", "Simulated Muted Speakers", false, false),
        ],
        inputs: vec![
            dev("sim-mic", "Simulated Microphone", false, true),
            dev("sim-headset-mic", "Simulated Headset", true, false),
        ],
    }
}

/// Where the sound goes now, as the studio shows it.
#[derive(Serialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    /// None: there is no output, and the clock runs on in silence.
    id: Option<String>,
    name: String,
    rate: u32,
    channels: u16,
    bluetooth: bool,
    /// The chosen device is not there (or would not open): this is the system default instead.
    missing: bool,
    /// The system's mute and volume (0..1) of this device, where it says (macOS).
    muted: Option<bool>,
    volume: Option<f32>,
    /// An app that captures other apps' sound is running: it can take wubl's away from this device (macOS).
    capture: Option<String>,
    error: Option<String>,
}

struct Opened {
    stream: Option<Stream>,
    /// Set by the stream's error callback. Each stream has its own, so a late report never hits the next one.
    trouble: Arc<AtomicU8>,
    info: Info,
    raw: Option<String>,
}

const FINE: u8 = 0;
const REOPEN: u8 = 1;
const GONE: u8 = 2;

/// What an error report means for a stream. An overrun or a reroute the backend already handled is not a failure.
fn trouble(e: &Error) -> u8 {
    match e.kind() {
        ErrorKind::Xrun | ErrorKind::RealtimeDenied | ErrorKind::DeviceChanged => FINE,
        ErrorKind::DeviceNotAvailable | ErrorKind::PermissionDenied => GONE,
        _ => REOPEN,
    }
}
fn report(flag: &Arc<AtomicU8>) -> impl FnMut(Error) + Send + 'static {
    let flag = flag.clone();
    move |e| {
        flag.fetch_max(trouble(&e), Relaxed);
    }
}

fn find(want: &str, output: bool) -> Option<Device> {
    let host = cpal::default_host();
    let mut all = host.devices().ok()?;
    all.find(|d| {
        id_of(d).as_deref() == Some(want)
            && if output {
                d.supports_output()
            } else {
                d.supports_input()
            }
    })
}

fn preferred_buffer(requested: Option<u32>, supported: &SupportedBufferSize) -> BufferSize {
    match (requested, supported) {
        (Some(frames), SupportedBufferSize::Range { min, max })
            if (*min..=*max).contains(&frames) =>
        {
            BufferSize::Fixed(frames)
        }
        _ => BufferSize::Default,
    }
}

fn open_with_buffer<T>(
    requested: BufferSize,
    mut open: impl FnMut(BufferSize) -> Result<T>,
) -> Result<T> {
    if requested != BufferSize::Default {
        if let Ok(stream) = open(requested) {
            return Ok(stream);
        }
    }
    open(BufferSize::Default)
}

fn open_device(
    device: &Device,
    mixer: &Arc<Mutex<Mixer>>,
    requested_buffer: Option<u32>,
) -> Result<Opened> {
    let format = device.default_output_config()?;
    let mut config = format.config();
    let (stream, trouble) = open_with_buffer(
        preferred_buffer(requested_buffer, format.buffer_size()),
        |buffer_size| {
            config.buffer_size = buffer_size;
            let trouble = Arc::new(AtomicU8::new(FINE));
            let stream = match format.sample_format() {
                SampleFormat::F32 => play::<f32>(device, config, mixer, &trouble),
                SampleFormat::I16 => play::<i16>(device, config, mixer, &trouble),
                SampleFormat::I24 => play::<cpal::I24>(device, config, mixer, &trouble),
                SampleFormat::I32 => play::<i32>(device, config, mixer, &trouble),
                SampleFormat::U16 => play::<u16>(device, config, mixer, &trouble),
                f => return Err(format!("Unsupported output format {f}").into()),
            }?;
            stream.play()?;
            Ok((stream, trouble))
        },
    )?;
    let (name, bluetooth) = describe(device);
    Ok(Opened {
        stream: Some(stream),
        trouble,
        raw: device.id().ok().map(|id| id.id().to_string()),
        info: Info {
            id: id_of(device),
            name,
            rate: config.sample_rate,
            channels: config.channels,
            bluetooth,
            ..Default::default()
        },
    })
}

/// The chosen device; else the system default, saying so; else silence, saying why.
fn open(
    want: Option<&str>,
    test: bool,
    mixer: &Arc<Mutex<Mixer>>,
    requested_buffer: Option<u32>,
) -> Opened {
    if test {
        return open_simulated(want);
    }
    let mut why = None;
    if let Some(device) = want.and_then(|id| find(id, true)) {
        match open_device(&device, mixer, requested_buffer) {
            Ok(opened) => return opened,
            Err(e) => why = Some(e.to_string()),
        }
    }
    let opened = match cpal::default_host().default_output_device() {
        Some(device) => open_device(&device, mixer, requested_buffer).map_err(|e| e.to_string()),
        None => Err("No default audio output".to_string()),
    };
    let mut opened = opened.unwrap_or_else(|e| {
        why = Some(e);
        silent()
    });
    opened.info.missing = want.is_some();
    opened.info.error = why;
    opened
}
fn silent() -> Opened {
    Opened {
        stream: None,
        trouble: Arc::new(AtomicU8::new(FINE)),
        raw: None,
        info: Info::default(),
    }
}
fn open_simulated(want: Option<&str>) -> Opened {
    let devices = simulated_devices().outputs;
    let chosen = want.and_then(|id| devices.iter().find(|d| d.id == id));
    let device = chosen.unwrap_or(&devices[0]);
    let muted = device.id == "sim-muted";
    Opened {
        info: Info {
            id: Some(device.id.clone()),
            name: device.name.clone(),
            rate: if device.bluetooth { 44_100 } else { 48_000 },
            channels: 2,
            bluetooth: device.bluetooth,
            missing: want.is_some() && chosen.is_none(),
            muted: Some(muted),
            volume: Some(0.5),
            capture: muted.then(|| "Simulated Capture".into()),
            ..Default::default()
        },
        ..silent()
    }
}

fn play<T: cpal::SizedSample + cpal::FromSample<f32>>(
    device: &Device,
    config: StreamConfig,
    mixer: &Arc<Mutex<Mixer>>,
    trouble: &Arc<AtomicU8>,
) -> Result<Stream> {
    let rate = config.sample_rate as u64;
    let channels = config.channels as usize;
    let mixer = mixer.clone();
    Ok(device.build_output_stream(
        config,
        move |buf: &mut [T], info| {
            let start = Instant::now();
            let ts = info.timestamp();
            let delay = ts.playback.duration_since(ts.callback).as_secs_f64() * RATE as f64;
            // Only one stream exists at a time, so the lock is free; if it ever is not, this callback is silent
            // rather than late.
            match mixer.try_lock() {
                Ok(mut m) => m.render_callback(buf, channels, rate, delay.round() as u64, start),
                Err(_) => buf.fill(T::EQUILIBRIUM),
            }
        },
        report(trouble),
        None,
    )?)
}

/// What the system says about the device that plays: its volume, its mute, and an app that may hold its sound.
fn watch_system(opened: &mut Opened) {
    if let (Some(_), Some(raw)) = (&opened.stream, &opened.raw) {
        let level = system::level(raw);
        opened.info.muted = level.muted;
        opened.info.volume = level.volume;
        opened.info.capture = system::capture();
    }
}

/// True when the stream no longer fits its device: the default is another device now or has another format (a headset
/// between music and phone quality), or the chosen device came back. `None` while that cannot be told cheaply.
#[cfg(not(target_os = "linux"))]
fn outdated(opened: &Opened, want: Option<&str>) -> bool {
    if want.is_some() && !opened.info.missing {
        return false; // its own stream reports when the chosen device changes or goes
    }
    if let Some(id) = want {
        if opened.info.error.is_none() && find(id, true).is_some() {
            return true;
        }
    }
    let Some(device) = cpal::default_host().default_output_device() else {
        return false;
    };
    let Ok(format) = device.default_output_config() else {
        return false;
    };
    id_of(&device) != opened.info.id
        || format.sample_rate() != opened.info.rate
        || format.channels() != opened.info.channels
}
// ALSA finds devices by opening them, which disturbs the one that plays, and its "default" already follows the system.
#[cfg(target_os = "linux")]
fn outdated(_: &Opened, _: Option<&str>) -> bool {
    false
}

/// What the person asks of the output.
pub enum Ask {
    /// Play to this device (None: the system default).
    Play(Option<String>),
    Unmute,
}

fn silent_callback_frames(test: bool, sync_buffer: Option<u32>) -> usize {
    // The requested buffer is supplied only by the enabled sync DSP path.
    if test && sync_buffer == Some(256) {
        256
    } else {
        128
    }
}

/// The output's own thread. It opens, owns and drops the stream (opening can block for seconds when a Bluetooth
/// device wakes up) and opens it again whenever the sound would otherwise stop or go to the wrong place. The mixer
/// outlives every stream, so the gains, the queued blocks and the clock carry on.
pub fn output(
    p: Arc<Pipes>,
    mut want: Option<String>,
    test: bool,
    requested_buffer: Option<u32>,
    requests: Receiver<Ask>,
) {
    let mixer = Arc::new(Mutex::new(Mixer::new(p.clone())));
    let silent_frames = silent_callback_frames(test, requested_buffer);
    let mut silent = [0f32; B];
    let mut ready = false;
    loop {
        let mut opened = open(want.as_deref(), test, &mixer, requested_buffer);
        watch_system(&mut opened);
        if !ready {
            ready = true;
            let driver = if test {
                "simulated".to_string()
            } else if opened.stream.is_some() {
                cpal::default_host().id().name().to_string()
            } else {
                "none".to_string()
            };
            send_json(serde_json::json!({"t":"ready","driver":driver}));
        }
        let mut said = opened.info.clone();
        send_json(serde_json::json!({"t":"output","output":said}));

        let began = Instant::now();
        let first = p.frame.load(Relaxed);
        let mut moved = (first, Instant::now());
        let mut polled = Instant::now();
        let mut unfit = 0;
        loop {
            let wait = if opened.stream.is_some() {
                POLL
            } else {
                // No device: the same render path, paced by this thread.
                mixer.lock().unwrap_or_else(|e| e.into_inner()).render(
                    &mut silent[..silent_frames * 2],
                    2,
                    RATE,
                    0,
                );
                let done = (p.frame.load(Relaxed) - first) as f64 / RATE as f64;
                (began + Duration::from_secs_f64(done)).saturating_duration_since(Instant::now())
            };
            match requests.recv_timeout(wait) {
                Ok(Ask::Play(id)) => {
                    want = id;
                    break;
                }
                Ok(Ask::Unmute) => {
                    if test {
                        opened.info.muted = Some(false);
                        opened.info.capture = None;
                        send_json(serde_json::json!({"t":"output","output":opened.info}));
                    } else if let Some(raw) = &opened.raw {
                        system::unmute(raw);
                    }
                }
                Err(RecvTimeoutError::Disconnected) => return,
                Err(RecvTimeoutError::Timeout) => {}
            }
            if test {
                continue;
            }
            if opened.stream.is_none() {
                // Try again only when there is something to open: opening is not cheap.
                if polled.elapsed() >= RETRY {
                    polled = Instant::now();
                    if cpal::default_host().default_output_device().is_some() {
                        break;
                    }
                }
                continue;
            }
            if opened.trouble.load(Relaxed) != FINE {
                break;
            }
            let frame = p.frame.load(Relaxed);
            if frame != moved.0 {
                moved = (frame, Instant::now());
            } else if moved.1.elapsed() >= STALL {
                eprintln!("the output stopped asking for sound: opening it again");
                break;
            }
            // Twice in a row: a device that is switching passes through formats it does not keep.
            unfit = if outdated(&opened, want.as_deref()) {
                unfit + 1
            } else {
                0
            };
            if unfit >= 2 {
                break;
            }
            watch_system(&mut opened);
            if opened.info != said {
                said = opened.info.clone();
                send_json(serde_json::json!({"t":"output","output":said}));
            }
        }
    }
}

/// An open input, and whether it is still good.
pub struct Input {
    _stream: Stream,
    trouble: Arc<AtomicU8>,
}
impl Input {
    /// Its device changed under it (a new sample rate): open it again.
    pub fn stale(&self) -> bool {
        self.trouble.load(Relaxed) == REOPEN
    }
    pub fn gone(&self) -> bool {
        self.trouble.load(Relaxed) == GONE
    }
}

pub fn input(pipes: Arc<Pipes>, want: Option<&str>) -> Result<Input> {
    let device = match want {
        Some(id) => find(id, false).ok_or("The chosen input is not connected")?,
        None => cpal::default_host()
            .default_input_device()
            .ok_or("No default microphone")?,
    };
    let format = device.default_input_config()?;
    let config = format.config();
    let trouble = Arc::new(AtomicU8::new(FINE));
    let stream = match format.sample_format() {
        SampleFormat::F32 => capture::<f32>(&device, config, pipes, &trouble),
        SampleFormat::I16 => capture::<i16>(&device, config, pipes, &trouble),
        SampleFormat::I24 => capture::<cpal::I24>(&device, config, pipes, &trouble),
        SampleFormat::I32 => capture::<i32>(&device, config, pipes, &trouble),
        SampleFormat::U16 => capture::<u16>(&device, config, pipes, &trouble),
        f => return Err(format!("Unsupported input format {f}").into()),
    }?;
    stream.play()?;
    Ok(Input {
        _stream: stream,
        trouble,
    })
}

fn capture<T: cpal::SizedSample>(
    device: &Device,
    config: StreamConfig,
    pipes: Arc<Pipes>,
    trouble: &Arc<AtomicU8>,
) -> Result<Stream>
where
    f32: cpal::FromSample<T>,
{
    let mut block = [0f32; B * 2];
    let mut used = 0;
    let channels = config.channels as usize;
    let rate = config.sample_rate as u64;
    let mut phase = 0;
    let mut prev = [0f32; 2];
    Ok(device.build_input_stream(
        config,
        move |buf: &[T], _| {
            for frame in buf.chunks_exact(channels) {
                let next = [
                    frame[0].to_sample::<f32>(),
                    frame[1 % channels].to_sample::<f32>(),
                ];
                phase += RATE;
                while phase >= rate {
                    phase -= rate;
                    let x = phase as f32 / RATE as f32;
                    for i in 0..2 {
                        block[used + i] = next[i] + (prev[i] - next[i]) * x;
                    }
                    used += 2;
                    if used == B * 2 {
                        if pipes.capture.force_push(block).is_some() {
                            pipes.dropped.fetch_add(1, Relaxed);
                        }
                        used = 0;
                    }
                }
                prev = next;
            }
        },
        report(trouble),
        None,
    )?)
}

// Match studio Push discovery across Core MIDI, ALSA and WinMM. Push 3's
// third cable is the external MIDI port and stays on the native keyboard path.
fn push_port(name: &str) -> bool {
    let name = name.trim().to_ascii_lowercase();
    if name
        .rsplit_once(':')
        .is_some_and(|(prefix, port)| port == "2" && prefix.ends_with(|c: char| c.is_ascii_digit()))
    {
        return false;
    }
    // WinMM can append a device ordinal to "MIDIIN2 (Ableton Push)".
    let name = name
        .rsplit_once(')')
        .filter(|(_, tail)| tail.trim_start().bytes().all(|c| c.is_ascii_digit()))
        .map_or(name.as_str(), |(prefix, _)| prefix);
    let name = name
        .rsplit_once(char::is_whitespace)
        .filter(|(_, tail)| {
            tail.split_once(':').is_some_and(|(id, port)| {
                !id.is_empty()
                    && id.bytes().all(|c| c.is_ascii_digit())
                    && matches!(port, "0" | "1")
            })
        })
        .map_or(name, |(prefix, _)| prefix);
    let mut parts = name
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|s| !s.is_empty());
    let named = parts.clone().any(|p| matches!(p, "live" | "user"));
    let mut cable = false;
    for token in parts.clone() {
        if matches!(
            token,
            "external" | "xport" | "midiin3" | "midiout3" | "midi3"
        ) || (!named && (token == "port3" || (cable && token == "3")))
        {
            return false;
        }
        cable = matches!(token, "midi" | "port");
    }
    let mut previous = None;
    while let Some(part) = parts.next() {
        if !matches!(part, "push" | "push1" | "push2" | "push3") {
            previous = Some(part);
            continue;
        }
        if !matches!(previous, None | Some("ableton" | "akai")) {
            return false;
        }
        let next = parts.next().unwrap_or("");
        if part == "push"
            && next.starts_with(|c: char| c.is_ascii_digit())
            && !matches!(next, "1" | "2" | "3")
        {
            return false;
        }
        return previous.is_some()
            || part != "push"
            || matches!(
                next,
                "" | "1" | "2" | "3" | "live" | "user" | "midi" | "port"
            );
    }
    false
}

pub fn midi(pipes: Arc<Pipes>, mut reserved: bool, requests: Receiver<bool>) {
    use midir::{MidiInput, MidiInputConnection, MidiInputPort};
    std::thread::spawn(move || {
        let input = MidiInput::new("wubl").ok();
        let mut open: Vec<(MidiInputPort, String, MidiInputConnection<[bool; 128]>)> = Vec::new();
        let mut reported = None;
        let mut requested = false;
        loop {
            let mut ports = Vec::new();
            if let Some(input) = &input {
                #[cfg(target_os = "macos")]
                system::poll_midi();
                for port in input.ports() {
                    let Ok(name) = input.port_name(&port) else {
                        continue;
                    };
                    if !reserved || !push_port(&name) {
                        ports.push((port, name));
                    }
                }
            }
            // Keep unrelated ports and their clocks open during a handoff. End any held notes
            // on a released or unplugged port, as their note-offs will no longer reach us.
            for (_, _, connection) in
                open.extract_if(.., |(p, n, _)| !ports.iter().any(|(q, m)| p == q && n == m))
            {
                let (_, held) = connection.close();
                let now = pipes.frame.load(Relaxed);
                for (note, down) in held.into_iter().enumerate() {
                    if down && pipes.midi.push((now, note as u8, 0)).is_err() {
                        pipes.dropped.fetch_add(1, Relaxed);
                    }
                }
            }
            for (port, name) in ports {
                if open.iter().any(|(p, _, _)| p == &port) {
                    continue;
                }
                let Ok(conn) = MidiInput::new("wubl") else {
                    continue;
                };
                let p = pipes.clone();
                // MIDI timestamps have an arbitrary origin per port. Anchor at the first event,
                // and re-anchor after suspend or device-clock drift.
                let mut anchor = None;
                if let Ok(c) = conn.connect(
                    &port,
                    "wubl notes",
                    move |stamp, msg, held| {
                        if msg.len() != 3 || !matches!(msg[0] & 0xf0, 0x80 | 0x90) || msg[1] >= 128
                        {
                            return;
                        }
                        let now = p.frame.load(Relaxed);
                        let (time, frame) = *anchor.get_or_insert((stamp, now));
                        let mut at = frame + stamp.saturating_sub(time) * 48 / 1000;
                        if at.abs_diff(now) > 1024 {
                            anchor = Some((stamp, now));
                            at = now;
                        }
                        let velocity = if msg[0] & 0xf0 == 0x80 { 0 } else { msg[2] };
                        held[msg[1] as usize] = velocity != 0;
                        if p.midi.push((at, msg[1], velocity)).is_err() {
                            p.dropped.fetch_add(1, Relaxed);
                        }
                    },
                    [false; 128],
                ) {
                    open.push((port, name, c))
                }
            }
            if reported != Some(open.len()) {
                send_json(serde_json::json!({"t":"ports","count":open.len()}));
                reported = Some(open.len());
            }
            if requested {
                // WinMM can open a port exclusively. Web MIDI may start only after we close it.
                send_json(serde_json::json!({"t":"reservePush","on":reserved}));
            }
            requested = match requests.recv_timeout(Duration::from_secs(2)) {
                Ok(on) => {
                    reserved = on;
                    true
                }
                Err(RecvTimeoutError::Timeout) => false,
                Err(RecvTimeoutError::Disconnected) => return,
            };
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fixed_buffer_is_optional_and_retries_the_default_if_refused() {
        let supported = SupportedBufferSize::Range { min: 128, max: 512 };
        assert_eq!(preferred_buffer(None, &supported), BufferSize::Default);
        assert_eq!(
            preferred_buffer(Some(128), &supported),
            BufferSize::Fixed(128)
        );
        assert_eq!(
            preferred_buffer(Some(256), &supported),
            BufferSize::Fixed(256)
        );
        assert_eq!(preferred_buffer(Some(64), &supported), BufferSize::Default);
        assert_eq!(
            preferred_buffer(Some(128), &SupportedBufferSize::Unknown),
            BufferSize::Default
        );
        let mut attempted = Vec::new();
        let opened = open_with_buffer(BufferSize::Fixed(128), |size| {
            attempted.push(size);
            if size == BufferSize::Default {
                Ok(size)
            } else {
                Err("fixed buffer refused".into())
            }
        })
        .unwrap();
        assert_eq!(opened, BufferSize::Default);
        assert_eq!(attempted, [BufferSize::Fixed(128), BufferSize::Default]);
        assert_eq!(
            open_with_buffer(BufferSize::Fixed(256), Ok).unwrap(),
            BufferSize::Fixed(256)
        );
    }

    #[test]
    fn the_test_clock_only_uses_256_frames_when_sync_requests_it() {
        let enabled = cfg!(feature = "wasm-dsp");
        for (test, sync_dsp, setting, expected) in [
            (true, false, Some("256"), 128),
            (true, true, None, 128),
            (true, true, Some("128"), 128),
            (true, true, Some("256"), if enabled { 256 } else { 128 }),
            (true, true, Some("512"), 128),
            (false, true, Some("256"), 128),
        ] {
            let request = crate::dsp_buffer(sync_dsp, setting);
            let frames = silent_callback_frames(test, request);
            assert_eq!(frames, expected);
            let p = Pipes::new();
            let mut mixer = Mixer::new(p.clone());
            let mut output = [0.0f32; B];
            for _ in 0..B / frames {
                mixer.render(&mut output[..frames * 2], 2, RATE, 0);
            }
            let report = p.reports.pop().unwrap();
            assert_eq!(report.frame, B as u64);
            assert_eq!(report.buffer, expected);
            assert_eq!(report.callbacks, (B / expected) as u64);
            assert_eq!(report.callback_rate, RATE);
        }
    }

    #[test]
    fn clock_and_telemetry_follow_the_actual_buffer_size() {
        let p = Pipes::new();
        let mut mixer = Mixer::new(p.clone());
        // A backend can vary callback length even with a fixed size request.
        for size in [256, 173, 129] {
            mixer.render(&mut [0f32; 512][..size * 2], 2, RATE, 0);
        }
        let report = p.reports.pop().unwrap();
        assert_eq!(report.frame, 558);
        assert_eq!(report.buffer, 129);
        assert_eq!(report.callbacks, 3);
        assert_eq!(report.callback_rate, RATE);
    }

    #[test]
    fn push_ports_are_model_specific() {
        for name in [
            "Ableton Push Live Port",
            "AKAI Push User Port",
            "Push",
            "Push1",
            "Push 2",
            "Push 1 MIDI 2",
            "MIDIIN2 (Ableton Push) 4",
            "MIDIIN2 (Ableton Push 2) 4",
            "Ableton Push 2 Live Port",
            "Ableton Push 2 User Port",
            "Ableton Push 2 28:0",
            "Ableton Push 28:1",
            "Ableton Push 2:Ableton Push 2 MIDI 1 24:0",
            "Ableton Push 3",
            "Push3",
            "Ableton Push 3 User Port 3",
            "MIDIIN2 (Ableton Push 3 MIDI)",
            "Ableton AG - Ableton Push 3 - User Port",
            "Ableton Push 3:Ableton Push 3 MIDI 2 24:1",
        ] {
            assert!(push_port(name), "{name}");
        }
        for name in [
            "",
            "Other Push",
            "Push3 Port3",
            "Push Button",
            "Pusher",
            "Launchpad",
            "Ableton Push 3 External Port",
            "Ableton Push 3 xPort",
            "Push3 MIDI 3",
            "Push 3 Port 3",
            "MIDIIN3 (Ableton Push 3 MIDI) 2",
            "Ableton Push 3:Ableton Push 3 MIDI 3 24:2",
            "Ableton Push 3 24:2",
            "Push 20",
            "MIDIIN2 (Ableton Push 4)",
        ] {
            assert!(!push_port(name), "{name}");
        }
    }

    #[test]
    fn an_overrun_or_a_reroute_is_not_a_failure() {
        for kind in [
            ErrorKind::Xrun,
            ErrorKind::RealtimeDenied,
            ErrorKind::DeviceChanged,
        ] {
            assert_eq!(trouble(&kind.into()), FINE);
        }
        assert_eq!(trouble(&ErrorKind::StreamInvalidated.into()), REOPEN);
        assert_eq!(trouble(&ErrorKind::BackendError.into()), REOPEN);
        assert_eq!(trouble(&ErrorKind::DeviceNotAvailable.into()), GONE);
    }
    #[test]
    fn ids_are_stable_and_hide_the_address() {
        let id = public_id("00-11-22-33-44-55:output");
        assert_eq!(id, public_id("00-11-22-33-44-55:output"));
        assert_ne!(id, public_id("00-11-22-33-44-55:input"));
        assert_eq!(id.len(), 20);
        assert!(!id.contains("00-11"));
    }
    #[test]
    fn a_missing_choice_falls_back_and_says_so() {
        let info = open_simulated(Some("sim-headset")).info;
        assert_eq!(info.name, "Simulated Headset");
        assert!(!info.missing);
        let info = open_simulated(Some("unplugged")).info;
        assert_eq!(info.name, "Simulated Speakers");
        assert!(info.missing);
        assert!(!open_simulated(None).info.missing);
    }
}
