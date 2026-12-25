use crate::{Binding, parse_event, unavailable, web_publication};
use js_sys::{Array, Uint8Array};
use kehto_nip::{
    PublicationText, ResolutionResult, ResolveNappletOptions, resolve_napplet_async_with_text,
};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
extern "C" {
    #[wasm_bindgen(typescript_type = "(hash: string, servers: string[]) => Promise<Uint8Array>")]
    pub type GetBlob;
    #[wasm_bindgen(method, catch, js_name = call)]
    async fn request(
        this: &GetBlob,
        context: &JsValue,
        hash: &str,
        servers: &Array,
    ) -> Result<Uint8Array, JsValue>;
}

async fn read(fetch: &GetBlob, hash: &str, servers: &[String]) -> ResolutionResult<Vec<u8>> {
    let hints = servers.iter().map(JsValue::from).collect();
    fetch
        .request(&JsValue::UNDEFINED, hash, &hints)
        .await
        .map(|bytes| bytes.to_vec())
        .map_err(|err| {
            unavailable(
                js_sys::Error::from(err)
                    .message()
                    .as_string()
                    .unwrap_or_default(),
            )
        })
}

#[wasm_bindgen(js_name = verifyPublication)]
pub async fn verify_publication(wire: &str, fetch: &GetBlob) -> Result<String, JsError> {
    let event = parse_event(wire)?;
    let verified;
    let publication = match Binding::select(&event)? {
        Binding::Web { flow } => {
            let options = ResolveNappletOptions::new_async(&event, async |hash, servers| {
                read(fetch, hash, servers).await
            });
            verified = resolve_napplet_async_with_text(options, PublicationText::Web).await?;
            web_publication(&verified, flow)?
        }
        Binding::Wasm(file) => {
            let bytes = read(fetch, file.hash, std::slice::from_ref(file.url)).await?;
            file.verify(&bytes)?
        }
    };
    Ok(serde_json::to_string(&publication)?)
}
