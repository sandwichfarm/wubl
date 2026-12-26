//! Wubl 0.6 processors over FLOW. The host stamps all events in sample frames.
mod controls;
mod panel;
mod render;
mod surface;

pub use controls::{Param, Patch};
pub use panel::{Page, Panel};
pub use surface::{Drawing, Gesture, SurfaceReply};

#[doc(hidden)]
pub use flow_guest::export as export_processor;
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
    fn panel() -> Panel;
    fn new(rate: f64) -> Self;
    fn param(&mut self, key: Self::Control, value: f64);
    fn panic(&mut self);
    fn note(&mut self, _note: Note<'_>) {}
    fn sample(&mut self, input: [f64; 2]) -> [f64; 2];

    fn surface(
        &mut self,
        _event: Gesture<'_>,
        _patch: &Patch<Self::Control>,
    ) -> Option<SurfaceReply> {
        None
    }
}

/// Register one instrument or effect. A conflicting DSP role fails at build time.
///
/// ```
/// wubl_flow_device::register!(instrument wubl_flow_acid::Acid, "acid");
/// ```
///
/// ```compile_fail,E0080
/// wubl_flow_device::register!(effect wubl_flow_acid::Acid, "acid");
/// ```
#[macro_export]
macro_rules! register {
    (instrument $module:ty, $name:literal) => {
        $crate::register!(@binding $module, $name, "instrument", false);
    };
    (effect $module:ty, $name:literal) => {
        $crate::register!(@binding $module, $name, "effect", true);
    };
    (@binding $module:ty, $name:literal, $role:literal, $effect:literal) => {
        const _: () = assert!(<$module as $crate::Module>::EFFECT == $effect);
        $crate::export_processor!(
            $crate::Audio<$module>,
            profile = "wubl.audio/1",
            name = $name,
            role = $role,
            max_bytes = 65536
        );
    };
}

#[doc(hidden)]
pub struct Audio<D: Module> {
    rate: u32,
    patch: Patch<D::Control>,
    block_frames: u32,
    dsp: Option<D>,
}

impl<D: Module> Audio<D> {
    fn configure(&mut self, message: &Value) -> Result<Value> {
        let number = |name| message.get(name).and_then(Value::as_u32);
        let size = number("blockFrames").filter(|n| (1..=8192).contains(n));
        let protocol = message.get("protocol").and_then(Value::as_str);
        if !protocol.is_some_and(|s| s.split('.').next() == Some("0"))
            || number("channels") != Some(2)
            || message.get("encoding").and_then(Value::as_str) != Some("f32")
        {
            return Err(Error::Unsupported);
        }
        // Changing the frame clock requires a fresh session. Validate before
        // allocating DSP state or resetting any existing delay history.
        if number("sampleRate") != Some(self.rate) {
            return Err(Error::Invalid);
        }
        let frames = size.ok_or(Error::Invalid)?;
        let mut dsp = D::new(self.rate.into());
        self.patch.apply(&mut dsp);
        self.block_frames = frames;
        self.dsp = Some(dsp);
        Ok(map! { "type" => "ready" })
    }
}

impl<D: Module> Processor for Audio<D> {
    fn open(offer: Offer) -> Result<(Self, Value)> {
        if !(8000..=768000).contains(&offer.rate) {
            return Err(Error::Invalid);
        }
        let mut patch = Patch(D::params());
        let params = patch
            .0
            .iter_mut()
            .map(|(_, p)| p.take_description())
            .collect();
        let hello = panel::hello::<D>(params);
        Ok((
            Self {
                rate: offer.rate,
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
                Ok(Gesture::read(event)
                    .and_then(|input| self.dsp.as_mut()?.surface(input, &self.patch))
                    .map(|reply| reply.0))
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
