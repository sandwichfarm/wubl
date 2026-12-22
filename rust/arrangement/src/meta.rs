use crate::{platform::*, value::*};
#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;
use wubl_time::js_round;

/// The first spelling of each author is retained. Tags are folded before
/// applying the length limit and are compared after truncation.
fn unique_names(
    v: &Value,
    k: &'static str,
    max: usize,
    clean: fn(&Value) -> Value,
) -> Option<Value> {
    let mut out = Vec::new();
    let mut seen = Vec::new();
    for x in list(v, k).iter().filter(|x| x.is_string()) {
        let name = clean(x);
        let key = lowercase(&name);
        if key == "" || seen.contains(&key) {
            continue;
        }
        seen.push(key);
        out.push(name);
        if out.len() == max {
            break;
        }
    }
    nonempty(out)
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn clean_tag(s: &Value) -> Value {
    if !s.is_string() {
        return "".into();
    }
    prefix(&lowercase(&without_hashes(&one_line(s))), 32)
}

fn license_id(s: &str) -> bool {
    s.len() <= 80
        && s.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric)
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || b".+-".contains(&c))
}

fn license_url(s: &str) -> bool {
    s.strip_prefix("https://").is_some_and(|tail| {
        (4..=200).contains(&tail.encode_utf16().count()) && !tail.contains(whitespace)
    })
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn clean_license(v: &Value) -> Option<Value> {
    let raw = string(v)?;
    let id = raw.trim_matches(whitespace);
    (license_id(id) || license_url(id)).then(|| trimmed(v))
}

fn public_key(key: &str) -> bool {
    key.len() == 64
        && key
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn address(s: &str) -> bool {
    let Some((kind, rest)) = s.split_once(':') else {
        return false;
    };
    let Some((author, slug)) = rest.split_once(':') else {
        return false;
    };
    !kind.is_empty()
        && kind.bytes().all(|b| b.is_ascii_digit())
        && public_key(author)
        && (1..=64).contains(&slug.len())
        && slug
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn origin(v: &Value) -> Option<Value> {
    if !object(v) || is_array(v) {
        return None;
    }
    let addr = string(&field(v, "address")).filter(|s| address(s))?;
    let key = string(&field(v, "pubkey")).filter(|s| public_key(s))?;
    let title = word(v, "title")
        .filter(nonblank)
        .map(|s| prefix(&one_line(&s), 80));
    Some(record([
        ("address", Some(addr.into())),
        ("pubkey", Some(key.into())),
        ("license", clean_license(&field(v, "license"))),
        ("title", title),
    ]))
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn normalize_meta(v: &Value) -> Option<Value> {
    if !object(v) || is_array(v) {
        return None;
    }
    let about = word(v, "about")
        .filter(nonblank)
        .map(|s| prefix(&trimmed(&s), 2000));
    let created = finite(v, "created")
        .filter(|n| *n > 0.0)
        .map(js_round)
        .filter(|n| *n != 0.0);
    optional([
        (
            "authors",
            unique_names(v, "authors", 12, |s| prefix(&one_line(s), 60)),
        ),
        ("tags", unique_names(v, "tags", 24, clean_tag)),
        ("about", about),
        ("created", created.map(Value::from)),
        ("license", clean_license(&field(v, "license"))),
        ("origin", origin(&field(v, "origin"))),
    ])
}
