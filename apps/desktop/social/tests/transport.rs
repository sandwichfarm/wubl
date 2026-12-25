mod support;

use futures_util::SinkExt;
use serde_json::{Value, json};
use std::time::Duration;
use support::{Host, OWNER, Socket, receive, signed, write};
use tokio_tungstenite::tungstenite::Message;

#[tokio::test]
async fn read_and_subscribe_on_one_socket_keep_duplicates_and_cancel_independently() {
    let mut host = Host::new(None).await;
    host.read(1, false).await;
    let mut socket = host.connect().await;
    let request = receive(&mut socket).await;
    assert_eq!(request[0], "REQ");
    assert_eq!(request[2], json!({"kinds":[1],"#t":["example"]}));
    host.read(2, true).await;
    let live = receive(&mut socket).await;
    assert_ne!(request[1], live[1]);

    let mut unverified = signed();
    unverified["content"] = json!("invalid signature");
    for event in [unverified, signed(), signed()] {
        write(&mut socket, json!(["EVENT", request[1], event])).await;
        assert_eq!(host.next().await, json!({"id":1,"value":event}));
    }
    write(&mut socket, json!(["EOSE", request[1]])).await;
    assert_eq!(host.next().await, json!({"id":1,"status":"done"}));
    assert_eq!(receive(&mut socket).await, json!(["CLOSE", request[1]]));

    write(&mut socket, json!(["EOSE", live[1]])).await;
    assert_eq!(host.next().await, json!({"id":2,"value":"EOSE"}));
    let mut giant = signed();
    giant["content"] = json!("x".repeat(65536));
    write(&mut socket, json!(["EVENT", live[1], giant])).await;
    assert_eq!(host.next().await, json!({"id":2,"value":null}));
    write(&mut socket, json!(["EVENT", live[1], signed()])).await;
    assert_eq!(host.next().await, json!({"id":2,"value":signed()}));
    host.send(json!({"id":2,"job":null})).await;
    assert_eq!(receive(&mut socket).await, json!(["CLOSE", live[1]]));
    host.send(json!({"id":2,"job":null})).await;
    host.end(true).await;
}

#[tokio::test]
async fn count_publish_and_timeouts_are_distinct() {
    let mut host = Host::new(Some(OWNER)).await;
    let count = json!({"op":"count","filters":[{"search":"title","until":0}]});
    host.job(1, count.clone(), 10000).await;
    let mut socket = host.connect().await;
    let query = receive(&mut socket).await;
    assert_eq!(query[0], "COUNT");
    assert_eq!(query[2], json!({"search":"title","until":0}));
    write(
        &mut socket,
        json!(["COUNT",query[1],{"count":24,"approximate":true}]),
    )
    .await;
    assert_eq!(
        host.next().await,
        json!({"id":1,"value":{"count":24,"approximate":true}})
    );
    assert_eq!(host.next().await, json!({"id":1,"status":"done"}));
    for (id, accepted) in [(2, true), (3, false)] {
        host.job(id, json!({"op":"publish","event":signed()}), 10000)
            .await;
        let send = receive(&mut socket).await;
        assert_eq!(send, json!(["EVENT", signed()]));
        write(
            &mut socket,
            json!(["OK", signed()["id"], accepted, "relay verdict"]),
        )
        .await;
        assert_eq!(
            host.next().await,
            json!({"id":id,"value":{"ok":accepted,"message":"relay verdict"}})
        );
        assert_eq!(host.next().await, json!({"id":id,"status":"done"}));
    }
    host.job(4, count, 150).await;
    assert_eq!(receive(&mut socket).await[0], "COUNT");
    assert_eq!(host.next().await, json!({"id":4,"status":"timeout"}));
    host.end(true).await;
}

#[tokio::test]
async fn an_oversized_endpoint_is_refused_before_dialing_and_does_not_end_the_session() {
    let mut host = Host::new(None).await;
    let url = format!("{}/{}", host.endpoint(), "x".repeat(2048));
    let method = json!({"op":"count", "filters":[{}]});
    host.send(json!({"id":1, "job":{"url":url, "timeout":30000, "method":method}}))
        .await;
    assert_eq!(host.next().await, json!({"id":1,"status":"failed"}));
    // The first accepted handshake must be the subsequent valid read.
    host.read(2, false).await;
    let mut socket = host.connect().await;
    let request = receive(&mut socket).await;
    assert_eq!(request[0], "REQ");
    write(&mut socket, json!(["EOSE", request[1]])).await;
    assert_eq!(host.next().await, json!({"id":2,"status":"done"}));
    host.end(true).await;
}

#[tokio::test]
async fn invalid_destinations_unapproved_events_and_reused_ids_fail_closed() {
    for owner in [
        None,
        Some("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"),
    ] {
        let mut host = Host::new(owner).await;
        host.job(1, json!({"op":"publish","event":signed()}), 10000)
            .await;
        assert_eq!(host.next().await, json!({"id":1,"status":"failed"}));
        host.end(true).await;
    }
    let mut host = Host::new(Some(OWNER)).await;
    for (id, change) in [
        ("content", json!("tampered")),
        ("kind", json!(22242)),
        ("kind", json!(24242)),
        ("kind", json!(9734)),
        ("tags", json!([[]])),
        ("content", json!("x".repeat(65536))),
        ("tags", json!([["d", "x".repeat(65536)]])),
    ]
    .into_iter()
    .enumerate()
    {
        let (key, value) = change;
        let mut event = signed();
        event[key] = value;
        host.job(id as u64 + 1, json!({"op":"publish","event":event}), 10000)
            .await;
        assert_eq!(host.next().await["status"], "failed");
    }
    let invalid =
        json!({"url":"https://127.0.0.1","timeout":50,"method":{"op":"count","filters":[{}]}});
    host.send(json!({"id":8,"job":invalid})).await;
    assert_eq!(host.next().await["status"], "failed");
    host.job(9, json!({"op":"count","filters":[{}]}), 600001)
        .await;
    assert_eq!(host.next().await["status"], "failed");
    host.send(json!({"id":9,"job":invalid})).await;
    host.end(false).await;
    Host::new(Some("malformed key")).await.end(false).await;
}

#[tokio::test]
async fn refusal_of_authentication_cannot_be_mistaken_for_eose() {
    let mut host = Host::new(None).await;
    host.read(1, false).await;
    let mut socket = host.connect().await;
    let request = receive(&mut socket).await;
    write(
        &mut socket,
        json!(["CLOSED", request[1], "auth-required: sign in"]),
    )
    .await;
    assert_eq!(host.next().await, json!({"id":1,"status":"failed"}));
    host.end(true).await;
}

async fn history(socket: &mut Socket, request: &Value, mut event: Value, count: usize) {
    for index in 0..count {
        event["id"] = Value::String(format!("{index:064x}"));
        let frame = json!(["EVENT", request[1], event]);
        socket.feed(Message::text(frame.to_string())).await.unwrap();
    }
    write(socket, json!(["EOSE", request[1]])).await;
}

#[tokio::test]
async fn burst_read_with_a_competing_subscription_and_a_slow_consumer_loses_no_ids() {
    let mut host = Host::new(None).await;
    host.read(1, false).await;
    let mut socket = host.connect().await;
    let request = receive(&mut socket).await;
    host.read(2, true).await;
    let live = receive(&mut socket).await;
    let producer = tokio::spawn(async move {
        history(&mut socket, &request, signed(), 5000).await;
        write(&mut socket, json!(["EOSE", live[1]])).await;
        write(&mut socket, json!(["EVENT", live[1], signed()])).await;
        socket
    });
    tokio::time::sleep(Duration::from_millis(150)).await;
    let mut received = 0;
    let mut done = false;
    let mut after_eose = false;
    let mut continued = false;
    while !done || !continued {
        let frame = host.next().await;
        match (frame["id"].as_u64(), frame["status"].as_str()) {
            (Some(1), None) => {
                assert_eq!(frame["value"]["id"], format!("{received:064x}"));
                received += 1;
            }
            (Some(1), Some("done")) => done = true,
            (Some(2), None) if frame["value"] == "EOSE" => after_eose = true,
            (Some(2), None) if after_eose && frame["value"] == signed() => continued = true,
            _ => panic!("unexpected reply after {received} events: {frame}"),
        }
    }
    assert_eq!(received, 5000);
    let mut socket = producer.await.unwrap();
    host.send(json!({"id":2,"job":null})).await;
    for _ in 0..2 {
        assert_eq!(receive(&mut socket).await[0], "CLOSE");
    }
    host.end(true).await;
}

#[tokio::test]
async fn live_history_survives_backpressure_and_continues_after_eose_and_reconnect() {
    let mut host = Host::new(None).await;
    host.read(1, true).await;
    let mut socket = host.connect().await;
    let request = receive(&mut socket).await;
    let producer = tokio::spawn(async move {
        let mut event = signed();
        event["content"] = json!("x".repeat(2048));
        history(&mut socket, &request, event, 1000).await;
        write(&mut socket, json!(["EVENT", request[1], signed()])).await;
        (socket, request)
    });

    // The desktop pauses stdout until the worker has processed outstanding chunks.
    tokio::time::sleep(Duration::from_millis(150)).await;
    for index in 0..1000 {
        let frame = host.next().await;
        assert_eq!(frame["id"], 1);
        assert_eq!(frame["value"]["id"], format!("{index:064x}"), "{frame}");
    }
    assert_eq!(host.next().await, json!({"id":1,"value":"EOSE"}));
    assert_eq!(host.next().await, json!({"id":1,"value":signed()}));

    let (first, original) = producer.await.unwrap();
    drop(first);
    let mut second = host.connect().await;
    let retried = receive(&mut second).await;
    assert_eq!(retried[0], "REQ");
    assert_eq!(retried[2], original[2]);
    write(&mut second, json!(["EOSE", retried[1]])).await;
    write(&mut second, json!(["EVENT", retried[1], signed()])).await;
    assert_eq!(host.next().await, json!({"id":1,"value":"EOSE"}));
    assert_eq!(host.next().await, json!({"id":1,"value":signed()}));
    host.send(json!({"id":1,"job":null})).await;
    assert_eq!(receive(&mut second).await, json!(["CLOSE", retried[1]]));
    host.end(true).await;
}

#[tokio::test]
async fn malformed_objects_still_charge_the_correct_subscription_budget() {
    let mut host = Host::new(None).await;
    host.read(1, false).await;
    let mut socket = host.connect().await;
    let request = receive(&mut socket).await;
    write(&mut socket, json!(["EVENT", "not-this-subscription", {}])).await;
    write(&mut socket, json!(["EVENT", request[1], "not an object"])).await;
    for payload in [json!({"kind":1}), Value::Null, json!([])] {
        write(&mut socket, json!(["EVENT", request[1], payload])).await;
        let reply = host.next().await;
        assert_eq!(reply["id"], 1);
        assert_eq!(reply["value"]["id"], "");
    }
    write(&mut socket, json!(["EVENT", request[1], signed(), "extra"])).await;
    assert_eq!(host.next().await, json!({"id":1,"value":signed()}));
    write(&mut socket, json!(["EOSE", request[1]])).await;
    assert_eq!(host.next().await, json!({"id":1,"status":"done"}));
    host.end(true).await;
}

#[tokio::test]
async fn publishing_without_acknowledgement_never_replays_the_event() {
    let mut host = Host::new(Some(OWNER)).await;
    host.job(1, json!({"op":"publish","event":signed()}), 500)
        .await;
    let mut socket = host.connect().await;
    assert_eq!(receive(&mut socket).await, json!(["EVENT", signed()]));
    assert_eq!(host.next().await, json!({"id":1,"status":"timeout"}));
    host.read(2, false).await;
    let request = receive(&mut socket).await;
    assert_eq!(request[0], "REQ");
    write(&mut socket, json!(["EOSE", request[1]])).await;
    assert_eq!(host.next().await, json!({"id":2,"status":"done"}));
    host.end(true).await;
}

#[tokio::test]
async fn live_authentication_failure_after_eose_is_not_silently_completed() {
    let mut host = Host::new(None).await;
    host.read(1, true).await;
    let mut socket = host.connect().await;
    let request = receive(&mut socket).await;
    write(&mut socket, json!(["EOSE", request[1]])).await;
    assert_eq!(host.next().await, json!({"id":1,"value":"EOSE"}));
    write(
        &mut socket,
        json!(["CLOSED", request[1], "auth-required: sign in"]),
    )
    .await;
    assert_eq!(host.next().await, json!({"id":1,"status":"failed"}));
    host.end(true).await;
}

#[tokio::test]
async fn a_disconnected_finite_request_reconnects_with_the_same_filters() {
    let mut host = Host::new(None).await;
    host.read(1, false).await;
    let mut first = host.connect().await;
    let request = receive(&mut first).await;
    drop(first);
    let mut second = host.connect().await;
    let retried = receive(&mut second).await;
    assert_eq!(retried[0], "REQ");
    assert_eq!(retried[2], request[2]);
    write(&mut second, json!(["EOSE", retried[1]])).await;
    assert_eq!(host.next().await, json!({"id":1,"status":"done"}));
    host.end(true).await;
}
