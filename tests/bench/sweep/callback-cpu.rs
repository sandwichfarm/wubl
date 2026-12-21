// Disposable macOS measurement helper. This module is never linked by the app.
use std::io::Write;
use std::sync::{mpsc, OnceLock};
use std::time::{Duration, Instant};

type Sample = (u64, u64, u64, u64, u64);
static SEND: OnceLock<mpsc::SyncSender<Sample>> = OnceLock::new();

pub fn thread_ns() -> u64 {
    let mut stamp = libc::timespec {
        tv_sec: 0,
        tv_nsec: 0,
    };
    // SAFETY: stamp is a valid, writable timespec for the duration of this call.
    let rc = unsafe { libc::clock_gettime(libc::CLOCK_THREAD_CPUTIME_ID, &mut stamp) };
    assert_eq!(rc, 0);
    stamp.tv_sec as u64 * 1_000_000_000 + stamp.tv_nsec as u64
}

pub fn install() {
    assert!(
        std::env::args().any(|a| a == "--test-clock"),
        "simulated driver only"
    );
    if std::env::args().any(|a| a == "--list-devices") {
        return;
    }
    let file = std::env::var_os("WUBL_CALLBACK_SAMPLE_FILE").expect("supply a fresh output file");
    let mut file = std::fs::File::create_new(file).expect("create callback log");
    // Verify that a sleep advances the wall clock without charging this thread.
    let begin = Instant::now();
    let cpu = thread_ns();
    std::thread::sleep(Duration::from_millis(12));
    let idle = thread_ns() - cpu;
    let wall = begin.elapsed().as_nanos();
    assert!(wall > idle as u128 * 2);
    writeln!(file, "sleep,{wall},{idle}").unwrap();
    let (send, receive) = mpsc::sync_channel(256);
    SEND.set(send).unwrap();
    std::thread::spawn(move || {
        for (frame, index, ns, cpu, misses) in receive {
            writeln!(file, "{frame},{index},{ns},{cpu},{misses}").unwrap();
        }
    });
}

pub fn record(frame: u64, index: u64, elapsed: Duration, cpu_start: u64, misses: u64) {
    let cpu = thread_ns() - cpu_start;
    let ns = elapsed.as_nanos() as u64;
    if ns >= 500_000 || index.is_multiple_of(256) {
        // The helper fails the experiment if the queue fills. Never wait for disk.
        SEND.get()
            .unwrap()
            .try_send((frame, index, ns, cpu, misses))
            .unwrap();
    }
}
