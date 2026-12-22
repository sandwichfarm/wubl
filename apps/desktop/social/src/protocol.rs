//! One public account id, then one command per line. A missing job cancels its id.
//! Replies carry a single value or a terminal status. Only the worker parses them.
use rustic_applesauce::{Event, Filter};
use serde::{Deserialize, Serialize};
use tokio::sync::mpsc;
use wubl_community::{allow_publish, fits_envelope};

pub const MAX_LINE: usize = 8 << 20;
const MAX_EVENT: usize = 1 << 16;
const MAX_ID: u64 = (1 << 53) - 1;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Session {
    owner: Option<String>,
    pub origin: String,
    #[serde(rename = "loopbackOnly")]
    loopback_only: bool,
}

impl Session {
    pub fn permits(&self, address: &str) -> bool {
        address.len() <= 2048
            && (!self.loopback_only
                || url::Url::parse(address).is_ok_and(|url| match url.host() {
                    Some(url::Host::Ipv4(host)) => host.is_loopback(),
                    Some(url::Host::Ipv6(host)) => host.is_loopback(),
                    _ => false,
                }))
    }

    pub fn valid(&self) -> bool {
        url::Url::parse(&self.origin).is_ok_and(|url| {
            url.scheme() == "http"
                && url.host_str() == Some("127.0.0.1")
                && url.origin().ascii_serialization() == self.origin
        }) && self.owner.as_ref().is_none_or(|key| {
            key.len() == 64 && key.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
        })
    }

    pub fn approved(&self, event: &Event) -> bool {
        self.owner.as_ref() == Some(&event.pubkey)
            && u32::try_from(event.kind).is_ok_and(allow_publish)
            && fits_envelope(event.content.len())
            && event.tags.iter().all(|tag| !tag.is_empty())
            && serde_json::to_vec(event).is_ok_and(|bytes| fits_envelope(bytes.len()))
            && rustic_applesauce::signers::verify_event(event)
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    pub id: u64,
    pub job: Option<Job>,
}

impl Request {
    pub fn valid(&self, last: u64) -> bool {
        (1..=MAX_ID).contains(&self.id) && (self.job.is_none() || self.id > last)
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Job {
    pub url: String,
    pub timeout: u64,
    pub method: Method,
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "lowercase", deny_unknown_fields)]
pub enum Method {
    Read { filters: Vec<Filter>, live: bool },
    Count { filters: Vec<Filter> },
    Publish { event: Event },
}

#[derive(Clone, Copy, Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Status {
    Done,
    Failed,
    Timeout,
}

#[derive(Serialize)]
#[serde(untagged)]
pub enum Value {
    Event(Event),
    Eose(&'static str),
    Count { count: u64, approximate: bool },
    Ack { ok: bool, message: String },
    Invalid,
}

#[derive(Serialize)]
#[serde(untagged)]
enum Frame {
    Item { id: u64, value: Value },
    End { id: u64, status: Status },
}

impl Frame {
    fn encode(&self) -> Vec<u8> {
        // Only plain strings, integers, booleans and arrays reach this serializer.
        let mut line = serde_json::to_vec(self).expect("a typed reply is JSON");
        line.push(b'\n');
        line
    }
}

pub struct Replies {
    pub id: u64,
    pub output: mpsc::Sender<Vec<u8>>,
}

impl Replies {
    pub async fn emit(&self, value: Value) -> Result<(), Status> {
        let id = self.id;
        let mut bytes = Frame::Item { id, value }.encode();
        if bytes.len() > MAX_EVENT + 64 {
            // Charge the worker's invalid-event budget without forwarding a giant frame.
            bytes = Frame::Item {
                id,
                value: Value::Invalid,
            }
            .encode();
        }
        self.output.send(bytes).await.map_err(|_| Status::Failed)
    }

    pub async fn finish(&self, status: Status) {
        let bytes = Frame::End {
            id: self.id,
            status,
        }
        .encode();
        // A dropped reader is a session shutdown.
        let _ = self.output.send(bytes).await;
    }
}
