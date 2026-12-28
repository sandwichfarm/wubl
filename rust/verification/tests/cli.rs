//! Shared signed vectors captured with @kehto/nip 0.8.1. The TypeScript
//! comparison also replays them through the Web resolver and browser Wasm.
use kehto_nip::NostrEvent;
use serde::Deserialize;
use serde_json::{Value, json};
use std::io::Write;
use std::process::{Command, Output, Stdio};

#[derive(Deserialize)]
struct Vector {
    event: NostrEvent,
    files: Vec<Blob>,
    expected: Value,
}

#[derive(Deserialize)]
struct Blob {
    sha256: String,
    bytes: Vec<u8>,
}

fn vectors() -> Vec<Vector> {
    serde_json::from_str(include_str!("publications.json")).unwrap()
}

fn input(event: &NostrEvent, files: &[Blob]) -> Vec<u8> {
    let mut wire = serde_json::to_vec(event).unwrap();
    wire.push(b'\n');
    for file in files {
        wire.extend_from_slice(&(file.bytes.len() as u32).to_le_bytes());
        wire.extend_from_slice(&file.bytes);
    }
    wire
}

fn replies(output: &[u8]) -> Vec<Value> {
    serde_json::Deserializer::from_slice(output)
        .into_iter()
        .collect::<Result<_, _>>()
        .unwrap()
}

fn run(input: &[u8]) -> Vec<Value> {
    let mut output = Vec::new();
    wubl_verification::serve(input, &mut output).unwrap();
    replies(&output)
}

fn run_binary(input: &[u8]) -> Output {
    let mut child = Command::new(env!("CARGO_BIN_EXE_wubl-verify"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child.stdin.take().unwrap().write_all(input).unwrap();
    child.wait_with_output().unwrap()
}

#[test]
fn native_binary_checks_the_same_publications_as_web() {
    for case in vectors() {
        let output = run_binary(&input(&case.event, &case.files));
        assert!(output.status.success());
        let messages = replies(&output.stdout);
        let hints: Vec<_> = case
            .event
            .tags
            .iter()
            .filter(|tag| tag[0] == "server")
            .map(|tag| &tag[1])
            .collect();
        assert_eq!(messages.len(), case.files.len() + 1);
        for (request, file) in messages.iter().zip(case.files) {
            assert_eq!(request, &json!({ "get": file.sha256, "servers": hints }));
        }
        assert_eq!(messages.last(), Some(&case.expected));
    }
}

#[test]
fn native_binary_checks_signed_unicode_text_before_asking_for_bytes() {
    #[derive(Deserialize)]
    struct Fixture {
        html: String,
        cases: Vec<Case>,
    }

    #[derive(Deserialize)]
    struct Case {
        event: NostrEvent,
        accepted: bool,
    }

    let fixture: Fixture = serde_json::from_str(include_str!("manifest-text.json")).unwrap();
    for case in fixture.cases {
        let hash = &case.event.tags[0][1];
        let files = [Blob {
            sha256: hash.clone(),
            bytes: fixture.html.as_bytes().to_vec(),
        }];
        let output = run_binary(&input(&case.event, &files));
        assert!(output.status.success());
        let messages = replies(&output.stdout);
        if case.accepted {
            assert_eq!(messages[0]["get"], *hash);
            assert_eq!(messages[1]["html"], fixture.html);
        } else {
            assert_eq!(messages.len(), 1);
            assert!(messages[0]["error"].is_string());
        }
    }
}

#[test]
fn binary_distinguishes_a_corrupt_pipe_from_a_rejected_publication() {
    let output = run_binary(&[0xff, b'\n']);
    assert!(!output.status.success());
    assert!(output.stdout.is_empty());
    let mut wire = input(&vectors()[0].event, &[]);
    wire.push(1); // The pipe ends before the full four-byte blob length.
    let output = run_binary(&wire);
    assert!(output.status.success());
    assert!(replies(&output.stdout)[1]["error"].is_string());
}

#[test]
fn no_blob_requests_for_malformed_or_unsigned_input() {
    assert_eq!(
        run(b"null\n"),
        [json!({"error":"the manifest event is malformed"})]
    );
    let mut case = vectors().remove(0);
    case.event.content.push('!');
    assert_eq!(
        run(&input(&case.event, &[])),
        [json!({"error":"manifest signature is invalid"})]
    );
}

#[test]
fn missing_truncated_and_corrupt_replies_never_yield_an_artifact() {
    let mut case = vectors().pop().unwrap();
    let mut truncated = input(&case.event, &case.files);
    truncated.pop();
    let no_lengths = input(&case.event, &[]);
    for wire in [truncated, no_lengths] {
        assert!(run(&wire).last().unwrap()["error"].is_string());
    }
    case.files[0].bytes[0] ^= 1;
    let messages = run(&input(&case.event, &case.files));
    assert_eq!(messages.len(), 2, "stop on the first invalid blob");
    assert!(messages[1]["error"].as_str().unwrap().contains("hash"));
}

#[test]
fn fragmented_input_requires_one_complete_blob_and_no_more() {
    use std::io::{self, BufReader, Read};

    fn fragmented(source: &mut dyn Read) -> Vec<Value> {
        let mut output = Vec::new();
        let input = BufReader::with_capacity(2, source);
        wubl_verification::serve(input, &mut output).unwrap();
        replies(&output)
    }

    struct Disconnected;
    impl Read for Disconnected {
        fn read(&mut self, _: &mut [u8]) -> io::Result<usize> {
            Err(io::Error::from(io::ErrorKind::BrokenPipe))
        }
    }

    let case = vectors().remove(0);
    let wire = input(&case.event, &case.files);
    // A close after the last requested byte must not invalidate an otherwise complete frame.
    let messages = fragmented(&mut wire.as_slice().chain(Disconnected));
    assert_eq!(messages.last(), Some(&case.expected));
    let header = input(&case.event, &[]);
    let short = &wire[..wire.len() - 1];
    for mut bytes in [header.as_slice(), short] {
        let closed = fragmented(&mut bytes.chain(Disconnected));
        assert!(closed[1]["error"].is_string());
        let ended = fragmented(&mut bytes);
        assert!(ended[1]["error"].is_string());
    }
}

#[test]
fn incomplete_output_never_reports_a_successful_transfer() {
    let case = vectors().remove(0);

    let invalid = &[0xff, b'\n'][..];
    assert!(wubl_verification::serve(invalid, std::io::sink()).is_err());
    let wire = input(&case.event, &case.files);
    let mut complete = Vec::new();
    wubl_verification::serve(wire.as_slice(), &mut complete).unwrap();
    let mut exact = vec![0; complete.len()];
    wubl_verification::serve(wire.as_slice(), &mut exact[..]).unwrap();
    assert_eq!(exact, complete);
    // A complete JSON object without its newline still leaves the host waiting.
    let request_end = complete.iter().position(|byte| *byte == b'\n').unwrap();
    for size in [0, request_end, complete.len() - 2, complete.len() - 1] {
        let mut partial = vec![0; size];
        assert!(wubl_verification::serve(wire.as_slice(), &mut partial[..]).is_err());
    }
}

#[test]
fn signed_flow_fixtures_bind_bytes_to_one_projection() {
    #[derive(Deserialize)]
    struct Case {
        name: String,
        event: NostrEvent,
        bytes: Option<Vec<u8>>,
        error: Option<String>,
    }
    let cases: Vec<Case> = serde_json::from_str(include_str!("flow-publications.json")).unwrap();
    for case in cases {
        let hash = case.event.tags.iter().find(|t| t[0] == "x").map(|t| &t[1]);
        let blobs: Vec<_> = case
            .bytes
            .map(|bytes| Blob {
                bytes,
                sha256: hash.unwrap().clone(),
            })
            .into_iter()
            .collect();
        let output = run(&input(&case.event, &blobs));
        assert_eq!(output.len(), blobs.len() + 1, "{}", case.name);
        let last = output.last().unwrap();
        if let Some(error) = case.error {
            assert!(
                last["error"].as_str().unwrap().contains(&error),
                "{}",
                case.name
            );
        } else if blobs.is_empty() {
            assert!(last["error"].is_string(), "{}", case.name);
        } else {
            assert_eq!(last["eventId"], case.event.id);
            assert_eq!(last["hash"], *hash.unwrap());
            assert_eq!(last["protocol"], "flow");
            assert_eq!(last["version"], 1);
            if case.event.kind == 1063 {
                assert_eq!(last["projection"], "wasm");
                assert!(last.get("html").is_none());
                assert_eq!(
                    output[0]["servers"],
                    json!(["https://files.invalid/module.wasm"])
                );
            } else {
                assert_eq!(last["projection"], "iframe");
                assert_eq!(last["html"].as_str().unwrap().as_bytes(), blobs[0].bytes);
            }
        }
    }
}
