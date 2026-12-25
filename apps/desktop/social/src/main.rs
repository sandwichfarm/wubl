//! Native relay I/O for one social session. Standard pipes are the only host capability.
mod handshake;
mod protocol;
mod relay;
mod socket;

use futures_util::StreamExt;
use protocol::{MAX_LINE, Replies, Request, Session, Status};
use socket::Pool;
use std::{collections::HashMap, io, sync::Arc};
use tokio::{
    io::{AsyncRead, AsyncWrite, AsyncWriteExt},
    sync::mpsc,
    task::{AbortHandle, JoinSet},
};
use tokio_util::codec::{FramedRead, LinesCodec};

const MAX_JOBS: usize = 4096;

struct Jobs {
    pool: Pool,
    session: Arc<Session>,
    running: HashMap<u64, AbortHandle>,
    tasks: JoinSet<u64>,
    last: u64,
}

impl Jobs {
    fn dispatch(&mut self, command: Request, output: mpsc::Sender<Vec<u8>>) -> io::Result<()> {
        if !command.valid(self.last) {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let id = command.id;
        let Some(job) = command.job else {
            if let Some(task) = self.running.remove(&id) {
                // Dropping the active request sends CLOSE, including after live EOSE.
                task.abort();
            }
            return Ok(());
        };
        if self.running.len() >= MAX_JOBS {
            return Err(io::ErrorKind::OutOfMemory.into());
        }
        self.last = id;
        let pool = self.pool.clone();
        let session = self.session.clone();
        let task = self.tasks.spawn(async move {
            let replies = Replies { id, output };
            let result = replies.run(pool, &session, job).await;
            replies.finish(result.err().unwrap_or(Status::Done)).await;
            id
        });
        self.running.insert(id, task);
        Ok(())
    }
}

impl Drop for Jobs {
    fn drop(&mut self) {
        self.tasks.abort_all();
        self.pool.shutdown();
    }
}

fn parse<T: serde::de::DeserializeOwned>(
    line: Result<String, tokio_util::codec::LinesCodecError>,
) -> io::Result<T> {
    let text = line.map_err(|_| io::ErrorKind::InvalidData)?;
    serde_json::from_str(&text).map_err(|_| io::ErrorKind::InvalidData.into())
}

async fn serve(input: impl AsyncRead + Unpin, output: impl AsyncWrite + Unpin) -> io::Result<()> {
    let mut commands = FramedRead::new(input, LinesCodec::new_with_max_length(MAX_LINE));
    let session: Session = parse(commands.next().await.ok_or(io::ErrorKind::UnexpectedEof)?)?;
    if !session.valid() {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Jobs::new(session).serve(commands, output).await
}

impl Jobs {
    fn new(session: Session) -> Self {
        Self {
            pool: relay::pool(&session.origin),
            session: Arc::new(session),
            running: HashMap::new(),
            tasks: JoinSet::new(),
            last: 0,
        }
    }

    async fn serve(
        mut self,
        mut commands: FramedRead<impl AsyncRead + Unpin, LinesCodec>,
        output: impl AsyncWrite + Unpin,
    ) -> io::Result<()> {
        let (tx, rx) = mpsc::channel(256);
        let writer = drain(rx, output);
        tokio::pin!(writer);
        loop {
            tokio::select! {
                result = &mut writer => return result,
                command = commands.next() => match command {
                    None => return Ok(()),
                    Some(line) => self.dispatch(parse(line)?, tx.clone())?,
                },
                Some(result) = self.tasks.join_next(), if !self.tasks.is_empty() => match result {
                    Ok(id) => { self.running.remove(&id); }
                    Err(error) if error.is_cancelled() => (),
                    Err(error) => return Err(io::Error::other(error)),
                }
            }
        }
    }
}

// Bounded batches keep the desktop main process out of per-event JSON parsing.
async fn drain(
    mut rx: mpsc::Receiver<Vec<u8>>,
    mut output: impl AsyncWrite + Unpin,
) -> io::Result<()> {
    let mut batch = Vec::new();
    let mut bytes = Vec::new();
    while rx.recv_many(&mut batch, 64).await > 0 {
        bytes.clear();
        for line in batch.drain(..) {
            bytes.extend_from_slice(&line);
        }
        output.write_all(&bytes).await?;
        output.flush().await?;
    }
    Ok(())
}

#[tokio::main(flavor = "multi_thread", worker_threads = 2)]
async fn main() -> io::Result<()> {
    serve(tokio::io::stdin(), tokio::io::stdout()).await
}

#[cfg(test)]
mod tests;
