use serde_json::json;
use wubl_arrangement::{
    Value, clean_license, clean_tag, normalize_brief, normalize_context, normalize_meta,
    normalize_targets,
};

fn keys(v: &Value) -> Vec<&str> {
    v.as_object().unwrap().keys().map(String::as_str).collect()
}

#[test]
fn song_meta_keeps_field_order_and_the_first_spelling_after_cleaning() {
    let source = "a".repeat(64);
    let artist = "b".repeat(64);
    let address = format!("30023:{source}:demo-1");
    let meta = normalize_meta(&json!({
        "origin":{"title":"a\t  song","license":"CC0-1.0","address":address,"pubkey":artist},
        "license":" https://example.test/work ",
        "created": 123.5,
        "authors":[42, " \n ", "  A   & B\t", "a & b", "C"],
        "tags":["###Rock\n Hall", "rock hall", "#", "TÊTE", "## BLUE"],
        "about":"\n  line one\nline two  \t",
    }))
    .unwrap();
    assert_eq!(
        keys(&meta),
        ["authors", "tags", "about", "created", "license", "origin"]
    );
    assert_eq!(meta["authors"], json!(["A & B", "C"]));
    assert_eq!(meta["tags"], json!(["rock hall", "tête", " blue"]));
    assert_eq!(meta["about"], "line one\nline two");
    assert_eq!(meta["created"], 124.0);
    assert_eq!(meta["license"], "https://example.test/work");
    assert_eq!(
        keys(&meta["origin"]),
        ["address", "pubkey", "license", "title"]
    );
    assert_eq!(meta["origin"]["address"], address);
    assert_eq!(meta["origin"]["pubkey"], artist);
    assert_eq!(meta["origin"]["title"], "a song");
}

#[test]
fn meta_limits_and_legacy_empty_meta() {
    for invalid in [
        json!([]),
        json!(null),
        json!({"authors":[],"tags":[1],"created":0.1,"about":" "}),
    ] {
        assert_eq!(normalize_meta(&invalid), None);
    }
    let names = (0..40)
        .map(|i| format!("{i}{}", "x".repeat(61)))
        .collect::<Vec<_>>();
    let meta =
        normalize_meta(&json!({"authors":names, "tags":names, "about":"z".repeat(2010)})).unwrap();
    assert_eq!(meta["authors"].as_array().unwrap().len(), 12);
    assert_eq!(meta["authors"][0].as_str().unwrap().len(), 60);
    assert_eq!(meta["tags"].as_array().unwrap().len(), 24);
    assert_eq!(meta["tags"][0].as_str().unwrap().len(), 32);
    assert_eq!(meta["about"].as_str().unwrap().len(), 2000);
    assert_eq!(clean_tag(&json!(null)), "");
    assert_eq!(
        clean_tag(&json!("\u{feff}###Jazz\u{85}Set\r\n")),
        "jazz\u{85}set"
    );
}

#[test]
fn license_and_provenance_match_the_existing_file_format() {
    for valid in [
        "LicenseRef-1+2",
        "CC-BY-4.0",
        "https://a.biz",
        "https://😀😀",
    ] {
        assert_eq!(clean_license(&json!(valid)).unwrap(), valid);
    }
    for bad in [
        "-CC",
        "A_B",
        "x/y",
        "http://example.test",
        "https://a b.c",
        "https://abc",
        &"a".repeat(81),
    ] {
        assert_eq!(clean_license(&json!(bad)), None);
    }
    assert_eq!(normalize_meta(&json!({"origin":[]})), None);
    let key = "0f".repeat(32);
    for address in [
        "x".to_string(),
        format!("1:{key}"),
        format!("1:{key}:UPPER"),
        format!(":{key}:id"),
        format!("1:{key}:"),
        format!("1:{key}:{}", "a".repeat(65)),
        format!("a:{key}:1"),
        "1:bad:test".to_string(),
    ] {
        assert_eq!(
            normalize_meta(&json!({"origin":{"address":address,"pubkey":key}})),
            None
        );
    }
    assert_eq!(
        normalize_meta(
            &json!({"origin":{"address":format!("1:{key}:test"),"pubkey":"A".repeat(64)}})
        ),
        None
    );
}

#[test]
fn brief_preserves_whitespace_but_removes_blank_lists_and_orders_range_ends() {
    assert_eq!(normalize_targets(&json!(true)), None);
    assert_eq!(
        normalize_targets(&json!({"width":{"min":0,"max":1}})),
        Some(json!({"width":{"min":0.0,"max":1.0}}))
    );
    assert_eq!(normalize_brief(&json!(null)), None);
    assert_eq!(
        normalize_brief(&json!({"title":"  ","mood":[null,1,"\t"],"targets":{"low":{}}})),
        None
    );
    let brief = normalize_brief(&json!({
        "bpm": 999, "genre":["  R&B  ",null,""], "mood":["hard"],"title":"  name  ",
        "key":"Am","text":"  line  ","references":["url"],"constraints":["steady"],
        "production":{"kit":"", "piano":" dry ","not text":false},
        "targets":{"profile":"dry","from":"ref","lufs":{"min":-7,"max":-10},"lra":{"max":1},"high":{"min":0}},
    })).unwrap();
    assert_eq!(
        keys(&brief),
        [
            "title",
            "genre",
            "key",
            "bpm",
            "mood",
            "production",
            "constraints",
            "references",
            "text",
            "targets"
        ]
    );
    assert_eq!(brief["bpm"], 300.0);
    assert_eq!(brief["genre"], json!(["  R&B  "]));
    assert_eq!(brief["production"], json!({"kit":"","piano":" dry "}));
    assert_eq!(
        brief["targets"],
        json!({"profile":"dry","from":"ref","lufs":{"min":-10.0,"max":-7.0},"lra":{"max":1.0},"high":{"min":0.0}})
    );
}

#[test]
fn context_sorts_sections_and_keeps_variant_callback_order() {
    let mut checked = Vec::new();
    let mut check = |v: &Value| {
        checked.push(v.clone());
        v.get("song").cloned()
    };
    assert_eq!(normalize_context(&json!(null), &mut check), None);
    assert_eq!(
        normalize_context(&json!({"locks":[],"roles":{"t":" "}}), &mut check),
        None
    );
    let c = normalize_context(&json!({
        "roles":{"bass":"lead","i":1,"":""},
        "notes":[null,{"text":"ok","id":""},{"id":"n","by":"agent","kind":"decision","at":-2,"text":"x","why":"w","about":"a"}],
        "sections":[{"id":"s","name":"B","startTick":9.5,"lengthTicks":1.5,"energy":2},
                    {"id":"a","name":"A","startTick":1.2,"lengthTicks":0.1,"energy":-1},
                    {"id":"b","name":"C","startTick":1,"lengthTicks":1,"description":"c"},
                    {"id":"z","name":"bad","startTick":-1,"lengthTicks":1}],
        "motifs":[{},{"name":"hook","track":"bass","clip":"c","description":"syncopated"}],
        "variants":[{},{"id":"bad","name":" "},{"id":"v","name":"maybe","project":true},
                    {"id":"v2","name":"test","note":"one","project":{"song":"ok"}}],
        "locks":["arrangement",false],
        "objectives":[{},{"id":"id","goal":"goal","baseline":{"project":{"song":"base"}}}]
    }),&mut check).unwrap();
    assert_eq!(
        checked,
        [json!(true), json!({"song":"ok"}), json!({"song":"base"})]
    );
    assert_eq!(
        keys(&c),
        [
            "roles",
            "notes",
            "sections",
            "motifs",
            "locks",
            "variants",
            "objectives"
        ]
    );
    assert_eq!(c["roles"], json!({"bass":"lead"}));
    assert_eq!(
        c["notes"][0],
        json!({"id":"","at":0.0,"by":"you","kind":"note","text":"ok"})
    );
    assert_eq!(c["notes"][1]["kind"], "decision");
    assert_eq!(
        c["sections"][0],
        json!({"id":"a","name":"A","startTick":1.0,"lengthTicks":0.0,"energy":0.0})
    );
    assert_eq!(c["sections"][1]["id"], "b");
    assert_eq!(c["sections"][2]["energy"], 1.0);
    assert_eq!(c["sections"][2]["startTick"], 10.0);
    assert_eq!(c["motifs"][0]["track"], "bass");
    assert_eq!(c["variants"][0]["project"], "ok");
    assert_eq!(c["objectives"][0]["baseline"]["project"], "base");
}

#[test]
fn context_limits_keep_latest_notes_and_objectives_but_earliest_valid_variants() {
    let entries: Vec<_> = (0..502)
        .map(|i| json!({"id":i.to_string(),"text":"x","goal":"g","name":"v","project":i}))
        .collect();
    let mut count = 0;
    let c = normalize_context(
        &json!({
            "notes":entries, "variants": &entries[..14], "objectives": &entries[..8],
            "locks":vec!["track";257], "roles":["a","b",0],
        }),
        &mut |p| {
            count += 1;
            Some(p.clone())
        },
    )
    .unwrap();
    assert_eq!(count, 14);
    assert_eq!(c["notes"].as_array().unwrap().len(), 500);
    assert_eq!(c["notes"][0]["id"], "2");
    assert_eq!(c["objectives"][0]["id"], "2");
    assert_eq!(c["variants"].as_array().unwrap().len(), 12);
    assert_eq!(c["variants"][0]["id"], "0");
    assert_eq!(c["locks"].as_array().unwrap().len(), 256);
    assert_eq!(c["roles"], json!({"0":"a","1":"b"}));
}

#[test]
fn incomplete_children_are_dropped_without_losing_their_siblings() {
    let c = normalize_context(&json!({
        "notes":[{"text":"no id"}],
        "sections":[{},{"name":"no id"},{"id":"s","name":"zero","startTick":1,"lengthTicks":0}],
        "motifs":[{"name":"no track"}],
        "variants":[{"id":"v","name":"no project"}],
        "objectives":[{"id":"o","goal":"g","criteria":[{"text":"no probe"}],"patience":-1, "iterations":[null]}],
    }), &mut |_| None).unwrap();
    assert_eq!(keys(&c), ["objectives"]);
    assert_eq!(c["objectives"][0]["criteria"], json!([]));
}

#[test]
fn annotation_limits_preserve_whitespace_spelling_and_the_declared_author() {
    let source = json!({"notes":[
        {"id":"a","text":"  ","kind":"decision"},
        {"id":"m","text":"x","kind":"note","by":"you"},
        {"id":"","text":"  A  ","at":2.5,"by":"agent","kind":"preference","why":"w".repeat(2001),"about":"b".repeat(121)},
        {"id":"b","text":"n".repeat(2001),"kind":"other","by":"unknown","at":"9","why":"\u{feff}"},
    ]});
    let result = normalize_context(&source, &mut |_| None).unwrap();
    assert_eq!(
        result["notes"],
        json!([
            {"id":"m","at":0.0,"by":"you","kind":"note","text":"x"},
            {"id":"","at":2.5,"by":"agent","kind":"preference","text":"  A  ","why":"w".repeat(2000),"about":"b".repeat(120)},
            {"id":"b","at":0.0,"by":"you","kind":"note","text":"n".repeat(2000)}
        ])
    );
}
