use super::{Code, Error, NostrEvent, ResolutionResult};
use url::Url;

pub(super) fn invalid(message: &'static str) -> Error {
    Error::new(Code::InvalidManifest, message)
}

pub(super) enum Binding<'a> {
    Web { flow: bool },
    Wasm(WasmFile<'a>),
}

pub(super) struct WasmFile<'a> {
    pub event_id: &'a str,
    pub hash: &'a str,
    pub url: &'a String,
    pub title: &'a str,
}

fn unique<'a>(event: &'a NostrEvent, key: &str) -> ResolutionResult<Option<&'a String>> {
    let mut matching = event
        .tags
        .iter()
        .filter(|t| t.first().is_some_and(|k| k == key));
    match (matching.next().map(Vec::as_slice), matching.next()) {
        (None, _) => Ok(None),
        (Some([_, value]), None) if !value.is_empty() => Ok(Some(value)),
        _ => Err(invalid("ambiguous or malformed publication tag")),
    }
}

fn file_url(event: &NostrEvent) -> ResolutionResult<&String> {
    let value = unique(event, "url")?.ok_or_else(|| invalid("missing Wasm URL"))?;
    let parsed = Url::parse(value).map_err(|_| invalid("invalid Wasm URL"))?;
    if parsed.scheme() != "https"
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.fragment().is_some()
        || parsed.as_str() != value
    {
        return Err(invalid("expected a canonical HTTPS Wasm URL"));
    }
    Ok(value)
}

fn file(event: &NostrEvent) -> ResolutionResult<WasmFile<'_>> {
    if event
        .content
        .chars()
        .all(|c| c.is_whitespace() || c == '\u{feff}')
    {
        return Err(invalid("missing Wasm description"));
    }
    let value = |key| unique(event, key).map(|tag| tag.map(String::as_str));
    if value("flow")? != Some("wasm/1") || value("m")? != Some("application/wasm") {
        return Err(invalid("unsupported FLOW file descriptor"));
    }
    let hash = value("x")?.ok_or_else(|| invalid("missing Wasm hash"))?;
    if hash.len() != 64
        || !hash
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    {
        return Err(invalid("invalid Wasm hash"));
    }
    Ok(WasmFile {
        event_id: &event.id,
        hash,
        url: file_url(event)?,
        title: value("title")?.unwrap_or("device"),
    })
}

impl<'a> Binding<'a> {
    pub fn select(event: &'a NostrEvent) -> ResolutionResult<Self> {
        let selector = unique(event, "T")?.map(String::as_str);
        if event.kind == 1063 {
            if selector.is_some() {
                return Err(invalid("a Wasm file cannot select a Web protocol"));
            }
            return file(event).map(Self::Wasm);
        }
        if unique(event, "flow")?.is_some() {
            return Err(invalid("a Web manifest cannot select a Wasm projection"));
        }
        match selector {
            None | Some("napplet") => Ok(Self::Web { flow: false }),
            Some("flow") => {
                // Refuse the historical aggregate form before any blob request.
                unique(event, "x")?.ok_or_else(|| invalid("missing FLOW artifact hash"))?;
                Ok(Self::Web { flow: true })
            }
            _ => Err(invalid("unsupported Web protocol")),
        }
    }
}
