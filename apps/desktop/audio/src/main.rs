mod device;
mod mixer;

use mixer::{Block, Command, Pipes, B, RINGS};
use serde_json::json;
use std::{
    io::{self, Read, Write},
    sync::{atomic::Ordering::Relaxed, Arc},
    time::Duration,
};

// u32 little-endian byte length, then a tag and payload. 0 = JSON, 1 = PCM.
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

fn telemetry(p: Arc<Pipes>) {
    let mut last_meter = 0;
    loop {
        if p.failed.load(Relaxed) {
            send_json(json!({"t":"error","message":"Audio output disconnected"}));
            std::process::exit(1)
        }
        if p.mic_failed.swap(false, Relaxed) {
            send_json(json!({"t":"inputError","message":"Microphone disconnected"}));
        }
        if let Some(mut r) = p.reports.pop() {
            while let Some(newer) = p.reports.pop() {
                r = newer;
            }
            send_json(
                json!({"t":"clock","frame":r.frame,"target":r.target,"restart":r.restart,"horizon":r.horizon,"delay":r.delay}),
            );
            if r.frame / 1024 != last_meter {
                last_meter = r.frame / 1024;
                send_json(
                    json!({"t":"meters","frame":r.frame,"peaks":&r.peaks[..],"master":r.master,"starved":&r.starved[..],
                    "callbacks":r.callbacks,"dropped":p.dropped.load(Relaxed),"late":r.late,"onset":r.onset,
                    "margin":r.margin,"maxMicros":r.max_micros,"buffer":r.buffer}),
                );
            }
        }
        while let Some((frame, note, velocity)) = p.midi.pop() {
            send_json(json!({"t":"midi","frame":frame,"note":note,"velocity":velocity}));
        }
        if let Some(block) = p.capture.pop() {
            let mut msg = [0u8; 1 + B * 8];
            msg[0] = 1;
            for (dst, s) in msg[1..].as_chunks_mut::<4>().0.iter_mut().zip(block) {
                dst.copy_from_slice(&s.to_le_bytes());
            }
            send(&msg)
        }
        std::thread::sleep(Duration::from_millis(1));
    }
}

fn decode(data: &[u8], epoch: u64) -> Option<Block> {
    if data.len() != 10 + B * 8 || data[0] != 1 || data[1] as usize >= RINGS {
        return None;
    }
    let at = u64::from_le_bytes(data[2..10].try_into().ok()?);
    if !at.is_multiple_of(512) || at > 9_007_199_254_740_991 {
        return None;
    }
    let mut block = Block {
        track: data[1] as usize,
        at,
        epoch,
        samples: [0.; B * 2],
    };
    for (sample, bytes) in block
        .samples
        .iter_mut()
        .zip(data[10..].as_chunks::<4>().0.iter())
    {
        *sample = f32::from_le_bytes(*bytes);
        if !sample.is_finite() {
            return None;
        }
    }
    Some(block)
}

fn run() -> Result<(), Box<dyn std::error::Error>> {
    let p = Pipes::new();
    let test = std::env::args().nth(1).as_deref() == Some("--test-clock");
    let (_output, driver) = if test {
        device::simulated(p.clone());
        (None, "simulated".to_string())
    } else {
        let (stream, driver) = device::output(p.clone())?;
        (Some(stream), driver)
    };
    send_json(json!({"t":"ready","driver":driver}));
    if !test {
        device::midi(p.clone());
    }
    let reader = p.clone();
    std::thread::spawn(move || telemetry(reader));
    let mut mic = None;
    let mut epoch = 0;
    let mut input = io::stdin().lock();
    let mut data = [0u8; 8192];
    let mut header = [0u8; 4];
    while input.read_exact(&mut header).is_ok() {
        let len = u32::from_le_bytes(header) as usize;
        if !(2..=data.len()).contains(&len) {
            return Err("Bad audio packet size".into());
        }
        input.read_exact(&mut data[..len])?;
        match data[0] {
            1 => {
                let block = decode(&data[..len], epoch).ok_or("Invalid PCM block")?;
                if p.blocks.push(block).is_err() {
                    p.dropped.fetch_add(1, Relaxed);
                }
            }
            0 => {
                let cmd: Command = serde_json::from_slice(&data[1..len])?;
                match cmd {
                    Command::Input { arm } => {
                        if arm && !test && mic.is_none() {
                            match device::input(p.clone()) {
                                Ok(stream) => mic = Some(stream),
                                Err(e) => {
                                    send_json(json!({"t":"input","error":e.to_string()}));
                                    continue;
                                }
                            }
                        }
                        if !arm {
                            mic = None;
                            while p.capture.pop().is_some() {}
                        }
                        send_json(json!({"t":"input","active":mic.is_some()}));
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
                p.commands
                    .push(cmd)
                    .map_err(|_| "Audio control queue overflow")?;
            }
            _ => return Err("Unknown packet type".into()),
        }
    }
    drop(mic);
    Ok(())
}

fn main() {
    if let Err(e) = run() {
        send_json(json!({"t":"error","message":e.to_string()}));
        std::process::exit(1)
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn validate_packets() {
        let mut p = [0u8; 4106];
        p[0] = 1;
        assert!(super::decode(&p, 0).is_some());
        assert!(super::decode(&p[1..], 0).is_none());
        p[1] = 40; // the master chain's ring
        assert!(super::decode(&p, 0).is_some());
        p[1] = 41;
        assert!(super::decode(&p, 0).is_none());
        p[1] = 1;
        p[10..14].copy_from_slice(&f32::NAN.to_le_bytes());
        assert!(super::decode(&p, 0).is_none());
    }
}
