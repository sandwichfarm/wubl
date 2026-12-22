//! Native MIDI port discovery, Push handoff and event timing.
#[cfg(test)]
use super::virtual_midi as midir;
use super::{push_port, send_json, Pipes};
#[cfg(target_os = "macos")]
use crate::system;
use std::{
    sync::{atomic::Ordering::Relaxed, mpsc::RecvTimeoutError, Arc},
    time::Duration,
};

pub(super) fn midi_ports(
    input: Option<&midir::MidiInput>,
    reserved: bool,
) -> Vec<(midir::MidiInputPort, String)> {
    let mut ports = Vec::new();
    if let Some(input) = input {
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
    ports
}

fn notes(p: Arc<Pipes>) -> impl FnMut(u64, &[u8], &mut [bool; 128]) {
    // MIDI timestamps have an arbitrary origin per port. Anchor at the first event,
    // and re-anchor after suspend or device-clock drift.
    let mut anchor = None;
    move |stamp, msg, held| {
        if msg.len() != 3 || !matches!(msg[0] & 0xf0, 0x80 | 0x90) || msg[1] >= 128 {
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
    }
}

fn release(pipes: &Pipes, held: [bool; 128]) {
    let now = pipes.frame.load(Relaxed);
    for (note, down) in held.into_iter().enumerate() {
        if down && pipes.midi.push((now, note as u8, 0)).is_err() {
            pipes.dropped.fetch_add(1, Relaxed);
        }
    }
}

pub fn midi(
    pipes: Arc<Pipes>,
    mut reserved: bool,
    mut read: impl FnMut(Duration) -> std::result::Result<bool, RecvTimeoutError> + Send + 'static,
) {
    use midir::{MidiInput, MidiInputConnection, MidiInputPort};
    let _monitor = std::thread::spawn(move || {
        let input = MidiInput::new("wubl").ok();
        let mut open: Vec<(MidiInputPort, String, MidiInputConnection<[bool; 128]>)> = Vec::new();
        let mut reported = None;
        let mut requested = false;
        loop {
            let ports = midi_ports(input.as_ref(), reserved);
            // Keep unrelated ports and their clocks open during a handoff. End any held notes
            // on a released or unplugged port, as their note-offs will no longer reach us.
            for (_, _, connection) in
                open.extract_if(.., |(p, n, _)| !ports.iter().any(|(q, m)| p == q && n == m))
            {
                let (_, held) = connection.close();
                release(&pipes, held);
            }
            for (port, name) in ports {
                if open.iter().any(|(p, _, _)| p == &port) {
                    continue;
                }
                let Ok(conn) = MidiInput::new("wubl") else {
                    continue;
                };
                if let Ok(c) = conn.connect(&port, "wubl notes", notes(pipes.clone()), [false; 128])
                {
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
            requested = match read(Duration::from_secs(2)) {
                Ok(on) => {
                    reserved = on;
                    true
                }
                Err(RecvTimeoutError::Timeout) => false,
                Err(RecvTimeoutError::Disconnected) => return,
            };
        }
    });
    #[cfg(test)]
    _monitor.join().expect("virtual MIDI monitor");
}
