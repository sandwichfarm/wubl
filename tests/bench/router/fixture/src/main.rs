//! Desktop placement. Each process owns one router. Only authenticated
//! control fields and a length use stdio, never PCM or other payload values.

#![forbid(unsafe_code)]

use router_trial::{Host, Router, Teardown};
use serde::Deserialize;
use serde_json::{Value, json};
use std::io::{self, BufRead, Read, Write};

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "lowercase", deny_unknown_fields)]
enum Request {
    Register {
        window: String,
        tag: String,
        hash: String,
        at: u64,
    },
    Endpoint {
        key: u32,
    },
    Route {
        key: u32,
        envelope: Value,
        bytes: Option<usize>,
    },
    Retire {
        key: u32,
    },
    Revoke {
        key: u32,
    },
    Destroy {
        key: u32,
    },
}

struct Pipe;

fn read() -> io::Result<String> {
    let mut line = String::new();
    let received = io::stdin().lock().take(1 << 20).read_line(&mut line)?;
    if received > 0 && !line.ends_with('\n') {
        return Err(io::Error::other("Incomplete control record"));
    }
    Ok(line)
}

fn send(message: &Value) -> io::Result<()> {
    let mut output = io::stdout().lock();
    writeln!(output, "{message}")?;
    output.flush()
}

fn ask(message: &Value) -> bool {
    send(message).is_ok() && read().is_ok_and(|s| s.trim() == "true")
}

impl Host for Pipe {
    fn eligible(&self, window: &str, capability: &str) -> bool {
        ask(&json!({"eligible": window, "capability": capability}))
    }

    fn deliver(&self, window: &str, envelope: Value, attach: bool) -> bool {
        ask(&json!({"deliver": window, "envelope": envelope, "attach": attach}))
    }
}

fn handle(router: &mut Router, request: Request) -> Value {
    match request {
        Request::Register {
            window,
            tag,
            hash,
            at,
        } => return json!(router.register(window, tag, hash, at)),
        Request::Endpoint { key } => return json!(router.endpoint(key)),
        Request::Route {
            key,
            envelope,
            bytes,
        } => router.route(key, &envelope, bytes, &Pipe),
        Request::Retire { key } => router.close(key, Teardown::Retire, &Pipe),
        Request::Revoke { key } => router.close(key, Teardown::Revoke, &Pipe),
        Request::Destroy { key } => router.close(key, Teardown::Destroy, &Pipe),
    }
    Value::Null
}

fn main() -> io::Result<()> {
    let mut router = Router::default();
    loop {
        let line = read()?;
        if line.is_empty() {
            return Ok(());
        }
        let value = handle(&mut router, serde_json::from_str(&line)?);
        send(&json!({"done": value}))?;
    }
}
