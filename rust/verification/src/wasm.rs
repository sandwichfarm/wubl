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

// A worker must return a plain, cloneable record. All four fields are already
// strings, so construct that record in one call without a dynamic serializer.
#[wasm_bindgen(
    inline_js = "export function fields(title, html, hash, dTag) { return { title, html, hash, dTag }; }"
)]
extern "C" {
    fn fields(title: &str, html: &str, hash: &str, d_tag: &str) -> Verified;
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
    let value = publication(&verified);
    Ok(fields(value.title, value.html, value.hash, value.d_tag))
}
