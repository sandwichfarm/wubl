use crate::{normalize_objective, platform::*, value::*};
#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;
use wubl_time::{MAX_BPM, MIN_BPM, js_round};

const MAX_NOTES: usize = 500;
const MAX_VARIANTS: usize = 12;
const MAX_OBJECTIVES: usize = 6;

fn target(v: &Value) -> Option<Value> {
    let (mut min, mut max) = (finite(v, "min"), finite(v, "max"));
    if matches!((min, max), (Some(a), Some(b)) if a > b) {
        std::mem::swap(&mut min, &mut max);
    }
    optional([("min", min.map(Value::from)), ("max", max.map(Value::from))])
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn normalize_targets(v: &Value) -> Option<Value> {
    if !object(v) {
        return None;
    }
    let range = |k| target(&field(v, k));
    optional([
        ("profile", text(v, "profile", 40)),
        ("from", text(v, "from", 200)),
        ("lufs", range("lufs")),
        ("true_peak", range("true_peak")),
        ("lra", range("lra")),
        ("crest", range("crest")),
        ("tilt", range("tilt")),
        ("width", range("width")),
        ("low", range("low")),
        ("low_mid", range("low_mid")),
        ("mid", range("mid")),
        ("high", range("high")),
    ])
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn normalize_brief(v: &Value) -> Option<Value> {
    if !object(v) {
        return None;
    }
    let bpm = finite(v, "bpm").map(|n| n.clamp(MIN_BPM, MAX_BPM).into());
    optional([
        ("title", text(v, "title", 120)),
        ("genre", nonempty(strings(v, "genre", 8, 60))),
        ("key", text(v, "key", 40)),
        ("bpm", bpm),
        ("mood", nonempty(strings(v, "mood", 12, 60))),
        ("production", labels(v, "production", 20, (40, 200), false)),
        ("constraints", nonempty(strings(v, "constraints", 40, 300))),
        ("references", nonempty(strings(v, "references", 20, 400))),
        ("text", text(v, "text", 4000)),
        ("targets", normalize_targets(&field(v, "targets"))),
    ])
}

fn author(v: &Value) -> Value {
    choice(v, "by", &["agent"]).unwrap_or_else(|| "you".into())
}

fn notes(v: &Value) -> Option<Value> {
    let source = list(v, "notes");
    if source.is_empty() {
        return None;
    }
    // Intern the five schema labels once per import. Comparing native
    // values avoids encoding and copying each string across the host API.
    let [agent, you, decision, preference, note] =
        ["agent", "you", "decision", "preference", "note"].map(Value::from);
    let normalize = |v: &Value| {
        if !object(v) {
            return None;
        }
        let excerpt = |k, limit| {
            let raw = read(v, k);
            nonblank(&raw).then(|| prefix(&raw, limit))
        };
        let body = excerpt("text", 2000)?;
        let id = read(v, "id");
        if !id.is_string() {
            return None;
        }
        let at = number(&read(v, "at")).unwrap_or(0.0);
        let by = read(v, "by");
        let kind = read(v, "kind");
        let by = if by == you || by == agent {
            by
        } else {
            you.clone()
        };
        let kind = if kind == note || kind == decision || kind == preference {
            kind
        } else {
            note.clone()
        };
        Some(record([
            ("id", Some(id)),
            ("at", Some(at.into())),
            ("by", Some(by)),
            ("kind", Some(kind)),
            ("text", Some(body)),
            ("why", excerpt("why", 2000)),
            ("about", excerpt("about", 120)),
        ]))
    };
    latest(source.iter().filter_map(normalize).collect(), MAX_NOTES)
}

fn section(v: &Value) -> Option<(f64, Value)> {
    let name = text(v, "name", 40)?;
    let id = word(v, "id")?;
    let start = js_round(finite(v, "startTick").filter(|x| *x >= 0.0)?);
    let len = js_round(finite(v, "lengthTicks").filter(|x| *x > 0.0)?);
    let energy = finite(v, "energy").map(|x| if x <= 0.0 { 0.0 } else { x.min(1.0) });
    let row = record([
        ("id", Some(id)),
        ("name", Some(name)),
        ("startTick", Some(start.into())),
        ("lengthTicks", Some(len.into())),
        ("energy", energy.map(Value::from)),
        ("description", text(v, "description", 400)),
    ]);
    Some((start, row))
}

fn sections(v: &Value) -> Option<Value> {
    let mut list: Vec<_> = list(v, "sections").iter().filter_map(section).collect();
    list.sort_by(|(a, _), (b, _)| a.partial_cmp(b).unwrap());
    nonempty(list.into_iter().take(64).map(|(_, v)| v).collect())
}

fn motif(v: &Value) -> Option<Value> {
    Some(record([
        ("name", Some(text(v, "name", 40)?)),
        ("track", Some(word(v, "track")?)),
        ("clip", word(v, "clip")),
        ("description", text(v, "description", 400)),
    ]))
}

fn variants(v: &Value, check: &mut crate::CheckProject<'_>) -> Option<Value> {
    let mut out = Vec::new();
    for row in list(v, "variants") {
        let Some(id) = word(&row, "id") else {
            continue;
        };
        let Some(name) = text(&row, "name", 40) else {
            continue;
        };
        let Some(project) = check(&field(&row, "project")) else {
            continue;
        };
        if out.len() < MAX_VARIANTS {
            out.push(record([
                ("id", Some(id)),
                ("name", Some(name)),
                ("at", Some(finite(&row, "at").unwrap_or(0.0).into())),
                ("by", Some(author(&row))),
                ("note", text(&row, "note", 400)),
                ("project", Some(project)),
            ]));
        }
    }
    nonempty(out)
}

fn latest(mut rows: Vec<Value>, max: usize) -> Option<Value> {
    rows.drain(..rows.len().saturating_sub(max));
    nonempty(rows)
}

/// Snapshot validation can normalize a complete nested song. Keep that
/// responsibility with the project reader to avoid a dependency cycle.
pub fn normalize_context(v: &Value, check: &mut crate::CheckProject<'_>) -> Option<Value> {
    if !object(v) {
        return None;
    }
    let roles = labels(v, "roles", 64, (usize::MAX, 40), true);
    let motifs = list(v, "motifs")
        .iter()
        .filter_map(motif)
        .take(32)
        .collect();
    let variants = variants(v, check);
    let sections = sections(v);
    let notes = notes(v);
    let objectives = list(v, "objectives")
        .iter()
        .filter_map(|o| normalize_objective(o, check))
        .collect();
    optional([
        ("brief", normalize_brief(&field(v, "brief"))),
        ("roles", roles),
        ("notes", notes),
        ("sections", sections),
        ("motifs", nonempty(motifs)),
        ("locks", nonempty(strings(v, "locks", 256, 200))),
        ("variants", variants),
        ("objectives", latest(objectives, MAX_OBJECTIVES)),
    ])
}
