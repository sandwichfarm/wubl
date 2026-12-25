use crate::{platform::*, value::*};
use wubl_time::js_round;

const DIRECTIONS: &[&str] = &[
    "increase", "decrease", "preserve", "target", "min", "max", "range",
];
const MAX_ITERATIONS: usize = 12;

fn measures(v: &Value, k: &'static str) -> Value {
    numeric_pairs(
        entries(&field(v, k))
            .into_iter()
            .take(32)
            .map(|(k, x)| (prefix(&k, 200), number(&x).map_or(NULL, |_| x))),
    )
}

fn probe(p: &Value) -> Option<Value> {
    let metric = |k| finite(p, k).map(Value::from);
    Some(record([
        ("text", Some(text(p, "text", 200)?)),
        ("probe", Some(text(p, "probe", 40)?)),
        ("better", choice(p, "better", &["up", "down"])),
        ("unit", text(p, "unit", 12)),
        ("direction", choice(p, "direction", DIRECTIONS)),
        ("target", metric("target")),
        ("min", metric("min")),
        ("max", metric("max")),
        ("tolerance", metric("tolerance")),
        ("threshold", metric("threshold")),
        ("weight", metric("weight")),
        ("from", choice(p, "from", &["given", "wording", "default"])),
    ]))
}

fn probes(v: &Value, k: &'static str) -> Value {
    array(list(v, k).iter().filter_map(probe).take(16).collect())
}

fn range(v: &Value) -> Option<Value> {
    let bars = bar_pair(&field(v, "bars"))
        .map(|(a, b)| array(vec![js_round(a).into(), js_round(b).into()]));
    optional([("section", text(v, "section", 40)), ("bars", bars)])
}

fn snapshot(v: &Value, check: &mut crate::CheckProject<'_>) -> Option<Value> {
    get(v, "project").filter(truthy).as_ref().and_then(check)
}

fn iterations(v: &Value, check: &mut crate::CheckProject<'_>) -> Value {
    let mut out = Vec::new();
    for (i, it) in list(v, "iterations").iter().enumerate() {
        if !object(it) {
            continue;
        }
        // The validator also observes later iterations that the cap drops.
        let project = snapshot(it, check);
        if out.len() == MAX_ITERATIONS {
            continue;
        }
        out.push(record([
            ("n", Some(finite(it, "n").unwrap_or((i + 1) as f64).into())),
            ("at", Some(finite(it, "at").unwrap_or(0.0).into())),
            (
                "note",
                Some(text(it, "note", 600).unwrap_or_else(|| "".into())),
            ),
            ("measures", Some(measures(it, "measures"))),
            ("drift", Some(measures(it, "drift"))),
            (
                "judged",
                labels(it, "judged", usize::MAX, (200, 400), false),
            ),
            ("project", project),
        ]));
    }
    array(out)
}

/// A snapshot validator owns project validation and strips its context.
/// Keep iteration snapshots ahead of the baseline in callback order.
pub fn normalize_objective(v: &Value, check: &mut crate::CheckProject<'_>) -> Option<Value> {
    let id = text(v, "id", 40)?;
    let goal = text(v, "goal", 400)?;
    let base = field(v, "baseline");
    let range = range(&field(v, "range"));
    let iterations = iterations(v, check);
    let baseline = record([
        ("measures", Some(measures(&base, "measures"))),
        ("project", snapshot(&base, check)),
    ]);
    let max =
        js_round(finite(v, "max_iterations").unwrap_or(4.0)).clamp(1.0, MAX_ITERATIONS as f64);
    let patience = finite(v, "patience").map(|x| {
        if x <= 0.0 {
            0.0
        } else {
            js_round(x).min(MAX_ITERATIONS as f64)
        }
    });
    let by = choice(v, "by", &["you"]).unwrap_or_else(|| "agent".into());
    let status = choice(v, "status", &["done", "abandoned"]).unwrap_or_else(|| "open".into());
    Some(record([
        ("id", Some(id)),
        ("goal", Some(goal)),
        ("preserve", Some(array(strings(v, "preserve", 12, 200)))),
        ("evaluate", Some(array(strings(v, "evaluate", 12, 200)))),
        ("max_iterations", Some(max.into())),
        ("range", range),
        ("by", Some(by)),
        ("at", Some(finite(v, "at").unwrap_or(0.0).into())),
        ("status", Some(status)),
        ("criteria", Some(probes(v, "criteria"))),
        ("keep", Some(probes(v, "keep"))),
        ("baseline", Some(baseline)),
        ("iterations", Some(iterations)),
        ("patience", patience.map(Value::from)),
        ("chosen", finite(v, "chosen").map(Value::from)),
        ("outcome", text(v, "outcome", 600)),
    ]))
}
