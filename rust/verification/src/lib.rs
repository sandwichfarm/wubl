//! NIP-5D publication verification. Kehto asks the host for bytes only after
//! authenticating the manifest. Neither adapter fetches files or opens sockets.
use kehto_nip::{NappletResolutionError, NappletResolutionErrorCode, NostrEvent, VerifiedArtifact};
use serde::Serialize;

#[cfg(not(target_arch = "wasm32"))]
mod stdio;
#[cfg(not(target_arch = "wasm32"))]
pub use stdio::serve;
#[cfg(target_arch = "wasm32")]
mod wasm;

fn parse_event(wire: &str) -> Result<NostrEvent, NappletResolutionError> {
    serde_json::from_str(wire).map_err(|_| {
        NappletResolutionError::new(
            NappletResolutionErrorCode::InvalidManifest,
            "the manifest event is malformed",
        )
    })
}

fn unavailable(message: impl Into<String>) -> NappletResolutionError {
    NappletResolutionError::new(NappletResolutionErrorCode::BlobUnavailable, message)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Publication<'a> {
    title: &'a str,
    html: &'a str,
    hash: &'a str,
    d_tag: &'a str,
}

fn publication(verified: &VerifiedArtifact) -> Publication<'_> {
    let title = verified
        .manifest()
        .title
        .as_deref()
        .filter(|s| !s.is_empty())
        .unwrap_or(verified.d_tag());
    Publication {
        title: if title.is_empty() { "device" } else { title },
        html: verified.index_html(),
        hash: verified.artifact_hash(),
        d_tag: verified.d_tag(),
    }
}
