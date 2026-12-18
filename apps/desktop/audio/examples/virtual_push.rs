//! Two temporary Core MIDI / ALSA sources plus a feedback sink for test/push.mjs.
//! This creates only virtual endpoints. No output is ever opened to a real controller.
#[cfg(unix)]
fn main() -> Result<(), Box<dyn std::error::Error>> {
    use midir::{
        ext::{VirtualInput, VirtualOutput},
        MidiInput, MidiOutput,
    };
    use std::io::{stdin, BufRead};

    let name = std::env::args().nth(1).expect("expected virtual port name");
    let _leds =
        MidiInput::new(&name)?.create_virtual(&name, |_, bytes, _| println!("{bytes:?}"), ())?;
    let mut push = MidiOutput::new(&name)?.create_virtual(&name)?;
    let keys = std::env::args()
        .nth(2)
        .unwrap_or_else(|| format!("wubl keyboard {}", std::process::id()));
    let mut keyboard = MidiOutput::new(&keys)?.create_virtual(&keys)?;
    println!("ready");
    for line in stdin().lock().lines() {
        let (other, message): (bool, Vec<u8>) = serde_json::from_str(&line?)?;
        let output = if other { &mut keyboard } else { &mut push };
        output.send(&message)?;
    }
    Ok(())
}

#[cfg(not(unix))]
fn main() {
    eprintln!("The virtual Push smoke test requires Core MIDI or ALSA sequencer.");
}
