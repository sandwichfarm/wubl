//! The desktop's opt-in synchronous DSP path. Stdin validates requests and a
//! setup thread prepares Wasm instances. Only the callback runs their DSP state.

use serde::Deserialize;

#[derive(Deserialize)]
#[cfg_attr(not(feature = "wasm-dsp"), allow(dead_code))]
#[serde(tag = "t", deny_unknown_fields)]
pub enum Request {
    #[serde(rename = "dspOpen")]
    Open {
        track: usize,
        token: u64,
        stages: Vec<StageSpec>,
    },
    #[serde(rename = "dspBlock")]
    Block {
        track: usize,
        token: u64,
        t0: u64,
        events: Vec<Vec<WireEvent>>,
    },
    #[serde(rename = "dspLive")]
    Live {
        track: usize,
        token: u64,
        event: LiveEvent,
    },
    #[serde(rename = "dspClose")]
    Close {
        track: usize,
        token: u64,
        until: Option<u64>,
    },
}

impl Request {
    pub fn identity(&self) -> (usize, u64) {
        match self {
            Self::Open { track, token, .. }
            | Self::Block { track, token, .. }
            | Self::Live { track, token, .. }
            | Self::Close { track, token, .. } => (*track, *token),
        }
    }
}

#[derive(Deserialize)]
#[cfg_attr(not(feature = "wasm-dsp"), allow(dead_code))]
#[serde(deny_unknown_fields)]
pub struct StageSpec {
    kind: Kind,
    params: Vec<f64>,
}

#[derive(Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "kebab-case")]
enum Kind {
    Poly,
    FxSaturate,
}

#[derive(Deserialize)]
#[cfg_attr(not(feature = "wasm-dsp"), allow(dead_code))]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum WireEvent {
    On { t: u64, note: f64, vel: f64 },
    Off { t: u64, note: f64 },
    Param { t: u64, id: String, value: f64 },
    Panic { t: u64 },
    Data { t: u64, data: serde_json::Value },
}

#[derive(Deserialize)]
#[cfg_attr(not(feature = "wasm-dsp"), allow(dead_code))]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum LiveEvent {
    On { note: f64, vel: f64 },
    Off { note: f64 },
    Panic,
    Data { data: serde_json::Value },
}

#[cfg(feature = "wasm-dsp")]
mod runtime {
    use super::*;
    use crate::mixer::{Pipes, Samples, B, DSP_QUANTUM, MAX_SAFE_INT, RATE, SLOTS, TRACKS};
    use crossbeam_queue::ArrayQueue;
    use serde_json::{json, Value};
    use std::{
        sync::{
            atomic::{
                AtomicBool, AtomicU64, AtomicUsize,
                Ordering::{AcqRel, Acquire, Relaxed, Release},
            },
            mpsc::{self, Receiver, SyncSender},
            Arc, Mutex,
        },
        thread,
        time::{Duration, Instant},
    };
    use wubl_dsp_wasmtime::{WasmDeviceKind, WasmDspEngine, WasmKernel};

    const MAX_STAGES: usize = 9;
    const MAX_EVENTS: usize = 128;
    const MAX_LIVE_EVENTS: usize = 32;
    // Every track may have an old chain draining while its successor starts.
    const MAX_CHAINS: usize = TRACKS * 2;
    const RECLAIM_INTERVAL: Duration = Duration::from_millis(10);
    const QUEUE_CAPACITY: usize = 256;
    const REPLY_CAPACITY: usize = QUEUE_CAPACITY * 2;
    // Leave room for control replies from a full old/new track handoff.
    const CONTROL_REPLY_RESERVE: usize = MAX_CHAINS;

    impl Kind {
        fn device(self) -> WasmDeviceKind {
            match self {
                Self::Poly => WasmDeviceKind::Poly,
                Self::FxSaturate => WasmDeviceKind::FxSaturate,
            }
        }
    }

    #[derive(Clone, Copy)]
    struct Layout {
        token: u64,
        generation: u64,
        stages: [Kind; MAX_STAGES],
        count: usize,
    }

    impl Layout {
        fn parse(token: u64, specs: &[StageSpec]) -> Result<Self, &'static str> {
            if specs.is_empty()
                || specs.len() > MAX_STAGES
                || specs[0].kind != Kind::Poly
                || specs[1..].iter().any(|spec| spec.kind != Kind::FxSaturate)
            {
                return Err("Native DSP expects poly followed by up to eight fx-saturate stages");
            }
            let mut stages = [Kind::FxSaturate; MAX_STAGES];
            for (index, spec) in specs.iter().enumerate() {
                if spec.params.len() != spec.kind.device().param_ids().len()
                    || !spec.params.iter().all(|value| value.is_finite())
                {
                    return Err("Invalid native DSP parameter list");
                }
                stages[index] = spec.kind;
            }
            Ok(Self {
                token,
                generation: 0,
                stages,
                count: specs.len(),
            })
        }
    }

    #[derive(Clone, Copy)]
    enum Event {
        On {
            note: f64,
            velocity: f64,
        },
        Off {
            note: f64,
        },
        Param {
            index: usize,
            value: f64,
        },
        Expression {
            note: f64,
            bend: f64,
            slide: f64,
            pressure: f64,
        },
        Ignore,
        Panic,
    }

    impl Event {
        fn apply(self, kernel: &mut WasmKernel) -> bool {
            match self {
                Self::On { note, velocity } => kernel.note_on(note, velocity),
                Self::Off { note } => kernel.note_off(note),
                Self::Param { index, value } => kernel.param(index, value),
                Self::Expression {
                    note,
                    bend,
                    slide,
                    pressure,
                } => kernel.expression(note, bend, slide, pressure),
                Self::Ignore => return true,
                Self::Panic => kernel.panic(),
            }
            .is_ok()
        }

        fn rank(self) -> u8 {
            // Same precedence as the Studio scheduler when events share a frame.
            match self {
                Self::Panic => 0,
                Self::Off { .. } => 1,
                Self::Param { .. } | Self::Ignore => 2,
                Self::On { .. } | Self::Expression { .. } => 4,
            }
        }
    }

    fn note_on(note: f64, velocity: f64) -> Result<Event, &'static str> {
        if note.is_finite() && velocity.is_finite() {
            Ok(Event::On { note, velocity })
        } else {
            Err("Invalid native DSP note-on")
        }
    }

    fn note_off(note: f64) -> Result<Event, &'static str> {
        if note.is_finite() {
            Ok(Event::Off { note })
        } else {
            Err("Invalid native DSP note-off")
        }
    }

    fn expression(data: Value) -> Result<Event, &'static str> {
        let invalid = "Invalid native DSP expression";
        if data.get("action").and_then(Value::as_str) != Some("expression") {
            return Err(invalid);
        }
        let number = |name| {
            data.get(name)
                .and_then(Value::as_f64)
                .filter(|n| n.is_finite())
                .ok_or(invalid)
        };
        Ok(Event::Expression {
            note: number("note")?,
            bend: number("bend")?,
            slide: number("slide")?,
            pressure: number("pressure")?,
        })
    }

    #[derive(Clone, Copy)]
    struct TimedEvent {
        offset: usize,
        event: Event,
    }

    impl TimedEvent {
        const EMPTY: Self = Self {
            offset: 0,
            event: Event::Panic,
        };

        fn order(self) -> (usize, u8) {
            (self.offset, self.event.rank())
        }
    }

    struct BlockPlan {
        t0: u64,
        stage_ends: [usize; MAX_STAGES],
        events: [TimedEvent; MAX_EVENTS],
    }

    impl BlockPlan {
        fn parse(
            t0: u64,
            stages: Vec<Vec<WireEvent>>,
            layout: Layout,
        ) -> Result<Self, &'static str> {
            if t0 > MAX_SAFE_INT - B as u64
                || !t0.is_multiple_of(B as u64)
                || stages.len() != layout.count
                || stages.iter().map(Vec::len).sum::<usize>() > MAX_EVENTS
            {
                return Err("Invalid native DSP block length, stages or event count");
            }
            let mut plan = Self {
                t0,
                stage_ends: [0; MAX_STAGES],
                events: [TimedEvent::EMPTY; MAX_EVENTS],
            };
            let mut index = 0;
            for (stage, events) in stages.into_iter().enumerate() {
                let mut cursor = 0;
                for event in events {
                    let (t, event) = match event {
                        WireEvent::On { t, note, vel } => (t, note_on(note, vel)?),
                        WireEvent::Off { t, note } => (t, note_off(note)?),
                        WireEvent::Panic { t } => (t, Event::Panic),
                        WireEvent::Data { t, data } => (t, expression(data)?),
                        WireEvent::Param { t, id, value } => {
                            if !value.is_finite() {
                                return Err("Invalid native DSP parameter value");
                            }
                            let index = layout.stages[stage]
                                .device()
                                .param_ids()
                                .iter()
                                .position(|&p| p == id);
                            // DeviceCore ignores unknown parameters, while retaining the render boundary.
                            (
                                t,
                                index.map_or(Event::Ignore, |index| Event::Param { index, value }),
                            )
                        }
                    };
                    if t > MAX_SAFE_INT {
                        return Err("Invalid native DSP event frame");
                    }
                    cursor = cursor.max(t.saturating_sub(t0).min(B as u64) as usize);
                    plan.events[index] = TimedEvent {
                        offset: cursor,
                        event,
                    };
                    index += 1;
                }
                plan.stage_ends[stage] = index;
            }
            Ok(plan)
        }

        fn stage(&self, stage: usize) -> &[TimedEvent] {
            let start = if stage == 0 {
                0
            } else {
                self.stage_ends[stage - 1]
            };
            &self.events[start..self.stage_ends[stage]]
        }
    }

    // Block plans carry fixed arrays and are freed by the consumer without heap work.
    #[allow(clippy::large_enum_variant)]
    enum Command {
        #[cfg(test)]
        Open { chain: Box<Chain> },
        Block {
            track: usize,
            token: u64,
            epoch: u64,
            plan: BlockPlan,
        },
        Live {
            track: usize,
            token: u64,
            epoch: u64,
            event: Event,
        },
        Close {
            track: usize,
            token: u64,
            until: Option<u64>,
        },
    }

    pub enum Reply {
        Ready {
            track: usize,
            token: u64,
        },
        Done {
            track: usize,
            token: u64,
            t0: u64,
            ms: [f64; MAX_STAGES],
            count: usize,
        },
        Fault {
            track: usize,
            token: u64,
            message: &'static str,
        },
        SetupFault {
            track: usize,
            token: u64,
            message: SetupError,
        },
    }

    impl Reply {
        pub fn json(self) -> Value {
            match self {
                Self::Ready { track, token } => json!({"t":"dspReady","track":track,"token":token}),
                Self::Done {
                    track,
                    token,
                    t0,
                    ms,
                    count,
                } => json!({"t":"dspDone","track":track,"token":token,"t0":t0,"ms":&ms[..count]}),
                Self::Fault {
                    track,
                    token,
                    message,
                } => json!({"t":"dspFault","track":track,"token":token,"message":message}),
                Self::SetupFault {
                    track,
                    token,
                    message,
                } => {
                    json!({"t":"dspFault","track":track,"token":token,"message":String::from_utf8_lossy(&message.bytes[..message.len])})
                }
            }
        }
    }

    const SETUP_ERROR_BYTES: usize = 112;

    pub struct SetupError {
        bytes: [u8; SETUP_ERROR_BYTES],
        len: usize,
    }

    impl SetupError {
        fn new(message: &str) -> Self {
            let mut bytes = [0; SETUP_ERROR_BYTES];
            let len = message.floor_char_boundary(message.len().min(bytes.len()));
            bytes[..len].copy_from_slice(&message.as_bytes()[..len]);
            Self { bytes, len }
        }
    }

    struct OpenJob {
        track: usize,
        token: u64,
        generation: u64,
        stages: Vec<StageSpec>,
    }

    struct SetupSlots {
        requests: [Option<OpenJob>; TRACKS],
        next_track: usize,
    }

    // Only the stdin and setup threads touch this mailbox. A replacement
    // supersedes an unprepared request without taking another Wasmtime slot.
    struct SetupJobs(Mutex<SetupSlots>);

    impl SetupJobs {
        fn new() -> Self {
            Self(Mutex::new(SetupSlots {
                requests: std::array::from_fn(|_| None),
                next_track: 0,
            }))
        }

        fn submit(&self, job: OpenJob) {
            let track = job.track;
            let superseded = self.0.lock().unwrap().requests[track].replace(job);
            drop(superseded);
        }

        fn cancel(&self, track: usize, generation: u64) {
            let cancelled = {
                let mut slots = self.0.lock().unwrap();
                let pending = &mut slots.requests[track];
                if pending
                    .as_ref()
                    .is_some_and(|job| job.generation == generation)
                {
                    pending.take()
                } else {
                    None
                }
            };
            drop(cancelled);
        }

        fn reserve(
            &self,
            owner: &Arc<Pipes>,
            pipes: &DspPipes,
        ) -> Option<(OpenJob, SetupReservation)> {
            if pipes.outstanding.load(Acquire) >= MAX_CHAINS {
                return None;
            }
            let mut slots = self.0.lock().unwrap();
            for i in 0..TRACKS {
                let track = (slots.next_track + i) % TRACKS;
                if let Some(job) = slots.requests[track].take() {
                    slots.next_track = (track + 1) % TRACKS;
                    pipes.outstanding.fetch_add(1, Relaxed);
                    return Some((job, SetupReservation(Some(owner.clone()))));
                }
            }
            None
        }
    }

    /// Releases the budget if submission, preparation or the worker itself fails.
    /// Published results transfer the reservation to the existing callback lifecycle.
    struct SetupReservation(Option<Arc<Pipes>>);

    impl SetupReservation {
        fn transfer(mut self) {
            self.0 = None;
        }
    }

    impl Drop for SetupReservation {
        fn drop(&mut self) {
            if let Some(pipes) = self.0.as_ref().and_then(|owner| owner.dsp.as_ref()) {
                pipes.outstanding.fetch_sub(1, Release);
            }
        }
    }

    struct PreparedOpen {
        track: usize,
        token: u64,
        generation: u64,
        result: Result<Box<Chain>, SetupError>,
    }

    /// DSP lanes each have one sender and one receiver. Observe completed queue
    /// operations so a callback never waits on the other thread's reserved slot.
    pub struct DspQueue<T> {
        queue: ArrayQueue<T>,
        written: AtomicUsize,
        read: AtomicUsize,
    }

    impl<T> DspQueue<T> {
        fn new(capacity: usize) -> Self {
            Self {
                queue: ArrayQueue::new(capacity),
                written: AtomicUsize::new(0),
                read: AtomicUsize::new(0),
            }
        }

        fn push(&self, value: T) -> Result<(), T> {
            self.push_reserving(value, 0)
        }

        fn has_room(&self, written: usize, reserve: usize) -> bool {
            written.wrapping_sub(self.read.load(Acquire)) < self.queue.capacity() - reserve
        }

        fn push_reserving(&self, value: T, reserve: usize) -> Result<(), T> {
            let written = self.written.load(Relaxed);
            if !self.has_room(written, reserve) {
                return Err(value);
            }
            self.queue.push(value)?;
            self.written.store(written.wrapping_add(1), Release);
            Ok(())
        }

        pub fn pop(&self) -> Option<T> {
            let read = self.read.load(Relaxed);
            if read == self.written.load(Acquire) {
                return None;
            }
            let value = self.queue.pop()?;
            self.read.store(read.wrapping_add(1), Release);
            Some(value)
        }
    }

    #[test]
    fn dsp_queue_only_observes_completed_sender_and_receiver_operations() {
        let queue = DspQueue::new(1);
        assert!(queue.queue.push(7).is_ok());
        assert_eq!(queue.pop(), None);
        queue.written.store(1, Release);

        assert_eq!(queue.queue.pop(), Some(7));
        assert_eq!(queue.push(8), Err(8));
        queue.read.store(1, Release);

        assert_eq!(queue.push(8), Ok(()));
        assert_eq!(queue.pop(), Some(8));
        assert_eq!(queue.pop(), None);
    }

    pub struct DspPipes {
        commands: DspQueue<Command>,
        prepared: DspQueue<PreparedOpen>,
        requested: [AtomicU64; TRACKS],
        installed: [AtomicU64; TRACKS],
        stopping_setup: AtomicBool,
        pub replies: DspQueue<Reply>,
        dropped_replies: AtomicU64,
        retired: DspQueue<Box<Chain>>,
        close_overflow: AtomicU64,
        outstanding: AtomicUsize,
    }

    impl DspPipes {
        pub fn new() -> Self {
            Self {
                commands: DspQueue::new(QUEUE_CAPACITY),
                prepared: DspQueue::new(MAX_CHAINS),
                requested: std::array::from_fn(|_| AtomicU64::new(0)),
                installed: std::array::from_fn(|_| AtomicU64::new(0)),
                stopping_setup: AtomicBool::new(false),
                replies: DspQueue::new(REPLY_CAPACITY),
                dropped_replies: AtomicU64::new(0),
                retired: DspQueue::new(MAX_CHAINS),
                close_overflow: AtomicU64::new(0),
                outstanding: AtomicUsize::new(0),
            }
        }

        pub fn reclaim(&self) {
            while let Some(retired) = self.retired.pop() {
                drop(retired);
                self.outstanding.fetch_sub(1, Release);
            }
        }

        fn retire(&self, chain: Box<Chain>) {
            // Every chain reserves one of the retirement slots before it is built.
            // The reservation remains held until the setup thread frees it.
            if chain.generation != 0 {
                let _ = self.installed[chain.track].compare_exchange(
                    chain.generation,
                    0,
                    Release,
                    Relaxed,
                );
            }
            if let Err(chain) = self.retired.push(chain) {
                std::mem::forget(chain);
                unreachable!("native DSP retirement capacity invariant");
            }
        }

        pub fn dropped_replies(&self) -> u64 {
            self.dropped_replies.load(Relaxed)
        }

        fn can_install(&self) -> bool {
            // Only the callback publishes replies. Once there is room, the
            // receiver can only free more before we publish the ready reply.
            if self.replies.has_room(self.replies.written.load(Relaxed), 0) {
                return true;
            }
            self.dropped_replies.fetch_add(1, Relaxed);
            false
        }

        fn reply(&self, reply: Reply) -> bool {
            let reserve = if matches!(&reply, Reply::Done { .. }) {
                CONTROL_REPLY_RESERVE
            } else {
                0
            };
            if self.replies.push_reserving(reply, reserve).is_ok() {
                true
            } else {
                self.dropped_replies.fetch_add(1, Relaxed);
                false
            }
        }

        fn report_completion_drop(&self, track: usize, token: u64) {
            // Report the same lost reply that triggered revocation. A full
            // control lane must not count this explanatory fault a second time.
            let _ = self.replies.push(Reply::Fault {
                track,
                token,
                message: "Native DSP completion reply queue is full",
            });
        }
    }

    enum Setup {
        Background {
            jobs: Arc<SetupJobs>,
            wake: SyncSender<()>,
            owner: Arc<Pipes>,
        },
        Failed(String),
        #[cfg(test)]
        Inline(Result<WasmDspEngine, String>),
    }

    impl Drop for Setup {
        fn drop(&mut self) {
            if let Self::Background { owner, .. } = self {
                if let Some(pipes) = &owner.dsp {
                    pipes.stopping_setup.store(true, Release);
                    for request in &pipes.requested {
                        request.store(0, Release);
                    }
                }
            }
            // Dropping the sender also wakes the setup thread when idle.
        }
    }

    fn prepare_opens(owner: Arc<Pipes>, jobs: &SetupJobs, wake: &Receiver<()>) {
        let pipes = owner
            .dsp
            .as_ref()
            .expect("setup requires enabled DSP pipes");
        let engine = WasmDspEngine::new().map_err(|error| error.to_string());
        loop {
            pipes.reclaim();
            if pipes.stopping_setup.load(Acquire) {
                break;
            }
            let Some((job, reservation)) = jobs.reserve(&owner, pipes) else {
                // An idle helper sleeps. While guests exist, periodically free
                // retired stores independently of telemetry or stdout backpressure.
                let stopped = if pipes.outstanding.load(Relaxed) == 0 {
                    wake.recv().is_err()
                } else {
                    matches!(
                        wake.recv_timeout(RECLAIM_INTERVAL),
                        Err(mpsc::RecvTimeoutError::Disconnected)
                    )
                };
                if stopped {
                    break;
                }
                continue;
            };
            let OpenJob {
                track,
                token,
                generation,
                stages,
            } = job;
            let wanted = || {
                !pipes.stopping_setup.load(Acquire)
                    && pipes.requested[track].load(Acquire) == generation
            };
            if !wanted() {
                continue;
            }
            let result = engine
                .as_ref()
                .map_err(|error| SetupError::new(error))
                .and_then(|engine| {
                    Chain::prepare(engine, track, token, stages, wanted)
                        .map_err(|error| SetupError::new(&error))
                });
            if !wanted() {
                continue;
            }
            let prepared = PreparedOpen {
                track,
                token,
                generation,
                result: result.map(Box::new),
            };
            // Every job keeps its reservation until the callback receives its result.
            // The result lane can therefore hold every unfinished job.
            if let Err(prepared) = pipes.prepared.push(prepared) {
                drop(prepared);
                unreachable!("native DSP setup result capacity invariant");
            }
            reservation.transfer();
        }
    }

    pub struct DspControl {
        setup: Setup,
        next_generation: u64,
        layout: [Option<Layout>; TRACKS],
    }

    impl DspControl {
        pub fn start(pipes: Arc<Pipes>) -> Self {
            let jobs = Arc::new(SetupJobs::new());
            let (wake, receiver) = mpsc::sync_channel(1);
            let worker_pipes = pipes.clone();
            let worker_jobs = jobs.clone();
            let setup = match thread::Builder::new()
                .name("wubl-dsp-setup".into())
                .spawn(move || prepare_opens(worker_pipes, &worker_jobs, &receiver))
            {
                Ok(_) => Setup::Background {
                    jobs,
                    wake,
                    owner: pipes,
                },
                Err(error) => Setup::Failed(error.to_string()),
            };
            Self {
                setup,
                next_generation: 0,
                layout: [None; TRACKS],
            }
        }

        #[cfg(test)]
        pub fn new() -> Self {
            Self {
                setup: Setup::Inline(WasmDspEngine::new().map_err(|error| error.to_string())),
                next_generation: 0,
                layout: [None; TRACKS],
            }
        }

        fn open(
            &mut self,
            pipes: &DspPipes,
            track: usize,
            token: u64,
            stages: Vec<StageSpec>,
        ) -> Result<(), String> {
            let mut layout = Layout::parse(token, &stages)?;
            match &self.setup {
                Setup::Background { jobs, wake, .. } => {
                    self.next_generation += 1;
                    let generation = self.next_generation;
                    layout.generation = generation;
                    pipes.requested[track].store(generation, Release);
                    jobs.submit(OpenJob {
                        track,
                        token,
                        generation,
                        stages,
                    });
                    if let Err(mpsc::TrySendError::Disconnected(())) = wake.try_send(()) {
                        jobs.cancel(track, generation);
                        let _ = pipes.requested[track]
                            .compare_exchange(generation, 0, Release, Relaxed);
                        return Err("Native DSP setup is unavailable".into());
                    }
                }
                Setup::Failed(error) => return Err(error.clone()),
                #[cfg(test)]
                Setup::Inline(engine) => {
                    if pipes.outstanding.load(Acquire) >= MAX_CHAINS {
                        return Err("Native DSP chain capacity exhausted".into());
                    }
                    let engine = engine.as_ref().map_err(String::clone)?;
                    let chain = Chain::prepare(engine, track, token, stages, || true)?;
                    pipes.outstanding.fetch_add(1, Relaxed);
                    if pipes
                        .commands
                        .push(Command::Open {
                            chain: Box::new(chain),
                        })
                        .is_err()
                    {
                        pipes.outstanding.fetch_sub(1, Release);
                        return Err("Native DSP queue is full".into());
                    }
                }
            }
            self.layout[track] = Some(layout);
            Ok(())
        }

        fn check_ready(pipes: &DspPipes, track: usize, layout: Layout) -> Result<(), &'static str> {
            if layout.generation != 0 && pipes.installed[track].load(Acquire) != layout.generation {
                return Err("Native DSP chain is preparing");
            }
            Ok(())
        }

        pub fn handle(
            &mut self,
            request: Request,
            epoch: u64,
            pipes: &DspPipes,
        ) -> Result<(), String> {
            let (track, token) = request.identity();
            if track >= TRACKS || !(1..=MAX_SAFE_INT).contains(&token) {
                return Err("Invalid native DSP identity".into());
            }
            let accepted = |command| {
                pipes
                    .commands
                    .push(command)
                    .map_err(|_| "Native DSP queue is full")
            };
            match request {
                Request::Open { stages, .. } => self.open(pipes, track, token, stages)?,
                Request::Block { t0, events, .. } => {
                    let layout = self.layout[track]
                        .filter(|layout| layout.token == token)
                        .ok_or("Native DSP chain is closed")?;
                    let plan = BlockPlan::parse(t0, events, layout)?;
                    Self::check_ready(pipes, track, layout)?;
                    accepted(Command::Block {
                        track,
                        token,
                        epoch,
                        plan,
                    })?;
                }
                Request::Live { event, .. } => {
                    let Some(layout) = self.layout[track].filter(|layout| layout.token == token)
                    else {
                        return Ok(());
                    };
                    let event = match event {
                        LiveEvent::On { note, vel } => note_on(note, vel)?,
                        LiveEvent::Off { note } => note_off(note)?,
                        LiveEvent::Panic => Event::Panic,
                        LiveEvent::Data { data } => expression(data)?,
                    };
                    Self::check_ready(pipes, track, layout)?;
                    accepted(Command::Live {
                        track,
                        token,
                        epoch,
                        event,
                    })?;
                }
                Request::Close { until, .. } => {
                    if !until
                        .is_none_or(|frame| frame <= MAX_SAFE_INT && frame.is_multiple_of(B as u64))
                    {
                        return Err("Invalid native DSP retirement frame".into());
                    }
                    if let Some(layout) = self.layout[track].filter(|layout| layout.token == token)
                    {
                        let _ = pipes.requested[track].compare_exchange(
                            layout.generation,
                            0,
                            Release,
                            Relaxed,
                        );
                        if let Setup::Background { jobs, .. } = &self.setup {
                            jobs.cancel(track, layout.generation);
                        }
                        self.layout[track] = None;
                    }
                    if accepted(Command::Close {
                        track,
                        token,
                        until,
                    })
                    .is_err()
                    {
                        // A saturated event queue must still let the mixer take ordinary PCM again.
                        pipes.close_overflow.fetch_or(1 << track, Release);
                        if until.is_some() {
                            return Err("Native DSP queue is full during retirement".into());
                        }
                    }
                }
            }
            Ok(())
        }
    }

    struct PlayingBlock {
        t0: u64,
        scheduled: Option<BlockPlan>,
        live: [TimedEvent; MAX_LIVE_EVENTS],
        live_count: usize,
        dirty: bool,
        started: bool,
        done: bool,
    }

    impl PlayingBlock {
        fn new(t0: u64, scheduled: Option<BlockPlan>) -> Self {
            Self {
                t0,
                scheduled,
                live: [TimedEvent::EMPTY; MAX_LIVE_EVENTS],
                live_count: 0,
                dirty: true,
                started: false,
                done: false,
            }
        }

        fn add_live(&mut self, mut offset: usize, event: Event) -> bool {
            if self.live_count == MAX_LIVE_EVENTS {
                return false;
            }
            let live = &self.live[..self.live_count];
            if let Some(last) = live.last() {
                offset = offset.max(last.offset);
            }
            if let Event::Off { note } = event {
                let just_attacked = live.iter().rev().take_while(|prior| prior.offset == offset).any(|prior| {
                    matches!(prior.event, Event::On { note: earlier, .. } if earlier == note)
                });
                if just_attacked {
                    // A tap received in one callback still has an attack sample.
                    offset += 1;
                }
            }
            let timed = TimedEvent { offset, event };
            let index = live.partition_point(|prior| prior.order() <= timed.order());
            self.live.copy_within(index..self.live_count, index + 1);
            self.live[index] = timed;
            self.live_count += 1;
            self.dirty = true;
            true
        }
    }

    const HALF_BLOCK: usize = B / 2;

    #[derive(Clone, Copy)]
    pub enum CallbackQuantum {
        QuarterBlock,
        HalfBlock,
    }

    impl CallbackQuantum {
        pub fn for_spreading(frame: u64, frames: usize, rate: u64) -> Option<Self> {
            let quantum = match frames {
                DSP_QUANTUM => Self::QuarterBlock,
                HALF_BLOCK => Self::HalfBlock,
                _ => return None,
            };
            (rate == RATE && frame.is_multiple_of(frames as u64)).then_some(quantum)
        }

        fn lead(self, track: usize) -> u64 {
            let lead = match self {
                Self::QuarterBlock => track % (B / DSP_QUANTUM) * DSP_QUANTUM,
                Self::HalfBlock => track % (B / HALF_BLOCK) * HALF_BLOCK,
            };
            lead as u64
        }
    }

    type StageTimes = [f64; MAX_STAGES];
    const DSP_RENDER_FAILED: &str = "Native DSP failed while processing audio";
    const DSP_NONFINITE: &str = "Native DSP produced non-finite audio";

    #[derive(Clone, Copy)]
    struct PreparedBlock {
        t0: u64,
        checkpointed: bool,
        result: Result<StageTimes, &'static str>,
    }

    struct FollowingBlock {
        prepared: Option<PreparedBlock>,
        samples: Samples,
    }

    fn checkpoint_slot(t0: u64) -> usize {
        (t0 / B as u64 % 2) as usize
    }

    struct Chain {
        track: usize,
        token: u64,
        generation: u64,
        from: u64,
        until: u64,
        first_plan_frame: u64,
        stages: Vec<WasmKernel>,
        pending: Vec<Option<BlockPlan>>,
        current: PlayingBlock,
        following: FollowingBlock,
    }

    impl Chain {
        fn prepare(
            engine: &WasmDspEngine,
            track: usize,
            token: u64,
            specs: Vec<StageSpec>,
            wanted: impl Fn() -> bool,
        ) -> Result<Self, String> {
            let mut stages = Vec::with_capacity(specs.len());
            for spec in specs {
                if !wanted() {
                    return Err("Native DSP setup was cancelled".into());
                }
                let mut kernel = engine
                    .instantiate(spec.kind.device(), RATE as f64)
                    .map_err(|error| error.to_string())?;
                for (index, value) in spec.params.into_iter().enumerate() {
                    kernel
                        .param(index, value)
                        .map_err(|error| error.to_string())?;
                }
                stages.push(kernel);
            }
            Ok(Self {
                track,
                token,
                generation: 0,
                from: 0,
                until: u64::MAX,
                first_plan_frame: u64::MAX,
                stages,
                pending: (0..SLOTS).map(|_| None).collect(),
                current: PlayingBlock::new(u64::MAX, None),
                following: FollowingBlock {
                    prepared: None,
                    samples: [0.0; B * 2],
                },
            })
        }

        fn slot(t0: u64) -> usize {
            (t0 / B as u64) as usize % SLOTS
        }

        fn block_start(frame: u64) -> u64 {
            frame / B as u64 * B as u64
        }

        fn advance(&mut self, frame: u64) {
            let t0 = Self::block_start(frame);
            if t0 != self.current.t0 {
                let scheduled = self.pending[Self::slot(t0)]
                    .take()
                    .filter(|plan| plan.t0 == t0);
                let mut next = PlayingBlock::new(t0, scheduled);
                if self.current.t0 != u64::MAX {
                    let elapsed = (t0 - self.current.t0) as usize;
                    // A callback at the last frame of a block can stamp its off in
                    // the next block. Keep those live events in their stamped order.
                    for event in &self.current.live[..self.current.live_count] {
                        if let Some(offset) = event.offset.checked_sub(elapsed) {
                            next.live[next.live_count] = TimedEvent {
                                offset,
                                event: event.event,
                            };
                            next.live_count += 1;
                        }
                    }
                }
                self.current = next;
            }
        }

        fn schedule(&mut self, frame: u64, plan: BlockPlan) -> bool {
            let start = Self::block_start(frame);
            if plan.t0 < start || plan.t0 < self.from || plan.t0 >= start + (SLOTS * B) as u64 {
                return false;
            }
            self.first_plan_frame = self.first_plan_frame.min(plan.t0);
            if self.current.t0 == plan.t0 {
                if self.current.scheduled.is_none() {
                    self.current.scheduled = Some(plan);
                    self.current.dirty = true;
                }
            } else {
                let slot = Self::slot(plan.t0);
                if self.pending[slot]
                    .as_ref()
                    .is_none_or(|pending| pending.t0 != plan.t0)
                {
                    self.pending[slot] = Some(plan);
                }
            }
            true
        }

        fn live(&mut self, frame: u64, event: Event) -> bool {
            if frame < self.from || frame >= self.until {
                return true;
            }
            self.advance(frame);
            self.current
                .add_live((frame - self.current.t0) as usize, event)
        }

        fn flush(&mut self) {
            for pending in &mut self.pending {
                *pending = None;
            }
            self.current = PlayingBlock::new(u64::MAX, None);
            self.first_plan_frame = u64::MAX;
            let prepared = self.following.prepared.take();
            for stage in &mut self.stages {
                if let Some(block) = prepared.filter(|block| block.checkpointed) {
                    // Panic starts from the last block actually rendered for playback.
                    let _ = stage.restore_at(checkpoint_slot(block.t0));
                }
                let _ = stage.panic();
            }
        }

        fn render<'pcm>(
            &'pcm mut self,
            scratch: &'pcm mut Samples,
        ) -> Result<(&'pcm Samples, StageTimes), &'static str> {
            let current = &mut self.current;
            // Replaying the current block can change the next block's input state.
            if let Some(block) = self.following.prepared.take() {
                if block.t0 == current.t0 {
                    current.started = block.checkpointed;
                    if current.live_count == 0 {
                        current.dirty = false;
                        return block.result.map(|ms| (&self.following.samples, ms));
                    }
                } else if !current.started && block.checkpointed {
                    // An empty predecessor did not advance the guest or save a
                    // checkpoint. The successor started from that same state.
                    begin_block(&mut self.stages, block.t0, true)?;
                }
            }
            let mut ms = begin_block(&mut self.stages, current.t0, current.started)?;
            let samples = process_block(
                &mut self.stages,
                current.scheduled.as_ref(),
                &current.live[..current.live_count],
                scratch,
                &mut ms,
            )?;
            current.started = true;
            current.dirty = false;
            Ok((samples, ms))
        }

        fn prepare_following(
            &mut self,
            frame: u64,
            quantum: CallbackQuantum,
            scratch: &mut Samples,
        ) {
            let t0 = self.current.t0 + B as u64;
            let lead = quantum.lead(self.track);
            if self.following.prepared.is_some()
                || t0 < self.from
                || t0 >= self.until
                || frame < t0 - lead
            {
                return;
            }
            // A one-sample tap can leave an off for the next block. Render
            // that block normally once all carried live events are known.
            if self.current.live[..self.current.live_count]
                .last()
                .is_some_and(|event| event.offset >= B)
            {
                return;
            }
            let Some(plan) = self.pending[Self::slot(t0)]
                .as_ref()
                .filter(|plan| plan.t0 == t0)
            else {
                return;
            };
            // Save every stage's pre-render state. Flush must roll back a
            // forecast even if processing stopped part way through the chain.
            let start = begin_block(&mut self.stages, t0, false);
            let checkpointed = start.is_ok();
            let result = start.and_then(|mut ms| {
                let samples = process_block(&mut self.stages, Some(plan), &[], scratch, &mut ms)?;
                self.following.samples.copy_from_slice(samples);
                Ok(ms)
            });
            // Even a failed speculative block is reported only at playback.
            self.following.prepared = Some(PreparedBlock {
                t0,
                checkpointed,
                result,
            });
        }
    }

    fn begin_block(
        stages: &mut [WasmKernel],
        t0: u64,
        restore: bool,
    ) -> Result<StageTimes, &'static str> {
        let slot = checkpoint_slot(t0);
        let mut ms = [0.0; MAX_STAGES];
        for (stage, kernel) in stages.iter_mut().enumerate() {
            let start = Instant::now();
            if restore {
                kernel.restore_at(slot)
            } else {
                kernel.checkpoint_at(slot)
            }
            .map_err(|_| DSP_RENDER_FAILED)?;
            ms[stage] = start.elapsed().as_secs_f64() * 1000.0;
        }
        Ok(ms)
    }

    fn process_block<'pcm>(
        stages: &'pcm mut [WasmKernel],
        plan: Option<&BlockPlan>,
        live: &[TimedEvent],
        scratch: &'pcm mut Samples,
        ms: &mut StageTimes,
    ) -> Result<&'pcm Samples, &'static str> {
        let mut pcm = StagePcm::Scratch;
        let instrument_events = &live[..live.partition_point(|event| event.offset < B)];
        let mut effect_events = [TimedEvent::EMPTY; MAX_LIVE_EVENTS];
        let mut effect_count = 0;
        for &event in instrument_events {
            if matches!(event.event, Event::Panic) {
                effect_events[effect_count] = event;
                effect_count += 1;
            }
        }
        for (stage, kernel) in stages.iter_mut().enumerate() {
            let start = Instant::now();
            let scheduled = plan.map_or(&[] as &[TimedEvent], |plan| plan.stage(stage));
            let live = if stage == 0 {
                instrument_events
            } else {
                &effect_events[..effect_count]
            };
            let input = match pcm {
                StagePcm::Wasm(samples) => Some(samples),
                StagePcm::Scratch => None,
            };
            pcm = render_stage(kernel, scheduled, live, input, scratch).ok_or(DSP_RENDER_FAILED)?;
            ms[stage] += start.elapsed().as_secs_f64() * 1000.0;
        }
        let samples = match pcm {
            StagePcm::Wasm(samples) => samples,
            StagePcm::Scratch => scratch,
        };
        if samples.iter().all(|sample| sample.is_finite()) {
            Ok(samples)
        } else {
            Err(DSP_NONFINITE)
        }
    }

    enum StagePcm<'a> {
        Wasm(&'a Samples),
        Scratch,
    }

    fn render_segment<'a>(kernel: &'a mut WasmKernel, input: &[f32]) -> Option<&'a [f32]> {
        let frames = input.len() / 2;
        if kernel.kind() == WasmDeviceKind::FxSaturate {
            kernel.input_mut(frames).ok()?.copy_from_slice(input);
        }
        kernel.render(frames).ok()?;
        kernel.output(frames).ok()
    }

    fn render_stage<'kernel, 'events>(
        kernel: &'kernel mut WasmKernel,
        mut scheduled: &'events [TimedEvent],
        mut live: &'events [TimedEvent],
        input: Option<&Samples>,
        scratch: &mut Samples,
    ) -> Option<StagePcm<'kernel>> {
        let mut cursor = 0;
        while !scheduled.is_empty() || !live.is_empty() {
            let stream = if live.is_empty()
                || scheduled
                    .first()
                    .is_some_and(|event| event.order() <= live[0].order())
            {
                &mut scheduled
            } else {
                &mut live
            };
            let event = stream[0];
            *stream = &stream[1..];
            if cursor != event.offset {
                let span = cursor * 2..event.offset * 2;
                let samples = render_segment(kernel, &input.unwrap_or(scratch)[span.clone()])?;
                scratch[span].copy_from_slice(samples);
            }
            if !event.event.apply(kernel) {
                return None;
            }
            cursor = event.offset;
        }
        if cursor == B {
            return Some(StagePcm::Scratch);
        }
        let samples = render_segment(kernel, &input.unwrap_or(scratch)[cursor * 2..])?;
        if cursor == 0 {
            // A whole block remains available until this stage is called again.
            // Copy it straight to the next guest or the mixer instead of via scratch.
            return Some(StagePcm::Wasm(samples.try_into().ok()?));
        }
        scratch[cursor * 2..].copy_from_slice(samples);
        Some(StagePcm::Scratch)
    }

    pub enum Update<'a> {
        Pcm {
            track: usize,
            token: u64,
            t0: u64,
            samples: &'a Samples,
        },
        Clear {
            track: usize,
            token: u64,
        },
    }

    pub struct DspMixer {
        tracks: [Option<Box<Chain>>; TRACKS],
        draining: [Option<Box<Chain>>; MAX_CHAINS],
    }

    impl DspMixer {
        pub fn new() -> Self {
            Self {
                tracks: std::array::from_fn(|_| None),
                draining: std::array::from_fn(|_| None),
            }
        }

        pub fn flush(&mut self) {
            for chain in self.tracks.iter_mut().flatten() {
                chain.flush();
            }
            for chain in self.draining.iter_mut().flatten() {
                chain.until = 0;
            }
        }

        fn close(
            &mut self,
            pipes: &DspPipes,
            track: usize,
            token: u64,
            until: u64,
            frame: u64,
            clear: &mut impl FnMut(usize, u64, u64),
        ) {
            let slot = if self.tracks[track]
                .as_ref()
                .is_some_and(|chain| chain.token == token)
            {
                Some(&mut self.tracks[track])
            } else {
                self.draining.iter_mut().find(|slot| {
                    slot.as_ref()
                        .is_some_and(|chain| chain.track == track && chain.token == token)
                })
            };
            if let Some(slot) = slot {
                let chain = slot.as_mut().unwrap();
                chain.until = chain.until.min(until);
                clear(track, token, chain.until);
                if chain.until <= frame {
                    pipes.retire(slot.take().unwrap());
                }
            }
        }

        fn install(
            &mut self,
            pipes: &DspPipes,
            mut chain: Box<Chain>,
            frame: u64,
            clear: &mut impl FnMut(usize, u64, u64),
        ) {
            if !pipes.can_install() {
                pipes.retire(chain);
                return;
            }
            let (track, token) = (chain.track, chain.token);
            if let Some(old) = self.tracks[track].take() {
                if old.until != u64::MAX && old.until > frame {
                    // Every draining chain holds a slot in the total chain budget.
                    let slot = self
                        .draining
                        .iter_mut()
                        .find(|slot| slot.is_none())
                        .expect("native DSP draining capacity invariant");
                    *slot = Some(old);
                } else {
                    clear(track, old.token, 0);
                    pipes.retire(old);
                }
            }
            chain.from = self
                .draining
                .iter()
                .flatten()
                .filter(|old| old.track == track)
                .map(|old| old.until)
                .max()
                .unwrap_or(0);
            let generation = chain.generation;
            self.tracks[track] = Some(chain);
            pipes.installed[track].store(generation, Release);
            pipes.reply(Reply::Ready { track, token });
        }

        fn take_prepared(
            &mut self,
            pipes: &DspPipes,
            frame: u64,
            clear: &mut impl FnMut(usize, u64, u64),
        ) {
            for _ in 0..MAX_CHAINS {
                let Some(PreparedOpen {
                    track,
                    token,
                    generation,
                    result,
                }) = pipes.prepared.pop()
                else {
                    break;
                };
                // Claim only the generation still requested after applying close and other controls.
                let current = !pipes.stopping_setup.load(Acquire)
                    && pipes.requested[track]
                        .compare_exchange(generation, 0, AcqRel, Acquire)
                        .is_ok();
                match result {
                    Ok(mut chain) if current => {
                        chain.generation = generation;
                        self.install(pipes, chain, frame, clear);
                    }
                    Ok(chain) => pipes.retire(chain),
                    Err(message) => {
                        pipes.outstanding.fetch_sub(1, Release);
                        if current {
                            pipes.reply(Reply::SetupFault {
                                track,
                                token,
                                message,
                            });
                        }
                    }
                }
            }
        }

        pub fn control(
            &mut self,
            pipes: &DspPipes,
            frame: u64,
            epoch: u64,
            mut clear: impl FnMut(usize, u64, u64),
        ) {
            for _ in 0..QUEUE_CAPACITY {
                let Some(command) = pipes.commands.pop() else {
                    break;
                };
                match command {
                    #[cfg(test)]
                    Command::Open { chain } => self.install(pipes, chain, frame, &mut clear),
                    Command::Close {
                        track,
                        token,
                        until,
                    } => self.close(pipes, track, token, until.unwrap_or(0), frame, &mut clear),
                    Command::Block {
                        track,
                        token,
                        epoch: sent,
                        plan,
                    } if sent == epoch => {
                        if let Some(chain) = self.tracks[track]
                            .as_mut()
                            .filter(|chain| chain.token == token)
                        {
                            if !chain.schedule(frame, plan) {
                                self.close(pipes, track, token, 0, frame, &mut clear);
                                pipes.reply(Reply::Fault {
                                    track,
                                    token,
                                    message: "Native DSP block is outside the mixer ring",
                                });
                            }
                        }
                    }
                    Command::Live {
                        track,
                        token,
                        epoch: sent,
                        event,
                    } if sent == epoch => {
                        if let Some(chain) = self.tracks[track]
                            .as_mut()
                            .filter(|chain| chain.token == token)
                        {
                            if !chain.live(frame, event) {
                                self.close(pipes, track, token, 0, frame, &mut clear);
                                pipes.reply(Reply::Fault {
                                    track,
                                    token,
                                    message: "Native DSP live event list is full",
                                });
                            }
                        }
                    }
                    _ => {}
                }
            }
            let overflow = pipes.close_overflow.swap(0, Acquire);
            if overflow != 0 {
                // A close cannot be dropped. Under saturation revoke every generation
                // on the affected track, including any previous draining owner.
                for slot in self.draining.iter_mut().chain(self.tracks.iter_mut()) {
                    if let Some(chain) = slot
                        .as_ref()
                        .filter(|chain| overflow & (1 << chain.track) != 0)
                    {
                        let (track, token) = (chain.track, chain.token);
                        clear(track, token, 0);
                        pipes.retire(slot.take().unwrap());
                        pipes.reply(Reply::Fault {
                            track,
                            token,
                            message: "Native DSP control overflow revoked this track",
                        });
                    }
                }
            }
            self.take_prepared(pipes, frame, &mut clear);
        }

        pub fn render(
            &mut self,
            pipes: &DspPipes,
            frame: u64,
            forecast_quantum: Option<CallbackQuantum>,
            mut update: impl FnMut(Update),
        ) -> u64 {
            let mut expected = 0;
            let mut output = [0.0; B * 2];
            for slot in self.draining.iter_mut().chain(self.tracks.iter_mut()) {
                let Some(chain) = slot else {
                    continue;
                };
                if frame >= chain.until {
                    pipes.retire(slot.take().unwrap());
                    continue;
                }
                // Keep the promise for this block even if processing faults below.
                if frame >= chain.from && frame >= chain.first_plan_frame {
                    expected |= 1 << chain.track;
                }
                chain.advance(frame);
                if frame < chain.from
                    || !chain.current.dirty
                    || (chain.current.scheduled.is_none() && chain.current.live_count == 0)
                {
                    if let Some(quantum) = forecast_quantum {
                        chain.prepare_following(frame, quantum, &mut output);
                    }
                    continue;
                }
                let track = chain.track;
                let token = chain.token;
                let t0 = chain.current.t0;
                let result = chain.render(&mut output);
                let (samples, ms) = match result {
                    Ok(rendered) => rendered,
                    Err(message) => {
                        update(Update::Clear { track, token });
                        pipes.retire(slot.take().unwrap());
                        pipes.reply(Reply::Fault {
                            track,
                            token,
                            message,
                        });
                        continue;
                    }
                };
                update(Update::Pcm {
                    track,
                    token,
                    t0,
                    samples,
                });
                if chain.current.scheduled.is_some() && !chain.current.done {
                    if !pipes.reply(Reply::Done {
                        track,
                        token,
                        t0,
                        ms,
                        count: chain.stages.len(),
                    }) {
                        // The track must not keep playing blocks the shell
                        // cannot account for. Leave any ordinary PCM intact.
                        update(Update::Clear { track, token });
                        pipes.retire(slot.take().unwrap());
                        pipes.report_completion_drop(track, token);
                        continue;
                    }
                    chain.current.done = true;
                }
            }
            expected
        }
    }

    #[cfg(test)]
    mod forecast_tests {
        use super::*;

        fn block(t0: u64, events: Vec<WireEvent>) -> BlockPlan {
            let mut stages = [Kind::FxSaturate; MAX_STAGES];
            stages[0] = Kind::Poly;
            let layout = Layout {
                token: 1,
                generation: 1,
                stages,
                count: 2,
            };
            BlockPlan::parse(t0, vec![events, Vec::new()], layout).unwrap()
        }

        fn chain(engine: &WasmDspEngine, track: usize) -> Box<Chain> {
            let spec = StageSpec {
                kind: Kind::Poly,
                params: vec![
                    0., 0., 9., 0., 80., 70., 25., 3., 2200., 22., 40., 50., 3., 420., 30., 500.,
                    6., 600., 75., 420., 1., 0., 40., 15.,
                ],
            };
            let effect = StageSpec {
                kind: Kind::FxSaturate,
                params: vec![0., 6., 0., 0., 25.],
            };
            let mut chain =
                Box::new(Chain::prepare(engine, track, 1, vec![spec, effect], || true).unwrap());
            let notes = [53., 65.]
                .map(|note| WireEvent::On {
                    t: 0,
                    note,
                    vel: 0.75,
                })
                .into();
            assert!(chain.schedule(0, block(0, notes)));
            assert!(chain.schedule(0, block(B as u64, vec![])));
            chain
        }

        fn render(
            mixer: &mut DspMixer,
            pipes: &DspPipes,
            frame: u64,
            spread: bool,
        ) -> Vec<(usize, u64, Samples)> {
            let mut blocks = Vec::new();
            let quantum = spread.then_some(CallbackQuantum::QuarterBlock);
            mixer.render(pipes, frame, quantum, |update| match update {
                Update::Pcm {
                    track, t0, samples, ..
                } => blocks.push((track, t0, *samples)),
                Update::Clear { .. } => panic!("unexpected DSP fault"),
            });
            blocks
        }

        #[test]
        fn forecasts_four_track_groups_without_publishing_before_playback() {
            let owner = Pipes::starting(0, true);
            let pipes = owner.dsp.as_ref().unwrap();
            let engine = WasmDspEngine::new().unwrap();
            let mut spread = DspMixer::new();
            for track in 0..4 {
                spread.tracks[track] = Some(chain(&engine, track));
            }
            let mut baseline = DspMixer::new();
            baseline.tracks[0] = Some(chain(&engine, 0));
            assert_eq!(render(&mut spread, pipes, 0, false).len(), 4);
            assert_eq!(render(&mut baseline, pipes, 0, false).len(), 1);
            while pipes.replies.pop().is_some() {}

            for quantum in 1..4 {
                let frame = (quantum * DSP_QUANTUM) as u64;
                assert!(render(&mut spread, pipes, frame, true).is_empty());
                for track in 0..4 {
                    let chain = spread.tracks[track].as_ref().unwrap();
                    assert_eq!(chain.following.prepared.is_some(), track >= 4 - quantum);
                    if let Some(prepared) = chain.following.prepared {
                        assert_eq!(prepared.t0, B as u64);
                        assert!(prepared.checkpointed && prepared.result.is_ok());
                        assert!(chain
                            .following
                            .samples
                            .iter()
                            .any(|sample| sample.abs() > 0.01));
                    }
                }
                assert!(pipes.replies.pop().is_none());
            }

            let expected = render(&mut baseline, pipes, B as u64, false);
            assert!(matches!(
                pipes.replies.pop(),
                Some(Reply::Done {
                    track: 0,
                    t0: 512,
                    ..
                })
            ));
            let actual = render(&mut spread, pipes, B as u64, false);
            assert_eq!(actual.len(), 4);
            for (track, t0, samples) in actual {
                assert_eq!(t0, B as u64);
                assert_eq!(samples.map(f32::to_bits), expected[0].2.map(f32::to_bits));
                assert!(
                    matches!(pipes.replies.pop(), Some(Reply::Done { track: done, t0: 512, .. }) if done == track)
                );
                assert!(spread.tracks[track]
                    .as_ref()
                    .unwrap()
                    .following
                    .prepared
                    .is_none());
            }
            assert!(pipes.replies.pop().is_none());
        }

        #[test]
        fn half_block_callbacks_forecast_only_the_odd_tracks_and_preserve_pcm() {
            let owner = Pipes::starting(0, true);
            let pipes = owner.dsp.as_ref().unwrap();
            let engine = WasmDspEngine::new().unwrap();
            let mut spread = DspMixer::new();
            let mut baseline = DspMixer::new();
            for track in [0, 1, 3] {
                spread.tracks[track] = Some(chain(&engine, track));
                baseline.tracks[track] = Some(chain(&engine, track));
            }
            assert_eq!(
                render(&mut spread, pipes, 0, false),
                render(&mut baseline, pipes, 0, false)
            );
            while pipes.replies.pop().is_some() {}

            let frame = HALF_BLOCK as u64;
            let quantum = CallbackQuantum::for_spreading(frame, HALF_BLOCK, RATE);
            assert!(matches!(quantum, Some(CallbackQuantum::HalfBlock)));
            spread.render(pipes, frame, quantum, |_| {
                panic!("forecast published before playback")
            });
            assert!(spread.tracks[0]
                .as_ref()
                .unwrap()
                .following
                .prepared
                .is_none());
            for track in [1, 3] {
                let odd = &spread.tracks[track].as_ref().unwrap().following;
                assert!(
                    matches!(odd.prepared, Some(block) if block.t0 == B as u64 && block.result.is_ok())
                );
            }
            assert!(pipes.replies.pop().is_none());

            for mixer in [&mut spread, &mut baseline] {
                let chain = mixer.tracks[3].as_mut().unwrap();
                assert!(chain.live(
                    B as u64,
                    Event::On {
                        note: 73.,
                        velocity: 0.8
                    }
                ));
            }
            let expected = render(&mut baseline, pipes, B as u64, false);
            while pipes.replies.pop().is_some() {}
            let actual = render(&mut spread, pipes, B as u64, false);
            assert_eq!(actual.len(), 3);
            for ((track, at, samples), (expected_track, expected_at, expected_samples)) in
                actual.into_iter().zip(expected)
            {
                assert_eq!((track, at), (expected_track, expected_at));
                assert_eq!(
                    samples.map(f32::to_bits),
                    expected_samples.map(f32::to_bits)
                );
                assert!(
                    matches!(pipes.replies.pop(), Some(Reply::Done { track: done, t0: 512, .. }) if done == track)
                );
            }
            assert!(pipes.replies.pop().is_none());
        }

        #[test]
        fn only_aligned_native_128_and_256_frame_callbacks_can_forecast() {
            for (frame, frames, rate) in [
                (128, 256, RATE),
                (256, 256, 44_100),
                (256, 512, RATE),
                (256, 173, RATE),
            ] {
                assert!(CallbackQuantum::for_spreading(frame, frames, rate).is_none());
            }
            assert!(matches!(
                CallbackQuantum::for_spreading(128, 128, RATE),
                Some(CallbackQuantum::QuarterBlock)
            ));
            assert!(matches!(
                CallbackQuantum::for_spreading(256, 256, RATE),
                Some(CallbackQuantum::HalfBlock)
            ));
        }

        #[test]
        fn live_replay_discards_forecasts_and_preserves_a_tap_across_blocks() {
            let owner = Pipes::starting(0, true);
            let pipes = owner.dsp.as_ref().unwrap();
            let engine = WasmDspEngine::new().unwrap();
            let mut spread = DspMixer::new();
            let mut baseline = DspMixer::new();
            spread.tracks[3] = Some(chain(&engine, 3));
            baseline.tracks[3] = Some(chain(&engine, 3));
            for mixer in [&mut spread, &mut baseline] {
                let chain = mixer.tracks[3].as_mut().unwrap();
                assert!(chain.schedule(0, block(1024, vec![])));
                render(mixer, pipes, 0, false);
            }
            render(&mut spread, pipes, 128, true);
            let earlier = spread.tracks[3].as_ref().unwrap().following.samples;
            assert!(spread.tracks[3]
                .as_ref()
                .unwrap()
                .following
                .prepared
                .is_some());
            for mixer in [&mut spread, &mut baseline] {
                let c = mixer.tracks[3].as_mut().unwrap();
                assert!(c.live(
                    256,
                    Event::On {
                        note: 70.,
                        velocity: 0.83
                    }
                ));
            }
            assert_eq!(
                render(&mut spread, pipes, 256, true),
                render(&mut baseline, pipes, 256, false)
            );
            assert!(spread.tracks[3]
                .as_ref()
                .unwrap()
                .following
                .prepared
                .is_none());
            render(&mut spread, pipes, 384, true);
            let recomputed = &spread.tracks[3].as_ref().unwrap().following;
            assert!(recomputed.prepared.is_some());
            assert_ne!(recomputed.samples, earlier);

            for mixer in [&mut spread, &mut baseline] {
                let c = mixer.tracks[3].as_mut().unwrap();
                assert!(c.live(
                    511,
                    Event::On {
                        note: 77.,
                        velocity: 0.83
                    }
                ));
                assert!(c.live(511, Event::Off { note: 77. }));
            }
            assert_eq!(
                render(&mut spread, pipes, 511, false),
                render(&mut baseline, pipes, 511, false)
            );
            assert!(spread.tracks[3]
                .as_ref()
                .unwrap()
                .following
                .prepared
                .is_none());
            assert_eq!(
                render(&mut spread, pipes, 512, false),
                render(&mut baseline, pipes, 512, false)
            );
            assert_eq!(spread.tracks[3].as_ref().unwrap().current.live[0].offset, 0);

            // Live arriving at the exact promotion boundary can still rewind the
            // cached block to its own checkpoint and merge with its plan.
            render(&mut spread, pipes, 640, true);
            assert!(spread.tracks[3]
                .as_ref()
                .unwrap()
                .following
                .prepared
                .is_some());
            for mixer in [&mut spread, &mut baseline] {
                let c = mixer.tracks[3].as_mut().unwrap();
                assert!(c.live(1024, Event::Off { note: 70. }));
            }
            assert_eq!(
                render(&mut spread, pipes, 1024, false),
                render(&mut baseline, pipes, 1024, false)
            );
        }

        #[test]
        fn an_empty_predecessor_uses_the_successor_checkpoint_for_late_changes() {
            let owner = Pipes::starting(0, true);
            let pipes = owner.dsp.as_ref().unwrap();
            let engine = WasmDspEngine::new().unwrap();
            for live in [false, true] {
                let mut spread = DspMixer::new();
                let mut baseline = DspMixer::new();
                for mixer in [&mut spread, &mut baseline] {
                    let mut c = chain(&engine, 3);
                    c.pending[Chain::slot(0)] = None;
                    c.pending[Chain::slot(512)] = Some(block(
                        512,
                        vec![WireEvent::On {
                            t: 512,
                            note: 65.,
                            vel: 0.73,
                        }],
                    ));
                    mixer.tracks[3] = Some(c);
                    assert!(render(mixer, pipes, 0, false).is_empty());
                }
                assert!(render(&mut spread, pipes, 128, true).is_empty());
                assert!(spread.tracks[3]
                    .as_ref()
                    .unwrap()
                    .following
                    .prepared
                    .is_some());
                assert!(pipes.replies.pop().is_none());
                for mixer in [&mut spread, &mut baseline] {
                    let c = mixer.tracks[3].as_mut().unwrap();
                    if live {
                        assert!(c.live(
                            256,
                            Event::On {
                                note: 70.,
                                velocity: 0.79
                            }
                        ));
                    } else {
                        let late = block(
                            0,
                            vec![WireEvent::On {
                                t: 193,
                                note: 70.,
                                vel: 0.79,
                            }],
                        );
                        assert!(c.schedule(256, late));
                    }
                }
                assert_eq!(
                    render(&mut spread, pipes, 256, true),
                    render(&mut baseline, pipes, 256, false)
                );
                assert!(spread.tracks[3]
                    .as_ref()
                    .unwrap()
                    .following
                    .prepared
                    .is_none());
                render(&mut spread, pipes, 384, true);
                assert!(spread.tracks[3]
                    .as_ref()
                    .unwrap()
                    .following
                    .prepared
                    .is_some());
                assert_eq!(
                    render(&mut spread, pipes, 512, false),
                    render(&mut baseline, pipes, 512, false)
                );
                while pipes.replies.pop().is_some() {}
            }
        }

        #[test]
        fn flushing_a_forecast_restores_the_state_before_speculation() {
            let owner = Pipes::starting(0, true);
            let pipes = owner.dsp.as_ref().unwrap();
            let engine = WasmDspEngine::new().unwrap();
            let mut spread = DspMixer::new();
            let mut baseline = DspMixer::new();
            spread.tracks[3] = Some(chain(&engine, 3));
            baseline.tracks[3] = Some(chain(&engine, 3));
            render(&mut spread, pipes, 0, false);
            render(&mut baseline, pipes, 0, false);
            render(&mut spread, pipes, 128, true);
            assert!(spread.tracks[3]
                .as_ref()
                .unwrap()
                .following
                .prepared
                .is_some());
            for mixer in [&mut spread, &mut baseline] {
                mixer.flush();
                let c = mixer.tracks[3].as_mut().unwrap();
                assert!(c.schedule(
                    128,
                    block(
                        512,
                        vec![WireEvent::On {
                            t: 512,
                            note: 61.,
                            vel: 0.81
                        }]
                    )
                ));
            }
            assert_eq!(
                render(&mut spread, pipes, 512, false),
                render(&mut baseline, pipes, 512, false)
            );
        }
    }

    #[cfg(test)]
    mod setup_tests {
        use super::*;

        fn control(owner: &Arc<Pipes>) -> (DspControl, Arc<SetupJobs>, Receiver<()>) {
            let jobs = Arc::new(SetupJobs::new());
            let (wake, receiver) = mpsc::sync_channel(1);
            (
                DspControl {
                    setup: Setup::Background {
                        jobs: jobs.clone(),
                        wake,
                        owner: owner.clone(),
                    },
                    next_generation: 0,
                    layout: [None; TRACKS],
                },
                jobs,
                receiver,
            )
        }

        fn open(track: usize, token: u64) -> Request {
            Request::Open {
                track,
                token,
                stages: vec![StageSpec {
                    kind: Kind::Poly,
                    params: vec![0.0; 24],
                }],
            }
        }

        fn publication(
            pipes: &DspPipes,
            (job, reservation): (OpenJob, SetupReservation),
            result: Result<Box<Chain>, SetupError>,
        ) {
            assert!(pipes
                .prepared
                .push(PreparedOpen {
                    track: job.track,
                    token: job.token,
                    generation: job.generation,
                    result,
                })
                .is_ok());
            reservation.transfer();
        }

        fn prepared_chain(engine: &WasmDspEngine, job: &OpenJob) -> Box<Chain> {
            Box::new(
                Chain::prepare(
                    engine,
                    job.track,
                    job.token,
                    vec![StageSpec {
                        kind: Kind::Poly,
                        params: vec![0.0; 24],
                    }],
                    || true,
                )
                .unwrap(),
            )
        }

        #[test]
        fn losing_a_completion_revokes_only_its_chain_and_counts_once() {
            for full in [false, true] {
                let owner = Pipes::starting(0, true);
                let pipes = owner.dsp.as_ref().unwrap();
                let mut control = DspControl::new();
                let mut mixer = DspMixer::new();
                control.handle(open(0, 7), 0, pipes).unwrap();
                control.handle(open(1, 8), 0, pipes).unwrap();
                mixer.control(pipes, 0, 0, |_, _, _| {});
                assert!(matches!(
                    pipes.replies.pop(),
                    Some(Reply::Ready { track: 0, .. })
                ));
                assert!(matches!(
                    pipes.replies.pop(),
                    Some(Reply::Ready { track: 1, .. })
                ));

                let done_limit = REPLY_CAPACITY - CONTROL_REPLY_RESERVE;
                for block in 0..done_limit {
                    assert!(pipes.reply(Reply::Done {
                        track: 63,
                        token: 9,
                        t0: (block * B) as u64,
                        ms: [0.0; MAX_STAGES],
                        count: 1,
                    }));
                }
                if full {
                    for _ in 0..CONTROL_REPLY_RESERVE {
                        assert!(pipes.reply(Reply::Fault {
                            track: 63,
                            token: 9,
                            message: "fill"
                        }));
                    }
                }

                control
                    .handle(
                        Request::Block {
                            track: 0,
                            token: 7,
                            t0: 0,
                            events: vec![Vec::new()],
                        },
                        0,
                        pipes,
                    )
                    .unwrap();
                control
                    .handle(
                        Request::Live {
                            track: 1,
                            token: 8,
                            event: LiveEvent::On {
                                note: 65.,
                                vel: 0.8,
                            },
                        },
                        0,
                        pipes,
                    )
                    .unwrap();
                mixer.control(pipes, 0, 0, |_, _, _| {});
                let mut pcm = [false; 2];
                let expected = mixer.render(pipes, 0, None, |update| match update {
                    Update::Pcm { track, .. } => pcm[track] = true,
                    Update::Clear { track, .. } => pcm[track] = false,
                });
                assert_eq!(expected, 1);
                assert_eq!(pcm, [false, true]);
                assert!(mixer.tracks[0].is_none());
                assert!(mixer.tracks[1].is_some());
                assert_eq!(pipes.dropped_replies(), 1);
                for _ in 0..done_limit {
                    assert!(matches!(
                        pipes.replies.pop(),
                        Some(Reply::Done { track: 63, .. })
                    ));
                }
                if full {
                    for _ in 0..CONTROL_REPLY_RESERVE {
                        assert!(matches!(
                            pipes.replies.pop(),
                            Some(Reply::Fault { track: 63, .. })
                        ));
                    }
                } else {
                    assert!(matches!(
                        pipes.replies.pop(),
                        Some(Reply::Fault {
                            track: 0,
                            token: 7,
                            message: "Native DSP completion reply queue is full",
                        })
                    ));
                }
                assert!(pipes.replies.pop().is_none());
                pipes.reclaim();
                assert_eq!(pipes.outstanding.load(Relaxed), 1);
            }
        }

        #[test]
        fn a_full_control_reply_queue_does_not_replace_the_installed_chain() {
            let owner = Pipes::starting(0, true);
            let pipes = owner.dsp.as_ref().unwrap();
            let mut mixer = DspMixer::new();
            let mut control = DspControl::new();
            control.handle(open(0, 7), 0, pipes).unwrap();
            mixer.control(pipes, 0, 0, |_, _, _| {});
            assert!(matches!(
                pipes.replies.pop(),
                Some(Reply::Ready { track: 0, token: 7 })
            ));
            for _ in 0..REPLY_CAPACITY {
                assert!(pipes.reply(Reply::Fault {
                    track: 63,
                    token: 9,
                    message: "fill"
                }));
            }
            control.handle(open(0, 8), 0, pipes).unwrap();
            mixer.control(pipes, 0, 0, |_, _, _| panic!("cleared the installed route"));
            assert_eq!(mixer.tracks[0].as_ref().unwrap().token, 7);
            assert_eq!(pipes.dropped_replies(), 1);
            pipes.reclaim();
            assert_eq!(pipes.outstanding.load(Relaxed), 1);
        }

        #[test]
        fn closes_and_reopens_a_track_while_older_setup_is_still_in_flight() {
            let owner = Pipes::starting(0, true);
            let pipes = owner.dsp.as_ref().unwrap();
            let (mut control, jobs, _wake) = control(&owner);
            let engine = WasmDspEngine::new().unwrap();
            let mut mixer = DspMixer::new();

            control.handle(open(0, 7), 0, pipes).unwrap();
            let cancelled = jobs.reserve(&owner, pipes).unwrap();
            mixer.control(pipes, 0, 0, |_, _, _| {});
            assert!(pipes.replies.pop().is_none());
            control
                .handle(
                    Request::Close {
                        track: 0,
                        token: 7,
                        until: None,
                    },
                    0,
                    pipes,
                )
                .unwrap();
            // Identity alone would accept the old result when a client reuses this token.
            control.handle(open(0, 7), 0, pipes).unwrap();
            let successor = jobs.reserve(&owner, pipes).unwrap();
            let generation = successor.0.generation;
            let old = prepared_chain(&engine, &cancelled.0);
            let new = prepared_chain(&engine, &successor.0);
            publication(pipes, cancelled, Ok(old));
            publication(pipes, successor, Ok(new));

            mixer.control(pipes, 0, 0, |_, _, _| {});
            assert_eq!(mixer.tracks[0].as_ref().unwrap().generation, generation);
            assert!(matches!(
                pipes.replies.pop(),
                Some(Reply::Ready { track: 0, token: 7 })
            ));
            assert!(pipes.replies.pop().is_none());
            pipes.reclaim();
            assert_eq!(pipes.outstanding.load(Relaxed), 1);
        }

        #[test]
        fn pending_setup_does_not_hold_up_live_events_for_another_track() {
            let owner = Pipes::starting(0, true);
            let pipes = owner.dsp.as_ref().unwrap();
            let (mut control, jobs, _wake) = control(&owner);
            let engine = WasmDspEngine::new().unwrap();
            let mut mixer = DspMixer::new();
            control.handle(open(0, 7), 0, pipes).unwrap();
            let active = jobs.reserve(&owner, pipes).unwrap();
            let chain = prepared_chain(&engine, &active.0);
            publication(pipes, active, Ok(chain));
            mixer.control(pipes, 0, 0, |_, _, _| {});
            assert!(matches!(
                pipes.replies.pop(),
                Some(Reply::Ready { track: 0, token: 7 })
            ));

            control.handle(open(1, 8), 0, pipes).unwrap();
            let pending = jobs.reserve(&owner, pipes).unwrap();
            control
                .handle(
                    Request::Live {
                        track: 0,
                        token: 7,
                        event: LiveEvent::On { note: 65., vel: 1. },
                    },
                    0,
                    pipes,
                )
                .unwrap();
            mixer.control(pipes, 128, 0, |_, _, _| {});
            assert_eq!(
                mixer.tracks[0].as_ref().unwrap().current.live[0].offset,
                128
            );
            assert!(mixer.tracks[1].is_none());
            assert!(pipes.replies.pop().is_none());

            publication(
                pipes,
                pending,
                Err(SetupError::new("Kernel preparation failed")),
            );
            mixer.control(pipes, 128, 0, |_, _, _| {});
            assert!(matches!(
                pipes.replies.pop(),
                Some(Reply::SetupFault {
                    track: 1,
                    token: 8,
                    ..
                })
            ));
            assert!(mixer.tracks[0].is_some());
            assert_eq!(pipes.outstanding.load(Relaxed), 1);
        }

        #[test]
        fn all_tracks_can_replace_their_chains_with_one_pending_request_each() {
            let owner = Pipes::starting(0, true);
            let pipes = owner.dsp.as_ref().unwrap();
            let (mut control, jobs, _wake) = control(&owner);
            // Every track has a live or draining guest. Superseded jobs
            // have not allocated a guest, so only the newest job uses a slot.
            pipes.outstanding.store(TRACKS, Relaxed);
            for token in 1..=4 {
                for track in 0..TRACKS {
                    control.handle(open(track, token), 0, pipes).unwrap();
                }
            }
            assert_eq!(pipes.outstanding.load(Relaxed), TRACKS);
            let mut successors = Vec::new();
            for track in 0..TRACKS {
                let (job, reservation) = jobs.reserve(&owner, pipes).unwrap();
                assert_eq!((job.track, job.token), (track, 4));
                assert_eq!(pipes.requested[track].load(Relaxed), job.generation);
                successors.push(reservation);
            }
            assert_eq!(pipes.outstanding.load(Relaxed), MAX_CHAINS);

            control.handle(open(0, 5), 0, pipes).unwrap();
            control.handle(open(1, 5), 0, pipes).unwrap();
            control
                .handle(
                    Request::Close {
                        track: 0,
                        token: 5,
                        until: None,
                    },
                    0,
                    pipes,
                )
                .unwrap();
            assert!(jobs.reserve(&owner, pipes).is_none());
            assert_eq!(pipes.requested[0].load(Relaxed), 0);
            drop(successors);
            let (job, reservation) = jobs.reserve(&owner, pipes).unwrap();
            assert_eq!((job.track, job.token), (1, 5));
            drop(reservation);
            assert!(jobs.reserve(&owner, pipes).is_none());
            assert_eq!(pipes.outstanding.load(Relaxed), TRACKS);
        }

        #[test]
        fn shutdown_invalidates_prepared_results_and_wakes_the_setup_lane() {
            let owner = Pipes::starting(0, true);
            let pipes = owner.dsp.as_ref().unwrap();
            let (mut control, jobs, wake) = control(&owner);
            let engine = WasmDspEngine::new().unwrap();
            let mut mixer = DspMixer::new();
            control.handle(open(0, 7), 0, pipes).unwrap();
            let ready = jobs.reserve(&owner, pipes).unwrap();
            let chain = prepared_chain(&engine, &ready.0);
            publication(pipes, ready, Ok(chain));
            wake.try_recv().unwrap();
            drop(control);
            assert!(pipes.stopping_setup.load(Relaxed));
            assert_eq!(wake.try_recv(), Err(mpsc::TryRecvError::Disconnected));
            mixer.control(pipes, 0, 0, |_, _, _| {});
            assert!(mixer.tracks[0].is_none());
            assert!(pipes.replies.pop().is_none());
            pipes.reclaim();
            assert_eq!(pipes.outstanding.load(Relaxed), 0);
        }

        #[test]
        fn abandoned_setup_releases_its_reservation_and_a_closed_lane_rejects_work() {
            let owner = Pipes::starting(0, true);
            let pipes = owner.dsp.as_ref().unwrap();
            let (mut control, jobs, wake) = control(&owner);
            control.handle(open(0, 7), 0, pipes).unwrap();
            let job = jobs.reserve(&owner, pipes).unwrap();
            assert_eq!(pipes.outstanding.load(Relaxed), 1);
            drop(job);
            assert_eq!(pipes.outstanding.load(Relaxed), 0);
            drop(wake);
            assert!(control.handle(open(0, 8), 0, pipes).is_err());
            assert!(jobs.reserve(&owner, pipes).is_none());
            assert_eq!(pipes.requested[0].load(Relaxed), 0);
        }
    }
}

#[cfg(feature = "wasm-dsp")]
pub use runtime::{CallbackQuantum, DspControl, DspMixer, DspPipes, Update};
