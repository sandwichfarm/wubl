use std::collections::BTreeMap;
use wubl_signal::DelayLine;

/// Key by stable source and destination, independent of display order. A
/// direct strip has its own output history separate from a master-bus send.
type Key = (u64, Option<u64>);

#[derive(Default)]
pub(crate) struct DelayBank {
    lines: BTreeMap<Key, DelayLine>,
    scratch: Vec<f32>,
}

impl DelayBank {
    fn line(&mut self, key: Key, delay: usize) -> &mut DelayLine {
        let line = self
            .lines
            .entry(key)
            .or_insert_with(|| DelayLine::new(delay));
        if line.frames() != delay {
            *line = DelayLine::new(delay);
        }
        line
    }

    pub fn edge<'a>(
        &'a mut self,
        pair: (f64, f64),
        t0: f64,
        delay: i32,
        pcm: &'a [f32],
        frames: usize,
    ) -> &'a [f32] {
        if delay <= 0 {
            self.forget_edge(pair.0, pair.1);
            return pcm;
        }
        let key = (pair.0.to_bits(), Some(pair.1.to_bits()));
        let mut buffer = std::mem::take(&mut self.scratch);
        buffer.resize(frames * 2, 0.);
        let input = (!pcm.is_empty()).then_some(pcm);
        self.line(key, delay as usize)
            .process(input, &mut buffer, t0);
        self.scratch = buffer;
        &self.scratch
    }

    pub fn direct(&mut self, key: f64, t0: f64, delay: usize, pcm: &mut [f32]) {
        self.line((key.to_bits(), None), delay)
            .process_in_place(pcm, t0);
    }

    pub fn forget(&mut self, key: f64) {
        self.lines.remove(&(key.to_bits(), None));
    }

    pub fn forget_edge(&mut self, source: f64, bus: f64) {
        if !self.lines.is_empty() {
            self.lines.remove(&(source.to_bits(), Some(bus.to_bits())));
        }
    }

    pub fn clear(&mut self) {
        self.lines.clear();
    }
}
