//! A fixed port topology for the real MIDI monitor. The clocks and the held
//! note bookkeeping remain in the monitor, as do the bounded queues.
use super::{midi, Pipes};
use std::{
    cell::Cell,
    sync::{atomic::Ordering::Relaxed, mpsc},
};

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum MidiInputPort {
    Unnamed,
    Unavailable,
    Keyboard,
    Push,
    Busy,
}

pub(super) struct MidiInput;
pub(super) struct MidiInputConnection<T>(T);

impl<T> MidiInputConnection<T> {
    pub fn close(self) -> (MidiInput, T) {
        (MidiInput, self.0)
    }
}

thread_local! { static REQUESTS: Cell<usize> = const { Cell::new(0) }; }

impl MidiInput {
    pub fn new(_name: &str) -> Result<Self, ()> {
        let n = REQUESTS.replace(REQUESTS.get() + 1);
        // The probe succeeds. The first advertised port then disappears
        // before the monitor can acquire a connection for it.
        if n == 1 {
            Err(())
        } else {
            Ok(Self)
        }
    }

    pub fn ports(&self) -> Vec<MidiInputPort> {
        use MidiInputPort::*;
        vec![Unnamed, Unavailable, Keyboard, Push, Busy]
    }

    pub fn port_name(&self, port: &MidiInputPort) -> Result<String, ()> {
        use MidiInputPort::*;
        let name = match port {
            Unnamed => return Err(()),
            Unavailable => "Unavailable",
            Keyboard => "Keyboard",
            Push => "Ableton Push 3 Live Port",
            Busy => "Busy",
        };
        Ok(name.into())
    }

    pub fn connect<T>(
        self,
        port: &MidiInputPort,
        _name: &str,
        mut deliver: impl FnMut(u64, &[u8], &mut T),
        mut state: T,
    ) -> Result<MidiInputConnection<T>, ()> {
        match port {
            MidiInputPort::Keyboard => {
                deliver(0, &[0x90], &mut state);
                deliver(0, &[0xb0, 7, 64], &mut state);
                deliver(0, &[0x90, 128, 1], &mut state);
                deliver(1_000, &[0x91, 60, 110], &mut state);
                deliver(2_000, &[0x81, 60, 60], &mut state);
                deliver(100_000, &[0x90, 65, 92], &mut state);
            }
            MidiInputPort::Push => deliver(40_000, &[0x90, 80, 100], &mut state),
            _ => return Err(()),
        }
        Ok(MidiInputConnection(state))
    }
}

fn handoff(pipes: std::sync::Arc<Pipes>) {
    let (sender, requests) = mpsc::channel();
    sender.send(true).unwrap();
    sender.send(true).unwrap();
    drop(sender);
    midi(pipes, false, move |delay| requests.recv_timeout(delay));
}

#[test]
fn push_handoff_closes_one_held_note_and_keeps_keyboard_clock_and_port() {
    let pipes = Pipes::starting(1024);
    handoff(pipes.clone());
    let notes: Vec<_> = std::iter::from_fn(|| pipes.midi.pop()).collect();
    assert_eq!(
        notes,
        [
            (1024, 60, 110),
            (1072, 60, 0),
            (1024, 65, 92),
            (1024, 80, 100),
            (1024, 80, 0),
        ]
    );
    assert_eq!(pipes.dropped.load(Relaxed), 0);
}

#[test]
fn a_full_midi_queue_counts_each_lost_event_and_the_release() {
    let pipes = Pipes::new();
    for _ in 0..pipes.midi.capacity() {
        pipes.midi.push((0, 0, 0)).unwrap();
    }
    handoff(pipes.clone());
    assert_eq!(pipes.dropped.load(Relaxed), 5);
}

#[test]
fn idle_polls_do_not_duplicate_notes_between_push_handoffs() {
    assert!(super::midi_monitor::midi_ports(None, false).is_empty());
    let pipes = Pipes::new();
    let mut replies = [
        Err(mpsc::RecvTimeoutError::Timeout),
        Ok(true),
        Err(mpsc::RecvTimeoutError::Timeout),
        Ok(false),
        Err(mpsc::RecvTimeoutError::Timeout),
        Err(mpsc::RecvTimeoutError::Disconnected),
    ]
    .into_iter();
    midi(pipes.clone(), false, move |delay| {
        assert_eq!(delay, std::time::Duration::from_secs(2));
        replies.next().unwrap()
    });
    let notes: Vec<_> = std::iter::from_fn(|| pipes.midi.pop()).collect();
    assert_eq!(
        notes,
        [
            (0, 60, 110),
            (48, 60, 0),
            (0, 65, 92),
            (0, 80, 100),
            (0, 80, 0),
            (0, 80, 100),
        ]
    );
}
