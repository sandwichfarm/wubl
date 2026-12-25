use super::*;
use serde_json::json;
use tokio::io::{BufWriter, duplex, sink};

fn session() -> Session {
    serde_json::from_value(
        json!({"owner":null,"loopbackOnly":true,"origin":"http://127.0.0.1:1234"}),
    )
    .unwrap()
}

fn commands(input: impl AsyncRead) -> FramedRead<impl AsyncRead, LinesCodec> {
    FramedRead::new(input, LinesCodec::new_with_max_length(MAX_LINE))
}

#[test]
fn hidden_tests_only_allow_numeric_loopback_addresses() {
    let hidden = session();
    assert!(hidden.permits("ws://[::1]:9090/"));
    assert!(hidden.permits("ws://127.0.0.1:9090/"));
    assert!(!hidden.permits("ws://127.0.0.1.example.org/"));
    assert!(!hidden.permits("ws://[::2]/"));
    assert!(!hidden.permits("ws://192.0.2.1/"));
    assert!(!hidden.permits(&format!("ws://127.0.0.1/{}", "x".repeat(2048))));
    let normal: Session = serde_json::from_value(
        json!({"owner":null,"loopbackOnly":false,"origin":"http://127.0.0.1:1234"}),
    )
    .unwrap();
    assert!(normal.permits("wss://public.example.org/"));
}

#[test]
fn only_the_local_document_can_supply_a_handshake_origin() {
    let mut trusted = session();
    assert!(trusted.valid());
    for origin in [
        "invalid",
        "https://127.0.0.1",
        "http://localhost",
        "http://user@127.0.0.1",
        "http://127.0.0.1/other",
        "http://127.0.0.1:1234\r\nAuthorization: forged",
    ] {
        trusted.origin = origin.into();
        assert!(!trusted.valid());
    }
}

#[test]
fn ids_must_fit_the_worker_integer_range_even_for_a_cancellation() {
    for id in [0, 1_u64 << 53] {
        let cancel: Request = serde_json::from_value(json!({"id":id, "job":null})).unwrap();
        assert!(!cancel.valid(0));
    }
}

#[tokio::test]
async fn malformed_or_oversized_input_ends_the_session_without_work() {
    let eof = serve(&b""[..], sink()).await.unwrap_err();
    assert_eq!(eof.kind(), io::ErrorKind::UnexpectedEof);
    let oversize = Err(tokio_util::codec::LinesCodecError::MaxLineLengthExceeded);
    assert!(parse::<Request>(oversize).is_err());
    let oversize = Err(tokio_util::codec::LinesCodecError::MaxLineLengthExceeded);
    assert!(parse::<Session>(oversize).is_err());
    let invalid =
        &b"{\"owner\":\"bad\",\"loopbackOnly\":true,\"origin\":\"http://127.0.0.1:1234\"}\n"[..];
    assert!(serve(invalid, sink()).await.is_err());
    let missing = serve(&b"bad session\n"[..], sink()).await.unwrap_err();
    assert_eq!(missing.kind(), io::ErrorKind::InvalidData);
    let command = &b"{\"owner\":null,\"loopbackOnly\":true,\"origin\":\"http://127.0.0.1:1234\"}\n{\"secret\":\"never accepted\"}\n"[..];
    assert_eq!(
        serve(command, sink()).await.unwrap_err().kind(),
        io::ErrorKind::InvalidData
    );
}

#[tokio::test]
async fn full_session_refuses_new_work_and_shutdown_drops_all_tasks() {
    let mut jobs = Jobs::new(session());
    let job = json!({"url":"invalid","timeout":50,"method":{"op":"count","filters":[{}]}});
    let cmd = json!({"id":1,"job":job});
    let (output, _rx) = mpsc::channel(1);
    jobs.dispatch(serde_json::from_value(cmd.clone()).unwrap(), output.clone())
        .unwrap();
    assert!(
        jobs.dispatch(serde_json::from_value(cmd).unwrap(), output.clone())
            .is_err()
    );
    for id in [1, 1] {
        let cancel = serde_json::from_value(json!({"id":id,"job":null})).unwrap();
        jobs.dispatch(cancel, output.clone()).unwrap();
    }
    let handle = jobs.tasks.spawn(std::future::pending());
    for id in 1..=MAX_JOBS {
        jobs.running.insert(id as u64, handle.clone());
    }
    let job = json!({"url":"ws://127.0.0.1/","timeout":50,"method":{"op":"count","filters":[{}]}});
    let cmd = serde_json::from_value(json!({"id":MAX_JOBS+1,"job":job})).unwrap();
    let (output, _rx) = mpsc::channel(1);
    assert_eq!(
        jobs.dispatch(cmd, output).unwrap_err().kind(),
        io::ErrorKind::OutOfMemory
    );
    drop(jobs);
    tokio::task::yield_now().await;
    assert!(handle.is_finished());
}

#[tokio::test]
async fn failed_task_or_broken_pipe_stops_the_session() {
    let (_open, reader) = duplex(1024);
    let mut jobs = Jobs::new(session());
    jobs.tasks.spawn(async { panic!("simulated task failure") });
    let (output, _peer) = duplex(64);
    assert!(jobs.serve(commands(reader), output).await.is_err());
    let (mut writer, reader) = duplex(1024);
    writer.write_all(b"{\"id\":1,\"job\":{\"url\":\"invalid\",\"timeout\":0,\"method\":{\"op\":\"count\",\"filters\":[]}}}\n").await.unwrap();
    let (output, peer) = duplex(1);
    drop(peer);
    assert!(
        Jobs::new(session())
            .serve(commands(reader), output)
            .await
            .is_err()
    );
    drop(writer);
    for capacity in [1, 128] {
        let (output, peer) = duplex(64);
        drop(peer);
        let (tx, rx) = mpsc::channel(1);
        tx.send(vec![1, 2]).await.unwrap();
        drop(tx);
        assert!(
            drain(rx, BufWriter::with_capacity(capacity, output))
                .await
                .is_err()
        );
    }
}

#[tokio::test]
async fn closed_queue_drains_the_last_frames_in_order() {
    let (tx, rx) = mpsc::channel(2);
    tx.send(vec![1, 2]).await.unwrap();
    tx.send(vec![3]).await.unwrap();
    drop(tx);
    let (output, mut peer) = duplex(64);
    drain(rx, BufWriter::new(output)).await.unwrap();
    let mut bytes = Vec::new();
    tokio::io::AsyncReadExt::read_to_end(&mut peer, &mut bytes)
        .await
        .unwrap();
    assert_eq!(bytes, vec![1, 2, 3]);
}

#[tokio::test]
async fn the_control_pipe_keeps_running_after_cancellation_and_refuses_duplicate_commands() {
    let line = b"{\"id\":1,\"job\":{\"url\":\"invalid\",\"timeout\":0,\"method\":{\"op\":\"count\",\"filters\":[]}}}\n";
    for last in [&b""[..], &b"bad command\n"[..], &line[..]] {
        let (mut writer, reader) = duplex(1024);
        let (output, peer) = duplex(1024);
        let mut jobs = Jobs::new(session());
        jobs.tasks.spawn(std::future::pending()).abort();
        let server = tokio::spawn(jobs.serve(commands(reader), output));
        writer.write_all(line).await.unwrap();
        let mut replies = FramedRead::new(peer, LinesCodec::new());
        let reply = replies.next().await.unwrap().unwrap();
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&reply).unwrap(),
            json!({"id":1,"status":"failed"})
        );
        writer.write_all(last).await.unwrap();
        drop(writer);
        assert_eq!(server.await.unwrap().is_ok(), last.is_empty());
    }
}
