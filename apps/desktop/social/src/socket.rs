//! Keep the browser's accounting for object-valued EVENTs that fail typed decoding.
//! The envelope validator in the worker still decides whether any event is admitted.
use crate::handshake::StudioConnector;
use futures_util::{StreamExt, future::BoxFuture};
use rustic_applesauce::{
    Event, Filter,
    relay::{
        ClientMessage, Nip01Codec, PoolConfig, Relay, RelayCapabilities, RelayEvent, RelayFactory,
        RelayIdentity, RelayMessage, RelayPool, ReqAdmissionError, ReqMode, RequestRouter,
        TypedRelaySocket,
    },
    streams::{BoxStream, Driver, DriverError, SendError},
    transport::{
        ManagedSocket, ManagedSocketEvent, ManagedSocketSetupError, managed_socket_with_connector,
    },
};
use serde_json::Value;
use std::sync::Arc;

pub type Pool = RelayPool<Factory>;
pub type Socket = Relay<Codec>;
type Incoming = RelayEvent<ManagedSocketEvent>;

pub struct Factory(Arc<StudioConnector>);

impl Factory {
    pub fn new(origin: &str) -> Self {
        Self(Arc::new(StudioConnector::new(origin)))
    }
}

impl RelayFactory for Factory {
    type Socket = Codec;
    type Error = ManagedSocketSetupError;

    fn create(
        &self,
        identity: &RelayIdentity,
        config: &PoolConfig,
    ) -> Result<(Socket, Driver), Self::Error> {
        let (socket, driver) = managed_socket_with_connector(
            identity.as_str(),
            config.connection_config().clone(),
            self.0.clone(),
        )?;
        let codec = Codec(Nip01Codec::new(socket));
        let driver: Driver = Box::pin(async move { driver.await.map_err(DriverError::from) });
        Ok((Relay::with_config(codec, config.relay_config()), driver))
    }
}

fn rejected(raw: &str) -> Option<RelayMessage> {
    let Value::Array(values) = serde_json::from_str(raw).ok()? else {
        return None;
    };
    let mut fields = values.into_iter();
    if fields.next()? != "EVENT" {
        return None;
    }
    let Value::String(id) = fields.next()? else {
        return None;
    };
    let payload = fields.next()?;
    if !(payload.is_object() || payload.is_array() || payload.is_null()) {
        return None;
    }
    // A packet with extra fields may still carry an intact wire event. Otherwise the
    // empty id is unconditionally invalid and never considered a catalogue candidate.
    let event = serde_json::from_value(payload).unwrap_or_else(|_| Event {
        id: String::new(),
        pubkey: String::new(),
        created_at: 0,
        kind: 0,
        tags: Vec::new(),
        content: String::new(),
        sig: String::new(),
    });
    Some(RelayMessage::Event { id, event })
}

fn account(value: Incoming) -> Incoming {
    if let RelayEvent::DecodeError(error) = &value
        && let Some(message) = rejected(&error.raw)
    {
        return RelayEvent::Message(message);
    }
    value
}

#[derive(Clone)]
pub struct Codec(Nip01Codec<ManagedSocket>);

impl TypedRelaySocket for Codec {
    type ParentEvent = ManagedSocketEvent;

    fn request_router(&self) -> Option<RequestRouter<'_, ManagedSocketEvent>> {
        let route = self
            .0
            .request_router()
            .expect("managed sockets provide per-request delivery");
        // Live history needs the bounded request inbox too. The worker can pause
        // stdout during a burst. send_req keeps the subscription live after EOSE.
        Some(Box::new(move |ids, _| {
            Box::pin(route(ids, ReqMode::Request).map(account))
        }))
    }

    fn observe_relay(&self) -> Option<BoxStream<Incoming>> {
        self.0.observe_relay()
    }
    fn observe_while_active(&self) -> Option<BoxStream<Incoming>> {
        self.0.observe_while_active()
    }
    fn relay_events(&self) -> BoxStream<Incoming> {
        self.0.relay_events()
    }
    fn relay_url(&self) -> &str {
        self.0.relay_url()
    }
    fn reconnect(&self) {
        self.0.reconnect();
    }
    fn send_req(
        &self,
        id: String,
        filters: Vec<Filter>,
        mode: ReqMode,
    ) -> BoxFuture<'static, Result<(), ReqAdmissionError>> {
        self.0.send_req(id, filters, mode)
    }
    fn close_req(&self, id: String) -> Result<(), SendError> {
        self.0.close_req(id)
    }
    fn send_event(&self, event: Event) -> BoxFuture<'static, Result<(), SendError>> {
        self.0.send_event(event)
    }
    fn send_message(&self, message: ClientMessage) -> BoxFuture<'static, Result<(), SendError>> {
        self.0.send_message(message)
    }
    fn try_send_message(&self, message: ClientMessage) -> Result<(), SendError> {
        self.0.try_send_message(message)
    }
    fn capabilities(&self) -> RelayCapabilities {
        self.0.capabilities()
    }
    fn shutdown(&self) {
        self.0.shutdown();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use futures_util::FutureExt;

    fn wire_event(id: &str) -> Event {
        serde_json::from_value(serde_json::json!({
            "id": id, "pubkey":"", "kind":0, "content":"", "sig":"", "tags":[], "created_at":0
        }))
        .unwrap()
    }

    #[test]
    fn unrelated_diagnostics_do_not_consume_a_result() {
        for raw in [
            "broken",
            "{}",
            "[]",
            r#"["NOTICE","bad"]"#,
            r#"["EVENT"]"#,
            r#"["EVENT",12,{}]"#,
            r#"["EVENT","sub"]"#,
            r#"["EVENT","sub",12]"#,
        ] {
            assert!(rejected(raw).is_none());
        }
        for raw in [
            r#"["EVENT","sub",{}]"#,
            r#"["EVENT","sub",null]"#,
            r#"["EVENT","sub",[]]"#,
        ] {
            assert_eq!(
                rejected(raw),
                Some(RelayMessage::Event {
                    id: "sub".into(),
                    event: wire_event("")
                })
            );
        }
    }

    #[test]
    fn an_extra_wire_field_does_not_replace_an_intact_event() {
        let event = wire_event("preserved");
        let raw = serde_json::json!(["EVENT", "other", event, "extension"]).to_string();
        assert_eq!(
            rejected(&raw),
            Some(RelayMessage::Event {
                id: "other".into(),
                event
            })
        );
    }

    #[tokio::test]
    async fn observing_and_reconnecting_cannot_revive_a_stopped_socket() {
        let id = RelayIdentity::try_new("ws://127.0.0.1:8081/").unwrap();
        let invalid = PoolConfig::default().with_connection_config(
            rustic_applesauce::transport::ConnectionConfig {
                command_capacity: 0,
                ..Default::default()
            },
        );
        let factory = Factory::new("http://127.0.0.1:8888");
        assert!(factory.create(&id, &invalid).is_err());
        let (relay, driver) = factory.create(&id, &PoolConfig::default()).unwrap();
        let socket = relay.socket();
        assert_eq!(socket.relay_url(), id.as_str());
        relay.shutdown();
        drop(driver);
        assert!(
            socket
                .relay_events()
                .next()
                .now_or_never()
                .flatten()
                .is_none()
        );
        socket.reconnect();
        assert!(socket.observe_while_active().is_some());
        let event = wire_event("");
        let attempt =
            tokio::time::timeout(std::time::Duration::from_secs(2), socket.send_event(event)).await;
        assert!(attempt.unwrap().is_err());
        assert!(
            socket
                .try_send_message(ClientMessage::Close { id: "sub".into() })
                .is_err()
        );
    }
}
