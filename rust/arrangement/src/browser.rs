//! Property access for untrusted JS values. Do not JSON-encode the input.
//! Snapshot objects, optional fields, -0, nonfinite numbers and UTF-16 slices
//! retain browser semantics. Only touch fields read by the normalizer.
use js_sys::{Array, JsString, Object, Reflect, RegExp};
use std::{cell::RefCell, collections::HashMap};
pub use wasm_bindgen::JsValue as Value;
use wasm_bindgen::{JsCast, UnwrapThrowExt, prelude::wasm_bindgen};

thread_local! {
    static FIELDS: RefCell<HashMap<&'static str, Value>> = RefCell::default();
    static WHITESPACE: RegExp = RegExp::new(r"\s+", "g");
    static HASHES: RegExp = RegExp::new("^#+", "");
}

// Cache only static schema names. Project labels and user text are never
// interned, and the cache borrow ends before any host property access.
fn key(k: &'static str) -> Value {
    FIELDS.with_borrow_mut(|names| names.entry(k).or_insert_with(|| k.into()).clone())
}

// These seven keys are read and written for each context annotation.
// Structural bindings let the JS engine access the property directly.
// Other, less frequent fields continue to use the shared schema cache.
macro_rules! annotation_fields {
    ($($name:ident => $setter:ident),+) => {
        #[wasm_bindgen]
        extern "C" {
            type Annotation;
            $(
                #[wasm_bindgen(method, getter, structural)]
                fn $name(this: &Annotation) -> Value;
                #[wasm_bindgen(method, setter, structural)]
                fn $setter(this: &Annotation, value: &Value);
            )+
        }

        pub fn read(v: &Value, k: &'static str) -> Value {
            match k {
                $(stringify!($name) => v.unchecked_ref::<Annotation>().$name(),)+
                _ => Reflect::get(v, &key(k)).unwrap_throw(),
            }
        }

        fn write(out: &Object, k: &'static str, value: &Value) {
            match k {
                $(stringify!($name) => out.unchecked_ref::<Annotation>().$setter(value),)+
                _ => { Reflect::set(out, &key(k), value).unwrap_throw(); }
            }
        }
    }
}

annotation_fields!(id => set_id, at => set_at, by => set_by, kind => set_kind,
                   text => set_text, why => set_why, about => set_about);

pub fn record<const N: usize>(fields: [(&'static str, Option<Value>); N]) -> Value {
    let output = Object::new();
    for (name, value) in fields {
        if let Some(value) = value {
            write(&output, name, &value);
        }
    }
    output.into()
}

pub fn get(v: &Value, k: &'static str) -> Option<Value> {
    if !v.is_object() {
        return None;
    }
    let x = read(v, k);
    (!x.is_undefined()).then_some(x)
}

pub fn object(v: &Value) -> bool {
    v.is_object()
}

pub fn truthy(v: &Value) -> bool {
    v.is_truthy()
}

pub fn is_array(v: &Value) -> bool {
    Array::is_array(v)
}

pub fn items(v: &Value) -> Vec<Value> {
    if !Array::is_array(v) {
        return vec![];
    }
    v.unchecked_ref::<Array>().iter().collect()
}

pub fn entries(v: &Value) -> Vec<(Value, Value)> {
    if !v.is_object() {
        return vec![];
    }
    Object::entries(v.unchecked_ref())
        .iter()
        .map(|p| {
            let a = p.unchecked_ref::<Array>();
            (a.get(0), a.get(1))
        })
        .collect()
}

pub fn pairs(entries: impl IntoIterator<Item = (Value, Value)>) -> Value {
    // Object.fromEntries defines own data properties even for "__proto__".
    let entries: Array = entries
        .into_iter()
        .map(|(k, v)| Array::of2(&k, &v))
        .collect();
    Object::from_entries(&entries).unwrap_throw().into()
}

pub fn array(items: Vec<Value>) -> Value {
    Array::from_iter(items).into()
}

pub fn string(v: &Value) -> Option<String> {
    v.as_string()
}

pub fn prefix(s: &Value, len: usize) -> Value {
    s.unchecked_ref::<JsString>().slice(0, len as u32).into()
}

pub fn trimmed(s: &Value) -> Value {
    s.unchecked_ref::<JsString>().trim().into()
}

pub fn one_line(s: &Value) -> Value {
    WHITESPACE.with(|pattern| {
        s.unchecked_ref::<JsString>()
            .replace_by_pattern(pattern, " ")
            .trim()
            .into()
    })
}

pub fn lowercase(s: &Value) -> Value {
    s.unchecked_ref::<JsString>().to_lower_case().into()
}

pub fn without_hashes(s: &Value) -> Value {
    HASHES.with(|pattern| {
        s.unchecked_ref::<JsString>()
            .replace_by_pattern(pattern, "")
            .into()
    })
}

pub const NULL: Value = Value::NULL;

pub fn array_len(v: &Value) -> Option<usize> {
    is_array(v).then(|| v.unchecked_ref::<Array>().length() as usize)
}

pub fn bar_pair(v: &Value) -> Option<(f64, f64)> {
    if array_len(v) != Some(2) {
        return None;
    }
    // Array.every skips holes. Rounding the missing slot afterwards
    // produces NaN, whereas an explicit undefined fails the check.
    let at = |i: u32| {
        if Reflect::has(v, &i.into()).unwrap_throw() {
            crate::value::number(&v.unchecked_ref::<Array>().get(i))
        } else {
            Some(f64::NAN)
        }
    };
    at(0).zip(at(1))
}

/// Measures historically used assignment, unlike label dictionaries.
/// In particular, assigning null to "__proto__" clears the prototype.
/// All values have already been narrowed to finite numbers or null.
pub fn numeric_pairs(entries: impl IntoIterator<Item = (Value, Value)>) -> Value {
    let output = Object::new();
    for (key, value) in entries {
        Reflect::set(&output, &key, &value).unwrap_throw();
    }
    output.into()
}
