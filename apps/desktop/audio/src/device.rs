use crate::mixer::{Mixer, Pipes, B, RATE};
use cpal::{
    self,
    traits::{DeviceTrait, HostTrait, StreamTrait},
    Device, SampleFormat, Stream, StreamConfig,
};
use std::sync::{atomic::Ordering::Relaxed, Arc};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

pub fn output(pipes: Arc<Pipes>) -> Result<(Stream, String)> {
    let host = cpal::default_host();
    let device = host
        .default_output_device()
        .ok_or("No default audio output")?;
    let format = device.default_output_config()?;
    let config = format.config();
    let driver = format!(
        "{} · {} Hz · {} ch",
        host.id().name(),
        config.sample_rate.0,
        config.channels
    );
    let stream = match format.sample_format() {
        SampleFormat::F32 => play::<f32>(device, config, pipes),
        SampleFormat::I16 => play::<i16>(device, config, pipes),
        SampleFormat::I32 => play::<i32>(device, config, pipes),
        SampleFormat::U16 => play::<u16>(device, config, pipes),
        f => return Err(format!("Unsupported output format {f}").into()),
    }?;
    stream.play()?;
    Ok((stream, driver))
}

fn play<T: cpal::SizedSample + cpal::FromSample<f32>>(
    device: Device,
    config: StreamConfig,
    pipes: Arc<Pipes>,
) -> Result<Stream> {
    let rate = config.sample_rate.0 as u64;
    let channels = config.channels as usize;
    let mut mixer = Mixer::new(pipes.clone());
    Ok(device.build_output_stream(
        &config,
        move |buf: &mut [T], info| {
            let ts = info.timestamp();
            let delay = ts
                .playback
                .duration_since(&ts.callback)
                .map_or(0, |d| (d.as_secs_f64() * RATE as f64).round() as u64);
            mixer.render(buf, channels, rate, delay)
        },
        move |_| pipes.failed.store(true, Relaxed),
        None,
    )?)
}

// Explicit CI driver. It runs the same render path, with no audio endpoint.
pub fn simulated(pipes: Arc<Pipes>) {
    std::thread::spawn(move || {
        let start = std::time::Instant::now();
        let first = pipes.frame.load(Relaxed);
        let mut m = Mixer::new(pipes.clone());
        let mut buf = [0f32; 256];
        loop {
            let at = start
                + std::time::Duration::from_secs_f64(
                    (pipes.frame.load(Relaxed) - first) as f64 / RATE as f64,
                );
            std::thread::sleep(at.saturating_duration_since(std::time::Instant::now()));
            m.render(&mut buf, 2, RATE, 0);
        }
    });
}

pub fn input(pipes: Arc<Pipes>) -> Result<Stream> {
    let device = cpal::default_host()
        .default_input_device()
        .ok_or("No default microphone")?;
    let format = device.default_input_config()?;
    let config = format.config();
    let stream = match format.sample_format() {
        SampleFormat::F32 => capture::<f32>(device, config, pipes),
        SampleFormat::I16 => capture::<i16>(device, config, pipes),
        SampleFormat::I32 => capture::<i32>(device, config, pipes),
        SampleFormat::U16 => capture::<u16>(device, config, pipes),
        f => return Err(format!("Unsupported input format {f}").into()),
    }?;
    stream.play()?;
    Ok(stream)
}

fn capture<T: cpal::SizedSample>(
    device: Device,
    config: StreamConfig,
    pipes: Arc<Pipes>,
) -> Result<Stream>
where
    f32: cpal::FromSample<T>,
{
    let mut block = [0f32; B * 2];
    let mut used = 0;
    let channels = config.channels as usize;
    let rate = config.sample_rate.0 as u64;
    let mut phase = 0;
    let mut prev = [0f32; 2];
    let errors = pipes.clone();
    Ok(device.build_input_stream(
        &config,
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
        move |_| errors.mic_failed.store(true, Relaxed),
        None,
    )?)
}

// MIDI timestamps have an arbitrary origin per port. Anchor at the first event,
// and re-anchor after suspend or device-clock drift.
pub fn midi(pipes: Arc<Pipes>) {
    use midir::MidiInput;
    std::thread::spawn(move || {
        let mut open = Vec::new();
        let mut names = Vec::new();
        loop {
            let Ok(input) = MidiInput::new("Wubl") else {
                return;
            };
            let ports = input.ports();
            let current: Vec<_> = ports
                .iter()
                .map(|p| input.port_name(p).unwrap_or_default())
                .collect();
            if current != names {
                open.clear();
                for port in ports {
                    let Ok(conn) = MidiInput::new("Wubl") else {
                        continue;
                    };
                    let p = pipes.clone();
                    let mut anchor = None;
                    if let Ok(c) = conn.connect(
                        &port,
                        "Wubl notes",
                        move |stamp, msg, _| {
                            if msg.len() != 3 || !matches!(msg[0] & 0xf0, 0x80 | 0x90) {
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
                            if p.midi.push((at, msg[1], velocity)).is_err() {
                                p.dropped.fetch_add(1, Relaxed);
                            }
                        },
                        (),
                    ) {
                        open.push(c)
                    }
                }
                names = current;
                crate::send_json(serde_json::json!({"t":"ports","count":open.len()}));
            }
            std::thread::sleep(std::time::Duration::from_secs(2));
        }
    });
}
