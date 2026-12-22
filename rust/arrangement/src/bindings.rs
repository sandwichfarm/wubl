//! Calls back only for host-owned ids, inline clips and saved projects.
use crate::{
    Value, check_arrangement, encode_lane, normalize_context, normalize_lane, normalize_objective,
};
use js_sys::Function;
use wasm_bindgen::prelude::*;

fn call(f: &Function, arg: &Value) -> Value {
    f.call1(&Value::UNDEFINED, arg).unwrap_throw()
}

fn snapshot(f: &Function) -> impl FnMut(&Value) -> Option<Value> + '_ {
    move |v| {
        let project = call(f, v);
        project.is_truthy().then_some(project)
    }
}

#[wasm_bindgen(js_name = normalize_context)]
pub fn context(v: &Value, check: &Function) -> Option<Value> {
    normalize_context(v, &mut snapshot(check))
}

#[wasm_bindgen(js_name = normalize_objective)]
pub fn objective(v: &Value, check: &Function) -> Option<Value> {
    normalize_objective(v, &mut snapshot(check))
}

#[wasm_bindgen(js_name = check_arrangement)]
pub fn validate(v: &Value, tracks: usize, clips: &Function, meters: &Function) -> Option<String> {
    check_arrangement(
        v,
        tracks,
        |lane| call(clips, lane).is_truthy(),
        |m| call(meters, m).is_truthy(),
    )
    .map(str::to_owned)
}

#[wasm_bindgen]
pub fn import_lane(rows: &[f64], scenes: f64, fresh: &Function, clip: &Function) -> Vec<f64> {
    let regions = normalize_lane(
        rows,
        scenes,
        || {
            fresh
                .call0(&Value::UNDEFINED)
                .unwrap_throw()
                .as_f64()
                .unwrap_throw() as usize
        },
        |i| call(clip, &(i as f64).into()).is_truthy(),
    );
    encode_lane(&regions)
}
