//! Direct connections use the Studio document's origin and the OS certificate
//! verifier. The library owns deadlines, handshake limits, frames and teardown.
use futures_util::future::BoxFuture;
use rustic_applesauce::transport::{
    BoxTransport, ConnectionError, TransportConnector, WebSocketConfig, websocket::adapt_stream,
};
use rustls::ClientConfig;
use rustls_platform_verifier::ConfigVerifierExt;
use std::sync::{Arc, OnceLock};
use tokio_tungstenite::{
    Connector, connect_async_tls_with_config,
    tungstenite::{
        client::IntoClientRequest,
        http::{HeaderValue, header::ORIGIN},
    },
};

pub struct StudioConnector {
    origin: HeaderValue,
    verifier: OnceLock<Result<Arc<ClientConfig>, ConnectionError>>,
}

fn failed(_: impl std::fmt::Display) -> ConnectionError {
    ConnectionError::Connect("WebSocket handshake failed".into())
}

fn platform_tls() -> Result<Arc<ClientConfig>, ConnectionError> {
    ClientConfig::with_platform_verifier()
        .map(Arc::new)
        .map_err(failed)
}

impl StudioConnector {
    pub fn new(origin: &str) -> Self {
        Self {
            origin: origin.parse().expect("validated local Studio origin"),
            verifier: OnceLock::new(),
        }
    }
}

impl TransportConnector for StudioConnector {
    fn connect(&self, url: Arc<str>) -> BoxFuture<'static, Result<BoxTransport, ConnectionError>> {
        self.connect_with_config(url, WebSocketConfig::default())
    }

    fn connect_with_config(
        &self,
        url: Arc<str>,
        config: WebSocketConfig,
    ) -> BoxFuture<'static, Result<BoxTransport, ConnectionError>> {
        let origin = self.origin.clone();
        let tls = url
            .starts_with("wss://")
            .then(|| self.verifier.get_or_init(platform_tls).clone());
        Box::pin(async move {
            let limits = config.try_tungstenite().map_err(failed)?;
            let mut request = url.as_ref().into_client_request().map_err(failed)?;
            request.headers_mut().insert(ORIGIN, origin);
            let connector = match tls {
                Some(config) => Connector::Rustls(config?),
                None => Connector::Plain,
            };
            let (socket, _) =
                connect_async_tls_with_config(request, Some(limits), false, Some(connector))
                    .await
                    .map_err(failed)?;
            Ok(adapt_stream(socket))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::TcpListener,
        time::{Duration, timeout},
    };

    #[tokio::test]
    async fn handshake_setup_rejects_bad_limits_urls_and_unavailable_verification() {
        let connector = StudioConnector::new("http://127.0.0.1:3000");
        let limits = WebSocketConfig {
            max_message_size: 0,
            ..Default::default()
        };
        let invalid = connector.connect_with_config("ws://127.0.0.1/".into(), limits);
        assert_eq!(invalid.await.err(), Some(failed("invalid limits")));
        assert_eq!(
            connector.connect("not a URL".into()).await.err(),
            Some(failed("invalid URL"))
        );
        connector
            .verifier
            .set(Err(ConnectionError::ConnectTimeout))
            .unwrap();
        let refused = connector.connect("wss://127.0.0.1/".into());
        assert_eq!(refused.await.err(), Some(ConnectionError::ConnectTimeout));
    }

    #[tokio::test]
    async fn a_plain_loopback_connection_does_not_initialize_the_trust_store() {
        let connector = StudioConnector::new("http://127.0.0.1:3000");
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url: Arc<str> = format!("ws://{}/", listener.local_addr().unwrap()).into();
        let accept = async {
            let (socket, _) = listener.accept().await.unwrap();
            tokio_tungstenite::accept_async(socket).await.unwrap()
        };
        let run = async {
            let (client, _server) = tokio::join!(connector.connect(url), accept);
            assert!(client.is_ok());
        };
        timeout(Duration::from_secs(5), run).await.unwrap();
        assert!(connector.verifier.get().is_none());
    }

    #[tokio::test]
    async fn encrypted_connections_do_not_fall_back_to_plaintext() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url: Arc<str> = format!("wss://{}/", listener.local_addr().unwrap()).into();
        let connector = StudioConnector::new("http://127.0.0.1:3000");
        let probe = async {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut header = [0; 2];
            socket.read_exact(&mut header).await.unwrap();
            assert_eq!(header, [22, 3]); // TLS handshake record.
            socket.shutdown().await.unwrap();
        };
        let attempt = async {
            let (result, ()) = tokio::join!(connector.connect(url), probe);
            assert_eq!(result.err(), Some(failed("TLS failure")));
        };
        timeout(Duration::from_secs(5), attempt).await.unwrap();
        assert!(connector.verifier.get().unwrap().is_ok());
    }
}
