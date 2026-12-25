use crate::Id;
use wubl_sample::Zone;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Event {
    pub t: f64,
    pub payload: Payload,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Payload {
    Panic,
    Off(f64),
    Param(Id, f64),
    Fx(f64, Id, f64),
    Zone(f64, Zone),
    On(f64, f64),
    /// The host keeps opaque data by handle until its event is consumed.
    Data(Id, bool),
    /// Address and event index in an immutable pattern. None starts the pattern.
    Pattern(i32, Option<usize>),
    Stop,
    /// User input and transport flushes preserve the protocol key order.
    LiveOn(f64, f64),
    LiveOff(f64),
    LiveStop,
}

impl Event {
    pub fn new(t: f64, payload: Payload) -> Self {
        Self { t, payload }
    }

    fn rank(&self) -> u8 {
        match self.payload {
            Payload::Panic => 0,
            Payload::Off(_)
            | Payload::LiveOff(_)
            | Payload::Stop
            | Payload::LiveStop
            | Payload::Data(_, true) => 1,
            Payload::Param(..) => 2,
            Payload::Fx(..) | Payload::Zone(..) => 3,
            _ => 4,
        }
    }

    pub fn sort(events: &mut [Event]) {
        // Stable ties keep note expression after its attack, and retain the
        // source ordering of Torus edits at coincident ticks.
        if events.len() > 1 {
            events.sort_by(|a, b| a.t.total_cmp(&b.t).then_with(|| a.rank().cmp(&b.rank())));
        }
    }

    /// Tag followed by the frame and only the fields needed by this event.
    pub fn pack(&self, out: &mut Vec<f64>) {
        let t = self.t;
        match self.payload {
            Payload::Panic => out.extend([0., t]),
            Payload::Off(pitch) => out.extend([1., t, pitch]),
            Payload::Param(id, value) => out.extend([2., t, id as f64, value]),
            Payload::Fx(pitch, id, value) => out.extend([3., t, pitch, id as f64, value]),
            Payload::Zone(pitch, z) => out.extend([
                4.,
                t,
                pitch,
                z.sample as f64,
                z.start,
                z.frames,
                z.semis,
                z.gain,
                f64::from(z.reverse),
            ]),
            Payload::On(pitch, vel) => out.extend([5., t, pitch, vel]),
            Payload::Data(token, _) => out.extend([6., t, token as f64]),
            Payload::Pattern(index, event) => {
                out.extend([7., t, index as f64, event.map_or(-1., |i| i as f64)])
            }
            Payload::Stop => out.extend([8., t]),
            Payload::LiveOn(pitch, vel) => out.extend([9., t, pitch, vel]),
            Payload::LiveOff(pitch) => out.extend([10., t, pitch]),
            Payload::LiveStop => out.extend([11., t]),
        }
    }
}
