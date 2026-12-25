//! Wubl 0.6 processors over FLOW. The host stamps all events in sample frames.
mod controls;
mod render;

pub use controls::{Param, Patch, page, strings};
use flow_guest::{Block, Error, Offer, Processor, Result, Signal, Value, map};

pub enum Note<'a> {
    On(u8, f64),
    Off(u8),
    Effect(u8, &'a str, f64),
}

pub trait Module: Sized {
    type Control: Copy + PartialEq;
    const EFFECT: bool = false;
    const OFFLINE_SPANS: bool = false;

    fn params() -> Vec<(Self::Control, Param)>;
    fn description(params: Vec<Value>) -> Value;
    fn new(rate: f64) -> Self;
    fn param(&mut self, key: Self::Control, value: f64);
    fn panic(&mut self);
    fn note(&mut self, _note: Note<'_>) {}
    fn sample(&mut self, input: [f64; 2]) -> [f64; 2];

    fn surface(&mut self, _event: &Value, _patch: &Patch<Self::Control>) -> Option<Value> {
        None
    }
}

pub struct Audio<D: Module> {
    patch: Patch<D::Control>,
    block_frames: u32,
    dsp: Option<D>,
}

impl<D: Module> Audio<D> {
    fn configure(&mut self, message: &Value) -> Result<Value> {
        let number = |name| message.get(name).and_then(Value::as_u32);
        let rate = number("sampleRate").filter(|n| (8000..=768000).contains(n));
        let size = number("blockFrames").filter(|n| (1..=8192).contains(n));
        let protocol = message.get("protocol").and_then(Value::as_str);
        if !protocol.is_some_and(|s| s.split('.').next() == Some("0"))
            || number("channels") != Some(2)
            || message.get("encoding").and_then(Value::as_str) != Some("f32")
        {
            return Err(Error::Unsupported);
        }
        // Studio can reconfigure an existing instance for a different export rate.
        let mut dsp = D::new(rate.ok_or(Error::Invalid)?.into());
        self.patch.apply(&mut dsp);
        self.block_frames = size.ok_or(Error::Invalid)?;
        self.dsp = Some(dsp);
        Ok(map! { "type" => "ready" })
    }
}

impl<D: Module> Processor for Audio<D> {
    fn open(_offer: Offer) -> Result<(Self, Value)> {
        let mut patch = Patch(D::params());
        let params = patch
            .0
            .iter_mut()
            .map(|(_, p)| p.take_description())
            .collect();
        let hello = D::description(params);
        Ok((
            Self {
                patch,
                block_frames: 0,
                dsp: None,
            },
            hello,
        ))
    }

    fn process(&mut self, block: Block<'_>) -> Result<()> {
        let dsp = self.dsp.as_mut().ok_or(Error::Invalid)?;
        render::process(dsp, &mut self.patch, block, self.block_frames)
    }

    fn signal(&mut self, signal: Signal<'_>) -> Result<Option<Value>> {
        if !signal.data.is_empty() {
            return Err(Error::Unsupported);
        }
        let message = signal.meta;
        match message.get("type").and_then(Value::as_str) {
            Some("configure") => self.configure(&message).map(Some),
            Some("state.get") => {
                let id = identifier(&message)?;
                Ok(Some(
                    map! { "type" => "state", "id" => id, "state" => self.patch.state() },
                ))
            }
            Some("state.set") => {
                let state = message.get("state").ok_or(Error::Invalid)?;
                self.patch.restore(state, self.dsp.as_mut())?;
                Ok(None)
            }
            Some("surface") => {
                let event = message.get("event").ok_or(Error::Invalid)?;
                Ok(self
                    .dsp
                    .as_mut()
                    .and_then(|dsp| dsp.surface(event, &self.patch)))
            }
            _ => Ok(None),
        }
    }
}

fn identifier(message: &Value) -> Result<&str> {
    message
        .get("id")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty() && s.encode_utf16().count() <= 256)
        .ok_or(Error::Invalid)
}
