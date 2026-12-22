//! Per-relay operations only. The social worker retains routing, approval, validation,
//! duplicate accounting, feed limits and timers. No relay group deduplicates events here.
use crate::protocol::{Job, Method, Replies, Session, Status, Value};
use crate::socket::{Factory, Pool, Socket};
use futures_util::{Stream, StreamExt, TryStreamExt};
use rustic_applesauce::{
    Filter,
    relay::{
        AuthRequirement, PoolConfig, RelayAuthOptions, RelayClientError, RelayCountOptions,
        RelayOptions, RelayPublishOptions, RelayRequestOptions, RelaySubscriptionOptions,
        RetryPolicy, SubscriptionEvent,
    },
    transport::ManagedSocketEvent,
};
use std::time::Duration;

const EVENT_TIMEOUT: Duration = Duration::from_secs(60);

pub fn pool(origin: &str) -> Pool {
    let config = PoolConfig::default().with_relay_options(RelayOptions {
        keep_alive: Duration::from_secs(1),
        event_timeout: EVENT_TIMEOUT,
        ..Default::default()
    });
    let (pool, driver) =
        Pool::new(Factory::new(origin), config).expect("static pool configuration is valid");
    tokio::spawn(driver);
    pool
}

fn auth() -> RelayAuthOptions {
    RelayAuthOptions {
        wait_for_auth: AuthRequirement::Disabled,
        ..Default::default()
    }
}

fn reconnect(retries: usize) -> RetryPolicy {
    RetryPolicy {
        retries,
        ..Default::default()
    }
}

impl From<RelayClientError<ManagedSocketEvent>> for Status {
    fn from(error: RelayClientError<ManagedSocketEvent>) -> Self {
        use RelayClientError::*;
        match error {
            Timeout(_) | CountTimeout(_) | FirstResponseTimeout(_) | EventTimeout(_) => {
                Status::Timeout
            }
            // Includes transport failure, refused AUTH and lag. Never infer EOSE from a gap.
            _ => Status::Failed,
        }
    }
}

type Response<T> = Result<T, RelayClientError<ManagedSocketEvent>>;

fn first<T>(value: Option<Response<T>>) -> Result<T, Status> {
    match value {
        Some(Ok(response)) => Ok(response),
        Some(Err(error)) => Err(error.into()),
        None => Err(Status::Failed),
    }
}

impl Replies {
    pub async fn run(&self, pool: Pool, session: &Session, job: Job) -> Result<(), Status> {
        if !session.permits(&job.url) || !(1..=600_000).contains(&job.timeout) {
            return Err(Status::Failed);
        }
        let timeout = Duration::from_millis(job.timeout);
        let pooled = pool.relay(job.url).map_err(|_| Status::Failed)?;
        // One consumer per operation. Avoid the extra pooled multicast queue.
        let relay = pooled.as_relay();
        match job.method {
            Method::Read {
                filters,
                live: true,
            } => self.live(relay, filters).await,
            Method::Read {
                filters,
                live: false,
            } => self.read(relay, filters, timeout).await,
            Method::Count { filters } => self.count(relay, filters, timeout).await,
            Method::Publish { event } => {
                if !session.approved(&event) {
                    return Err(Status::Failed);
                }
                let options = RelayPublishOptions {
                    auth: auth(),
                    retries: RetryPolicy::never(),
                    event_timeout: EVENT_TIMEOUT,
                    timeout: Some(timeout),
                };
                let mut send = relay.publish_with_options(event, options).activate();
                let ack = first(send.next().await)?;
                self.emit(Value::Ack {
                    ok: ack.accepted,
                    message: ack.message.chars().take(512).collect(),
                })
                .await
            }
        }
    }

    async fn read(
        &self,
        relay: &Socket,
        filters: Vec<Filter>,
        timeout: Duration,
    ) -> Result<(), Status> {
        let options = RelayRequestOptions {
            auth: auth(),
            reconnect: reconnect(1),
            timeout: Some(timeout),
            ..Default::default()
        };
        let events = relay.request_with_options(filters, options).activate();
        self.forward(events.map_ok(SubscriptionEvent::Event)).await
    }

    async fn live(&self, relay: &Socket, filters: Vec<Filter>) -> Result<(), Status> {
        let options = RelaySubscriptionOptions {
            auth: auth(),
            reconnect: reconnect(2),
            ..Default::default()
        };
        self.forward(relay.subscription_with_options(filters, options).activate())
            .await
    }

    async fn forward(
        &self,
        mut events: impl Stream<Item = Response<SubscriptionEvent>> + Unpin,
    ) -> Result<(), Status> {
        while let Some(event) = events.next().await {
            let item = match event? {
                SubscriptionEvent::Event(event) => Value::Event(event),
                SubscriptionEvent::Eose => Value::Eose("EOSE"),
                SubscriptionEvent::Closed { .. } => break,
            };
            self.emit(item).await?;
        }
        Ok(())
    }

    async fn count(
        &self,
        relay: &Socket,
        filters: Vec<Filter>,
        timeout: Duration,
    ) -> Result<(), Status> {
        let options = RelayCountOptions {
            auth: auth(),
            retries: RetryPolicy::never(),
            timeout: Some(timeout),
            ..Default::default()
        };
        let mut responses = relay.count_with_options(filters, options).activate();
        let response = first(responses.next().await)?;
        self.emit(Value::Count {
            count: response.count,
            approximate: response.approximate.unwrap_or_default(),
        })
        .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use futures_util::stream;
    use tokio::sync::mpsc;

    #[tokio::test]
    async fn rejects_empty_or_lost_results_and_closes_without_fabricating_eose() {
        assert_eq!(first::<u32>(None), Err(Status::Failed));
        assert_eq!(first(Some(Ok(7u32))), Ok(7u32));
        assert_eq!(
            first::<u32>(Some(Err(RelayClientError::Lagged { missed: 3 }))),
            Err(Status::Failed)
        );
        let (output, mut rx) = mpsc::channel(4);
        let replies = Replies { id: 1, output };
        let closed = stream::iter(vec![Ok(SubscriptionEvent::Closed {
            message: "end".to_string(),
        })]);
        assert_eq!(replies.forward(closed).await, Ok(()));
        assert!(rx.try_recv().is_err());
        let event = serde_json::from_value(serde_json::json!({
            "id": "", "pubkey":"", "kind":0, "content":"", "sig":"", "tags":[], "created_at":0
        }))
        .unwrap();
        let results = stream::iter(vec![
            Ok(SubscriptionEvent::Event(event)),
            Ok(SubscriptionEvent::Eose),
        ]);
        replies.forward(results).await.unwrap();
        assert!(rx.try_recv().is_ok());
        assert!(rx.try_recv().is_ok());
        let lost = stream::iter(vec![Err(RelayClientError::Lagged { missed: 1 })]);
        assert_eq!(replies.forward(lost).await, Err(Status::Failed));
        drop(rx);
        let active = stream::iter(vec![Ok(SubscriptionEvent::Eose)]);
        assert_eq!(replies.forward(active).await, Err(Status::Failed));
    }
}
