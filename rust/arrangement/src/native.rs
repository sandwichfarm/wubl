//! Native song documents retain insertion order when serialized.
pub use serde_json::Value;

pub fn read(v: &Value, k: &'static str) -> Value {
    get(v, k).unwrap_or_default()
}

pub fn get(v: &Value, k: &'static str) -> Option<Value> {
    v.get(k).cloned()
}

pub fn object(v: &Value) -> bool {
    v.is_object() || v.is_array()
}

pub fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(_) => v.as_f64() != Some(0.0),
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}

pub fn items(v: &Value) -> Vec<Value> {
    v.as_array().cloned().unwrap_or_default()
}

pub fn entries(v: &Value) -> Vec<(Value, Value)> {
    match v {
        Value::Object(o) => o
            .iter()
            .map(|(k, x)| (Value::from(k.as_str()), x.clone()))
            .collect(),
        Value::Array(a) => a
            .iter()
            .enumerate()
            .map(|(i, x)| (Value::from(i.to_string()), x.clone()))
            .collect(),
        _ => vec![],
    }
}

pub fn pairs(entries: impl IntoIterator<Item = (Value, Value)>) -> Value {
    Value::Object(
        entries
            .into_iter()
            .map(|(k, v)| (k.as_str().unwrap().to_owned(), v))
            .collect(),
    )
}

pub fn array(items: Vec<Value>) -> Value {
    Value::Array(items)
}

pub fn string(v: &Value) -> Option<String> {
    v.as_str().map(str::to_owned)
}

pub fn prefix(s: &Value, len: usize) -> Value {
    let text = s.as_str().unwrap();
    if text.len() <= len {
        return s.clone();
    }
    let units: Vec<_> = text.encode_utf16().take(len).collect();
    Value::from(String::from_utf16_lossy(&units))
}

use crate::value::whitespace;

pub fn is_array(v: &Value) -> bool {
    v.is_array()
}

pub fn trimmed(s: &Value) -> Value {
    Value::from(s.as_str().unwrap().trim_matches(whitespace))
}

pub fn one_line(s: &Value) -> Value {
    let chunks: Vec<_> = s
        .as_str()
        .unwrap()
        .split(whitespace)
        .filter(|s| !s.is_empty())
        .collect();
    Value::from(chunks.join(" "))
}

pub fn lowercase(s: &Value) -> Value {
    Value::from(s.as_str().unwrap().to_lowercase())
}

pub fn without_hashes(s: &Value) -> Value {
    Value::from(s.as_str().unwrap().trim_start_matches('#'))
}

pub const NULL: Value = Value::Null;

pub fn array_len(v: &Value) -> Option<usize> {
    v.as_array().map(Vec::len)
}

pub fn record<const N: usize>(fields: [(&'static str, Option<Value>); N]) -> Value {
    pairs(
        fields
            .into_iter()
            .filter_map(|(k, v)| v.map(|v| (k.into(), v))),
    )
}

pub fn bar_pair(v: &Value) -> Option<(f64, f64)> {
    let [a, b] = v.as_array()?.as_slice() else {
        return None;
    };
    crate::value::number(a).zip(crate::value::number(b))
}

/// Property assignment does not create an enumerable "__proto__" measure.
pub fn numeric_pairs(entries: impl IntoIterator<Item = (Value, Value)>) -> Value {
    pairs(entries.into_iter().filter(|(key, _)| key != "__proto__"))
}
