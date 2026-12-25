use router_trial::MAX_BYTES;
use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdout, Command, Stdio};

struct Desktop {
    child: Child,
    replies: BufReader<ChildStdout>,
}

impl Desktop {
    fn new() -> Self {
        let mut child = Command::new(env!("CARGO_BIN_EXE_router-trial"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let replies = BufReader::new(child.stdout.take().unwrap());
        Self { child, replies }
    }

    fn send(&mut self, command: Value) -> Value {
        writeln!(self.child.stdin.as_mut().unwrap(), "{command}").unwrap();
        let mut text = String::new();
        self.replies.read_line(&mut text).unwrap();
        serde_json::from_str(&text).unwrap()
    }

    fn finish(mut self) -> bool {
        drop(self.child.stdin.take());
        self.child.wait().unwrap().success()
    }

    fn register(&mut self, window: &str) -> Value {
        self.send(json!({"op":"register","window":window,"tag":"same","hash":"same","at":1}))
    }

    fn open(&mut self, target: &Value) -> Value {
        let request = json!({"op":"route","key":1,
            "envelope":{"type":"inc.channel.open","id":"open","target":target}});
        assert_eq!(self.send(request)["eligible"], "left");
        assert_eq!(self.send(json!(true))["eligible"], "right");
        let target = self.send(json!(true));
        assert_eq!(target["deliver"], "right");
        let channel = &target["envelope"]["channelId"];
        assert!(channel.is_string());
        assert_eq!(&self.send(json!(true))["envelope"]["channelId"], channel);
        assert_eq!(self.send(json!(true)), json!({"done":null}));
        channel.clone()
    }
}

#[test]
fn native_authentication_size_and_lifetime() {
    let mut pipe = Desktop::new();
    assert_eq!(pipe.register("left"), json!({"done":1}));
    assert_eq!(pipe.register("right"), json!({"done":2}));
    let done = json!({"done":null});
    assert_eq!(pipe.register("left"), done);
    let lookup = json!({"op":"endpoint","key":2});
    let target = pipe.send(lookup.clone())["done"].clone();
    let channel = pipe.open(&target);
    let mut request = json!({"op":"route", "key":1, "bytes":MAX_BYTES,
        "envelope":{"type":"inc.channel.emit","channelId":channel}});
    let accepted = pipe.send(request.clone());
    assert_eq!(accepted["deliver"], "right");
    assert_eq!(accepted["attach"], true);
    assert!(accepted["envelope"].get("payload").is_none());
    assert_eq!(pipe.send(json!(true)), done);

    request["bytes"] = json!(MAX_BYTES + 1);
    let failed = pipe.send(request.clone());
    assert_eq!(failed["envelope"]["reason"], "delivery failed");
    assert_eq!(failed["attach"], false);
    assert_eq!(pipe.send(json!(true))["deliver"], "right");
    assert_eq!(pipe.send(json!(true)), done);

    for op in ["revoke", "destroy", "retire"] {
        pipe.open(&target);
        let notice = pipe.send(json!({"op":op,"key":2}));
        assert_eq!(notice["deliver"], "left");
        if op == "revoke" {
            assert_eq!(pipe.send(json!(true))["deliver"], "right");
        } else {
            assert_eq!(notice["envelope"]["reason"], "peer destroyed");
        }
        assert_eq!(pipe.send(json!(true)), done);
    }
    assert_eq!(pipe.send(lookup), done);
    assert_eq!(pipe.register("right"), json!({"done":3}));
    request["key"] = json!(2);
    assert_eq!(pipe.send(request), done);
    assert_eq!(pipe.send(json!({"op":"destroy","key":2})), done);
    assert!(pipe.finish());
}

#[test]
fn truncated_control_record_is_not_a_command() {
    let mut pipe = Desktop::new();
    write!(pipe.child.stdin.as_mut().unwrap(), "{{").unwrap();
    assert!(!pipe.finish());
}

#[test]
fn malformed_commands_and_broken_output_end_the_session() {
    for data in [b"\xff\n".as_slice(), b"{\"op\":\"register\"}\n"] {
        let mut pipe = Desktop::new();
        pipe.child.stdin.as_mut().unwrap().write_all(data).unwrap();
        assert!(!pipe.finish());
    }

    let Desktop { mut child, replies } = Desktop::new();
    drop(replies);
    let mut input = child.stdin.take().unwrap();
    writeln!(input, "{}", json!({"op":"endpoint","key":1})).unwrap();
    drop(input);
    assert!(!child.wait().unwrap().success());
}
