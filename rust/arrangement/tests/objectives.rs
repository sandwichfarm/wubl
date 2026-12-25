use serde_json::json;
use wubl_arrangement::{Value, normalize_objective};

#[test]
fn invalid_objectives_are_omitted_and_minimal_ones_have_legacy_defaults() {
    let mut check = |_p: &Value| None;
    for raw in [
        json!(false),
        json!({"id":"a","goal":" "}),
        json!({"goal":"ok"}),
    ] {
        assert_eq!(normalize_objective(&raw, &mut check), None);
    }
    let obj = normalize_objective(
        &json!({"id":"i","goal":"x","range":{"bars":[0,"x"]}}),
        &mut check,
    )
    .unwrap();
    assert_eq!(
        obj,
        json!({
            "id":"i","goal":"x","preserve":[],"evaluate":[],"max_iterations":4.0,
            "by":"agent","at":0.0,"status":"open","criteria":[],"keep":[],
            "baseline":{"measures":{}},"iterations":[]
        })
    );
}

#[test]
fn objective_retains_probe_provenance_direction_and_measurements() {
    let probe = json!({
        "text":"contrast","probe":"lu","better":"up","unit":"LU","direction":"range",
        "target":0,"min":1,"max":2,"tolerance":3,"threshold":4,"weight":5,"from":"wording"
    });
    let objective = normalize_objective(&json!({
        "id":"obj", "goal":"more contrast", "preserve":["bass",1], "evaluate":["rhythm"],
        "max_iterations":99.2,"patience":2.5,"range":{"section":"outro","bars":[-1.5,4.5]},
        "by":"you","at":42,"status":"done","chosen":0,"outcome":"keep it",
        "criteria":[null,probe,{"text":"x","probe":"test","better":"sideways","direction":4,"from":"none"}],
        "keep":[{"text":"x","probe":"legacy","better":"down"}],
        "baseline":{"measures":{"x":1.5,"y":false,"z":null,"__proto__":"skip"},"project":"saved"},
        "iterations":[null,{"at":7,"note":"a","measures":{"x":2},"drift":{"x":0.5},"judged":{"x":"ok","y":false},"project":"oops"}]
    }),&mut |p| (p=="saved").then(||json!({"name":"base"}))).unwrap();
    let keys: Vec<_> = objective
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    assert_eq!(
        keys,
        [
            "id",
            "goal",
            "preserve",
            "evaluate",
            "max_iterations",
            "range",
            "by",
            "at",
            "status",
            "criteria",
            "keep",
            "baseline",
            "iterations",
            "patience",
            "chosen",
            "outcome"
        ]
    );
    assert_eq!(
        objective["criteria"][0],
        json!({
            "text":"contrast","probe":"lu","better":"up","unit":"LU","direction":"range",
            "target":0.0,"min":1.0,"max":2.0,"tolerance":3.0,"threshold":4.0,"weight":5.0,"from":"wording"
        })
    );
    assert_eq!(objective["criteria"][1], json!({"text":"x","probe":"test"}));
    assert_eq!(objective["keep"][0]["better"], "down");
    assert_eq!(
        objective["range"],
        json!({"section":"outro","bars":[-1.0,5.0]})
    );
    assert_eq!(
        objective["baseline"],
        json!({"measures":{"x":1.5,"y":null,"z":null},"project":{"name":"base"}})
    );
    assert_eq!(
        objective["iterations"][0],
        json!({
            "n":2.0,"at":7.0,"note":"a","measures":{"x":2},"drift":{"x":0.5},"judged":{"x":"ok"}
        })
    );
    assert_eq!(objective["max_iterations"], 12.0);
    assert_eq!(objective["patience"], 3.0);
}

#[test]
fn only_truthy_snapshots_are_checked_in_original_order_even_beyond_the_limit() {
    let mut calls = Vec::new();
    let iterations: Vec<_> = json!([
        null,
        false,
        0,
        "",
        true,
        1,
        "p",
        [],
        {},
        "a",
        "b",
        "c",
        "d",
        "e"
    ])
    .as_array()
    .unwrap()
    .iter()
    .map(|p| json!({"project":p}))
    .collect();
    let objective = normalize_objective(
        &json!({
            "id":"a","goal":"x","patience":-1,"max_iterations":-4,
            "iterations":iterations,"baseline":{"project":"base"}
        }),
        &mut |p| {
            calls.push(p.clone());
            Some(p.clone())
        },
    )
    .unwrap();
    assert_eq!(
        json!(calls),
        json!([true, 1, "p", [], {}, "a", "b", "c", "d", "e", "base"])
    );
    assert_eq!(objective["iterations"].as_array().unwrap().len(), 12);
    assert_eq!(
        objective["iterations"][0],
        json!({"n":1.0,"at":0.0,"note":"","measures":{},"drift":{}})
    );
    assert_eq!(objective["iterations"][4]["project"], true);
    assert_eq!(objective["max_iterations"], 1.0);
    assert_eq!(objective["patience"], 0.0);
}

#[test]
fn range_requires_exactly_two_numeric_bar_endpoints() {
    let o = normalize_objective(
        &json!({"id":"x","goal":"y","range":{"bars":[3]}}),
        &mut |_| None,
    )
    .unwrap();
    assert!(o.get("range").is_none());
}
