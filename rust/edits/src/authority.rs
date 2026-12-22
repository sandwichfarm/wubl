//! Authorization queries only the affected fields. Implementations compare
//! their own immutable snapshots, retaining object identity and key order.

#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum EditField {
    Locks,
    Bpm,
    TempoMap,
    Swing,
    Lanes,
    Markers,
    Meter,
    Sections,
    Brief,
    Name,
    Metadata,
    IsTrack,
    IsClip,
    IsDevice,
    IsParameter,
    Value,
    Lane,
    Automation,
    Mount,
    Parameter,
    ParameterAutomation,
    OutsideScope,
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum EditDecision {
    Allow,
    Suggest,
    Locks,
    Locked,
    NoScope,
    OutsideScope,
}

fn protected<E>(
    key: &str,
    check: &mut impl FnMut(EditField) -> Result<bool, E>,
) -> Result<bool, E> {
    use EditField::*;
    let fields: &[EditField] = match key {
        "tempo" => &[Bpm, TempoMap, Swing],
        "arrangement" => &[Lanes, Markers, Meter, Sections],
        "brief" => &[Brief],
        "info" => &[Name, Metadata],
        _ if check(IsTrack)? => &[Value, Lane, Automation],
        _ if check(IsClip)? => &[Value],
        _ if !check(IsDevice)? => &[],
        _ if check(IsParameter)? => &[Parameter, ParameterAutomation],
        _ => &[Value, Mount, Automation],
    };
    for &field in fields {
        if check(field)? {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Locks in the original document apply in their original order, before
/// the picked-track restriction. The first failing query names the violation.
pub fn authorize<E>(
    mode: &str,
    changed: bool,
    locks: &[impl AsRef<str>],
    has_scope: bool,
    mut query: impl FnMut(EditField, usize) -> Result<bool, E>,
) -> Result<EditDecision, E> {
    use EditDecision::*;
    if !changed {
        return Ok(Allow);
    }
    if mode == "suggest" {
        return Ok(Suggest);
    }
    if query(EditField::Locks, 0)? {
        return Ok(Locks);
    }
    for (index, key) in locks.iter().enumerate() {
        if protected(key.as_ref(), &mut |field| query(field, index))? {
            return Ok(Locked);
        }
    }
    if mode == "assist" {
        if !has_scope {
            return Ok(NoScope);
        }
        if query(EditField::OutsideScope, 0)? {
            return Ok(OutsideScope);
        }
    }
    Ok(Allow)
}
