//! Exercise the typed callbacks independently from ABI framing.
mod allocations;
pub mod mailbox;

use flow_guest::{Block, Error, Offer, Processor, Result, Signal, Value, map};
use wubl_flow_device::{Audio, Module};

pub struct Fixture<D: Module>(Audio<D>);

pub fn configuration(rate: u32) -> Value {
    map! {
        "type" => "configure", "protocol" => "0.6.0", "sampleRate" => rate,
        "channels" => 2, "encoding" => "f32", "blockFrames" => 512,
    }
}

impl<D: Module> Fixture<D> {
    pub fn new() -> Self {
        Self::at_rate(48000).unwrap()
    }

    pub fn at_rate(rate: u32) -> Result<Self> {
        let offer = Offer {
            profile: "wubl.audio/1".into(),
            minor: 0,
            rate,
            capacity: 256,
            max_bytes: 65536,
            config: None,
        };
        let (guest, description) = Audio::<D>::open(offer)?;
        assert_eq!(
            description.get("type").and_then(Value::as_str),
            Some("hello")
        );
        assert_eq!(
            description.get("transport").and_then(Value::as_str),
            Some("flow")
        );
        Ok(Self(guest))
    }

    pub fn signal(&mut self, meta: Value) -> Result<Option<Value>> {
        self.signal_data(meta, &[])
    }

    pub fn signal_data(&mut self, meta: Value, data: &[u8]) -> Result<Option<Value>> {
        self.0.signal(Signal {
            meta,
            data,
            reply: &mut Vec::new(),
        })
    }

    pub fn configure(&mut self) {
        let message = configuration(48000);
        assert_eq!(self.signal(message), Ok(Some(map! { "type" => "ready" })));
    }

    pub fn patch(&mut self, params: Value) -> Result<()> {
        let reply =
            self.signal(map! { "type" => "state.set", "state" => map! { "params" => params } })?;
        assert_eq!(reply, None);
        Ok(())
    }

    pub fn surface(&mut self, event: Value) -> Option<Value> {
        self.signal(map! { "type" => "surface", "event" => event })
            .unwrap()
    }

    pub fn work(&mut self, meta: Value, input: &[u8], count: u32) -> Result<Vec<u8>> {
        let mut output = vec![0; count as usize * 8];
        // The metadata has already been decoded. The Wubl adapter must
        // borrow the supplied input and render into the given destination.
        let (render, count) = allocations::measure(|| {
            self.0.process(Block {
                start: 0,
                count,
                input,
                output: &mut output,
                meta: Some(meta),
            })
        });
        assert_eq!(count, 0, "unexpected heap allocation during render");
        render?;
        Ok(output)
    }

    pub fn block(&mut self, events: Vec<Value>, input: &[u8]) -> Result<Vec<u8>> {
        let mut meta = map! { "bpm" => 120, "playing" => true, "events" => events };
        if let Value::Map(fields) = &mut meta
            && !input.is_empty()
        {
            fields.push(("hasInput".into(), true.into()));
        }
        let pcm = self.work(meta, input, 512)?;
        for sample in pcm.as_chunks::<4>().0 {
            if !(-4.0..=4.0).contains(&f32::from_le_bytes(*sample)) {
                return Err(Error::Failed);
            }
        }
        Ok(pcm)
    }
}

pub fn bits(pcm: &[u8], frame: usize) -> [u32; 2] {
    let (samples, _) = pcm.as_chunks::<4>();
    [
        u32::from_le_bytes(samples[frame * 2]),
        u32::from_le_bytes(samples[frame * 2 + 1]),
    ]
}
