use crate::{parse_event, publication, unavailable};
use js_sys::{Array, Uint8Array};
use kehto_nip::{PublicationText, ResolveNappletOptions, resolve_napplet_async_with_text};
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

    #[wasm_bindgen(typescript_type = "{ title: string; hash: string; dTag: string; html: string }")]
    pub type Verified;
}

#[wasm_bindgen(js_name = verifyPublication)]
pub async fn verify_publication(wire: &str, fetch: &GetBlob) -> Result<Verified, JsError> {
    let event = parse_event(wire)?;
    let options = ResolveNappletOptions::new_async(&event, async |hash, servers| {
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
    });
    let verified = resolve_napplet_async_with_text(options, PublicationText::Web).await?;
    Ok(serde_wasm_bindgen::to_value(&publication(&verified))?.unchecked_into())
}
