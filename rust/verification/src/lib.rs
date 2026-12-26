//! Authenticate the signed publication before requesting any bytes. The
//! application owns transport. A verdict carries no execution authority.
use kehto_nip::{
    NappletResolutionError as Error, NappletResolutionErrorCode as Code, NostrEvent,
    ResolutionResult, VerifiedArtifact, verify_blob_hash,
};
use serde::Serialize;

#[cfg(not(target_arch = "wasm32"))]
mod stdio;
#[cfg(not(target_arch = "wasm32"))]
pub use stdio::serve;
#[cfg(target_arch = "wasm32")]
mod wasm;

mod selection;
use selection::{Binding, WasmFile, invalid};

fn parse_event(wire: &str) -> ResolutionResult<NostrEvent> {
    let event: NostrEvent =
        serde_json::from_str(wire).map_err(|_| invalid("the manifest event is malformed"))?;
    if !event.verify() {
        return Err(Error::new(
            Code::InvalidSignature,
            "manifest signature is invalid",
        ));
    }
    Ok(event)
}

fn unavailable(message: impl Into<String>) -> Error {
    Error::new(Code::BlobUnavailable, message)
}

// A binary verdict names the checked bytes in the host's private blob map.
// They never pass through a text codec or an array of JSON numbers.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Publication<'a> {
    title: &'a str,
    hash: &'a str,
    d_tag: &'a str,
    event_id: &'a str,
    protocol: &'static str,
    projection: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    version: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    html: Option<&'a str>,
}

fn web_publication(verified: &VerifiedArtifact, flow: bool) -> ResolutionResult<Publication<'_>> {
    let title = verified
        .manifest()
        .title
        .as_deref()
        .filter(|s| !s.is_empty())
        .unwrap_or(verified.d_tag());
    // The historical decoder strips a BOM and replaces invalid UTF-8. FLOW
    // must reproduce the signed bytes when the host re-encodes this string.
    let html = if flow {
        std::str::from_utf8(verified.bytes()).map_err(|_| invalid("FLOW requires valid UTF-8"))?
    } else {
        verified.index_html()
    };
    Ok(Publication {
        title: if title.is_empty() { "device" } else { title },
        hash: verified.artifact_hash(),
        d_tag: verified.d_tag(),
        event_id: &verified.event().id,
        protocol: if flow { "flow" } else { "napplet" },
        projection: "iframe",
        version: flow.then_some(1),
        html: Some(html),
    })
}

impl<'a> WasmFile<'a> {
    fn verify(&self, bytes: &[u8]) -> ResolutionResult<Publication<'a>> {
        if !verify_blob_hash(bytes, self.hash) {
            return Err(Error::new(
                Code::BlobHashMismatch,
                "Wasm file hash mismatch",
            ));
        }
        // ABI and descriptor admission also run in the supervised loader.
        if bytes.len() > 4 * 1024 * 1024 || !bytes.starts_with(b"\0asm\x01\0\0\0") {
            return Err(invalid("expected a bounded core Wasm module"));
        }
        Ok(Publication {
            title: self.title,
            hash: self.hash,
            d_tag: "",
            event_id: self.event_id,
            protocol: "flow",
            projection: "wasm",
            version: Some(1),
            html: None,
        })
    }
}
