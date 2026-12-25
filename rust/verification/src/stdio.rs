use crate::{parse_event, publication, unavailable};
use kehto_nip::{PublicationText, ResolveNappletOptions, resolve_napplet_with_text};
use serde::Serialize;
use serde_json::json;
use std::io::{self, BufRead, Read, Write};

fn send(output: &mut impl Write, value: impl Serialize) -> io::Result<()> {
    serde_json::to_writer(&mut *output, &value)?;
    output.write_all(b"\n")?;
    output.flush()
}

// A response is a little-endian byte count followed by exactly that many
// bytes. Read incrementally so a short write cannot force a huge allocation.
fn read_blob(input: &mut impl BufRead) -> io::Result<Vec<u8>> {
    let mut length = [0; 4];
    input.read_exact(&mut length)?;
    let len = u64::from(u32::from_le_bytes(length));
    let mut bytes = Vec::new();
    if input.take(len).read_to_end(&mut bytes)? as u64 != len {
        return Err(io::Error::from(io::ErrorKind::UnexpectedEof));
    }
    Ok(bytes)
}

/// One publication per invocation. Read a signed event as one JSON line,
/// request each required blob by hash, then return one verdict and exit.
pub fn serve(mut input: impl BufRead, mut output: impl Write) -> io::Result<()> {
    let mut wire = String::new();
    input.read_line(&mut wire)?;
    let result = parse_event(&wire).and_then(|event| {
        let options = ResolveNappletOptions::new(&event, |hash, servers| {
            send(&mut output, json!({ "get": hash, "servers": servers }))
                .and_then(|()| read_blob(&mut input))
                .map_err(|err| unavailable(err.to_string()))
        });
        resolve_napplet_with_text(options, PublicationText::Web)
    });
    match result {
        Ok(verified) => send(&mut output, publication(&verified)),
        Err(err) => send(&mut output, json!({ "error": err.message })),
    }
}
