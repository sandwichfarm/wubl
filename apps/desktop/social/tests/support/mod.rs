use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use std::process::Stdio;
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines},
    net::{TcpListener, TcpStream},
    process::{Child, ChildStdout, Command},
    time::{Duration, timeout},
};
use tokio_tungstenite::{
    WebSocketStream, accept_hdr_async,
    tungstenite::{Message, handshake::server::Request},
};

pub type Socket = WebSocketStream<TcpStream>;
const DEADLINE: Duration = Duration::from_secs(15);
const ORIGIN: &str = "http://127.0.0.1:37125";
pub const OWNER: &str = "1b84c5567b126440995d3ed5aaba0565d71e1834604819ff9c17f5e9d5dd078f";

pub fn signed() -> Value {
    // Produced with nostr-tools. No private material enters the helper.
    json!({
        "kind":1, "created_at":1760000000, "tags":[["t","example"]], "content":"fixture",
        "pubkey":OWNER,
        "id":"78fbaee0f5b105a113fc3e3e872878f26588ae5840fc1cdb2bedb643a790cee5",
        "sig":"db8008d0ce959c142e2610545a3bfd06be7f7f67dbcc9ddeda4df015931debd85906cf1224524133088aebe5a6ba0b2470e9f6b76d5978a6b1bda4c46e1c58a6"
    })
}

pub struct Host {
    child: Child,
    replies: Lines<BufReader<ChildStdout>>,
    listener: TcpListener,
}

impl Host {
    pub async fn new(owner: Option<&str>) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut child = Command::new(env!("CARGO_BIN_EXE_wubl-relay"))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .unwrap();
        let replies = BufReader::new(child.stdout.take().unwrap()).lines();
        let mut host = Self {
            child,
            replies,
            listener,
        };
        host.send(json!({"owner":owner, "loopbackOnly":true, "origin":ORIGIN}))
            .await;
        host
    }

    pub async fn send(&mut self, value: Value) {
        let line = format!("{value}\n");
        self.child
            .stdin
            .as_mut()
            .unwrap()
            .write_all(line.as_bytes())
            .await
            .unwrap();
    }

    pub fn endpoint(&self) -> String {
        format!("ws://{}", self.listener.local_addr().unwrap())
    }

    pub async fn job(&mut self, id: u64, method: Value, timeout: u64) {
        let url = format!("{}/sub/path?source=test", self.endpoint());
        self.send(json!({"id":id, "job":{"url":url, "timeout":timeout, "method":method}}))
            .await;
    }

    pub async fn read(&mut self, id: u64, live: bool) {
        self.job(
            id,
            json!({"op":"read","live":live,"filters":[{"kinds":[1],"#t":["example"]}]}),
            30000,
        )
        .await;
    }

    pub async fn connect(&self) -> Socket {
        let (socket, _) = timeout(DEADLINE, self.listener.accept())
            .await
            .unwrap()
            .unwrap();
        let accept = accept_hdr_async(socket, |request: &Request, response| {
            assert_eq!(request.headers()["origin"], ORIGIN);
            assert_eq!(
                request.uri().path_and_query().unwrap(),
                "/sub/path?source=test"
            );
            Ok(response)
        });
        timeout(DEADLINE, accept).await.unwrap().unwrap()
    }

    pub async fn next(&mut self) -> Value {
        let line = timeout(DEADLINE, self.replies.next_line())
            .await
            .unwrap()
            .unwrap()
            .expect("relay helper exited");
        serde_json::from_str(&line).unwrap()
    }

    pub async fn end(mut self, success: bool) {
        self.child.stdin.take();
        assert_eq!(
            timeout(DEADLINE, self.child.wait())
                .await
                .unwrap()
                .unwrap()
                .success(),
            success
        );
    }
}

pub async fn receive(socket: &mut Socket) -> Value {
    let frame = timeout(DEADLINE, socket.next())
        .await
        .unwrap()
        .expect("socket closed")
        .unwrap();
    serde_json::from_str(frame.to_text().unwrap()).unwrap()
}

pub async fn write(socket: &mut Socket, frame: Value) {
    socket.send(Message::text(frame.to_string())).await.unwrap();
}
