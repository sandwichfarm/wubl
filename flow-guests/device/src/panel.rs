//! The module declares editor content. This package supplies the Wubl handshake.
use crate::{Module, Param, controls::strings};
use flow_guest::{Value, map};

pub struct Page(pub &'static str, pub &'static [&'static str]);

#[derive(Default)]
pub struct Panel {
    pub pages: &'static [Page],
    pub color: Option<&'static str>,
    pub note_fx: Vec<Param>,
    pub surface: Option<[u32; 2]>,
    pub latency: Option<u32>,
}

pub(crate) fn hello<D: Module>(params: Vec<Value>) -> Value {
    let panel = D::panel();
    let pages: Vec<_> = panel
        .pages
        .iter()
        .map(|Page(name, ids)| map! { "name" => *name, "params" => strings(ids) })
        .collect();
    let mut fields = vec![
        ("type".into(), "hello".into()),
        ("transport".into(), "flow".into()),
        ("protocol".into(), "0.6.0".into()),
        ("params".into(), params.into()),
        ("pages".into(), pages.into()),
        ("encodings".into(), strings(&["f32"])),
    ];
    fields.extend(panel.color.map(|color| ("color".into(), color.into())));
    fields.extend(
        panel
            .surface
            .map(|[w, h]| ("surface".into(), map! { "w" => w, "h" => h })),
    );
    fields.extend(panel.latency.map(|delay| ("latency".into(), delay.into())));
    if D::OFFLINE_SPANS {
        fields.push(("offlineSpans".into(), true.into()));
    }
    if !panel.note_fx.is_empty() {
        let effects = panel.note_fx.into_iter().map(|mut p| p.take_description());
        fields.push(("noteFx".into(), Value::Array(effects.collect())));
    }
    Value::Map(fields)
}
