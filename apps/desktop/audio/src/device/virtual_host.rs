//! An in-memory driver. The production callbacks receive CPAL sample types,
//! timestamps and configuration values, with no OS or physical device access.
use ::cpal::{
    DeviceDescription, DeviceDescriptionBuilder, InputCallbackInfo, InputStreamTimestamp,
    OutputCallbackInfo, OutputStreamTimestamp, Sample, StreamInstant, SupportedBufferSize,
    SupportedStreamConfig,
};
pub(super) use ::cpal::{
    Error, ErrorKind, FromSample, InterfaceType, SampleFormat, SizedSample, StreamConfig, I24,
};
use serde_json::Value;
use std::{cell::RefCell, collections::VecDeque, time::Duration};

#[derive(Clone, Copy)]
pub(super) struct Device {
    pub uid: Option<&'static str>,
    pub name: Option<&'static str>,
    pub interface: InterfaceType,
    pub output: bool,
    pub input: bool,
    pub format: Option<SupportedStreamConfig>,
    pub error: Option<ErrorKind>,
    pub play_fails: bool,
    pub build_fails: bool,
    pub callbacks: usize,
}

impl Device {
    pub fn new(uid: &'static str, format: SampleFormat) -> Self {
        Self {
            uid: Some(uid),
            name: Some(uid),
            interface: InterfaceType::default(),
            input: true,
            output: true,
            format: Some(SupportedStreamConfig::new(
                2,
                48_000,
                SupportedBufferSize::Unknown,
                format,
            )),
            error: None,
            play_fails: false,
            build_fails: false,
            callbacks: 1,
        }
    }

    pub fn id(&self) -> Result<Identifier, Error> {
        self.uid.map(Identifier).ok_or_else(unavailable)
    }

    pub fn description(&self) -> Result<DeviceDescription, Error> {
        Ok(
            DeviceDescriptionBuilder::new(self.name.ok_or_else(unavailable)?)
                .interface_type(self.interface)
                .build(),
        )
    }

    pub fn supports_output(&self) -> bool {
        self.output
    }
    pub fn supports_input(&self) -> bool {
        self.input
    }

    pub fn default_input_config(&self) -> Result<SupportedStreamConfig, Error> {
        self.format.ok_or_else(unavailable)
    }

    pub fn default_output_config(&self) -> Result<SupportedStreamConfig, Error> {
        self.format.ok_or_else(unavailable)
    }

    fn stream(&self, mut notify: impl FnMut(Error)) -> Result<Stream, Error> {
        if self.build_fails {
            return Err(unavailable());
        }
        if let Some(kind) = self.error {
            notify(kind.into());
        }
        Ok(Stream {
            play_fails: self.play_fails,
        })
    }

    pub fn build_output_stream<T: SizedSample + FromSample<f32>>(
        &self,
        config: StreamConfig,
        mut render: impl FnMut(&mut [T], &OutputCallbackInfo),
        notify: impl FnMut(Error),
        _timeout: Option<Duration>,
    ) -> Result<Stream, Error> {
        let info = OutputCallbackInfo::new(OutputStreamTimestamp {
            playback: StreamInstant::new(0, 10_000_000),
            callback: StreamInstant::ZERO,
        });
        let mut out = vec![T::from_sample(0.5f32); super::B * usize::from(config.channels)];
        for _ in 0..self.callbacks {
            render(&mut out, &info);
            let silent = out.iter().all(|&sample| sample == T::EQUILIBRIUM);
            scenario(|s| s.silence.push(silent));
        }
        self.stream(notify)
    }

    pub fn build_input_stream<T: SizedSample>(
        &self,
        config: StreamConfig,
        mut capture: impl FnMut(&[T], &InputCallbackInfo),
        notify: impl FnMut(Error),
        _timeout: Option<Duration>,
    ) -> Result<Stream, Error> {
        let info = InputCallbackInfo::new(InputStreamTimestamp {
            callback: StreamInstant::ZERO,
            capture: StreamInstant::ZERO,
        });
        let channels = usize::from(config.channels);
        let mut input = vec![T::EQUILIBRIUM; super::B * channels];
        for frame in input.chunks_exact_mut(channels) {
            frame[0] = (T::IDENTITY / (T::IDENTITY + T::IDENTITY)).to_sample();
        }
        // Split a device callback at an irregular offset to test the retained
        // resampling phase and the next interleaved destination index.
        for _ in 0..self.callbacks {
            capture(&input[..173 * channels], &info);
            capture(&input[173 * channels..], &info);
        }
        self.stream(notify)
    }
}

fn unavailable() -> Error {
    ErrorKind::DeviceNotAvailable.into()
}

pub(super) struct Stream {
    play_fails: bool,
}

impl Stream {
    pub fn play(&self) -> Result<(), Error> {
        if self.play_fails {
            Err(unavailable())
        } else {
            Ok(())
        }
    }
}

pub(super) struct Identifier(&'static str);

impl Identifier {
    pub fn id(&self) -> &str {
        self.0
    }
    pub fn name(&self) -> &str {
        self.0
    }
}

#[derive(Default)]
pub(super) struct Scenario {
    pub devices: Vec<Device>,
    pub output: Option<Device>,
    pub replacements: VecDeque<Option<Device>>,
    pub input: Option<Device>,
    pub fail_listing: bool,
    pub silence: Vec<bool>,
    pub events: Vec<Value>,
    pub on_output: Option<Box<dyn FnMut(usize)>>,
    pub on_poll: Option<Box<dyn FnOnce()>>,
}

thread_local! {
    static STATE: RefCell<Scenario> = RefCell::default();
}

pub(super) fn scenario<T>(op: impl FnOnce(&mut Scenario) -> T) -> T {
    STATE.with_borrow_mut(op)
}

pub(super) fn record(message: Value) {
    scenario(|s| {
        let output = message["t"] == "output";
        s.events.push(message);
        if output {
            let count = s.events.iter().filter(|e| e["t"] == "output").count();
            if let Some(notify) = &mut s.on_output {
                notify(count);
            }
        }
    });
}

pub(super) struct Host;

pub(super) fn default_host() -> Host {
    Host
}

impl Host {
    pub fn id(&self) -> Identifier {
        Identifier("in-memory CPAL")
    }

    pub fn devices(&self) -> Result<std::vec::IntoIter<Device>, Error> {
        scenario(|s| {
            if s.fail_listing {
                return Err(unavailable());
            }
            Ok(s.devices.clone().into_iter())
        })
    }

    pub fn output_devices(&self) -> Result<impl Iterator<Item = Device>, Error> {
        Ok(self.devices()?.filter(Device::supports_output))
    }

    pub fn input_devices(&self) -> Result<impl Iterator<Item = Device>, Error> {
        Ok(self.devices()?.filter(Device::supports_input))
    }

    pub fn default_output_device(&self) -> Option<Device> {
        scenario(|s| {
            if !s.events.is_empty() {
                if let Some(callback) = s.on_poll.take() {
                    callback();
                }
            }
            s.replacements.pop_front().unwrap_or(s.output)
        })
    }

    pub fn default_input_device(&self) -> Option<Device> {
        scenario(|s| s.input)
    }
}
