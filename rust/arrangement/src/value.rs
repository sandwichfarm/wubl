//! Common readers for optional project fields. Blank checks trim only for
//! comparison. Project text itself, unlike song metadata, keeps whitespace.
use crate::platform::*;

pub fn field(v: &Value, k: &'static str) -> Value {
    get(v, k).unwrap_or_default()
}

pub fn number(v: &Value) -> Option<f64> {
    v.as_f64().filter(|x| x.is_finite())
}

pub fn finite(v: &Value, k: &'static str) -> Option<f64> {
    number(&field(v, k))
}

pub fn word(v: &Value, k: &'static str) -> Option<Value> {
    get(v, k).filter(Value::is_string)
}

pub fn choice(v: &Value, k: &'static str, values: &[&str]) -> Option<Value> {
    word(v, k).filter(|s| values.iter().any(|label| s == *label))
}

pub fn nonblank(s: &Value) -> bool {
    s.is_string() && truthy(&trimmed(s))
}

pub fn text(v: &Value, k: &'static str, len: usize) -> Option<Value> {
    get(v, k).filter(nonblank).map(|s| prefix(&s, len))
}

pub fn list(v: &Value, k: &'static str) -> Vec<Value> {
    items(&field(v, k))
}

pub fn strings(v: &Value, k: &'static str, count: usize, len: usize) -> Vec<Value> {
    list(v, k)
        .into_iter()
        .filter(nonblank)
        .take(count)
        .map(|s| prefix(&s, len))
        .collect()
}

pub fn nonempty(items: Vec<Value>) -> Option<Value> {
    (!items.is_empty()).then(|| array(items))
}

pub fn optional<const N: usize>(fields: [(&'static str, Option<Value>); N]) -> Option<Value> {
    fields
        .iter()
        .any(|(_, v)| v.is_some())
        .then(|| record(fields))
}

pub fn labels(
    v: &Value,
    k: &'static str,
    count: usize,
    limits: (usize, usize),
    skip_blank: bool,
) -> Option<Value> {
    let (key_len, len) = limits;
    let entries: Vec<_> = entries(&field(v, k))
        .into_iter()
        .filter(|(_, s)| s.is_string() && (!skip_blank || nonblank(s)))
        .take(count)
        .map(|(key, value)| (prefix(&key, key_len), prefix(&value, len)))
        .collect();
    (!entries.is_empty()).then(|| pairs(entries))
}

// ECMAScript whitespace includes the BOM, but excludes NEL.
pub fn whitespace(c: char) -> bool {
    c == '\u{feff}' || (c != '\u{85}' && c.is_whitespace())
}
