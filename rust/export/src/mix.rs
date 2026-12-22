#[cfg(target_arch = "wasm32")]
use wasm_bindgen::prelude::*;
use wubl_mixer::{BLOCK, MASTER_RING, RINGS, Stereo, mix_direct, mix_into, mix_ramp};

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
#[derive(Clone, Copy, PartialEq)]
pub enum OfflineTap {
    Master,
    PostFader,
    PostFx,
}

struct Source {
    ring: usize,
    strip: Vec<Stereo>,
    raw: Vec<Stereo>,
}

impl Source {
    fn new(ring: usize) -> Self {
        Self {
            ring,
            strip: Vec::new(),
            raw: Vec::new(),
        }
    }

    fn direct_signal(&self) -> (usize, &[Stereo]) {
        (self.ring, &self.strip)
    }

    fn require(&mut self, raw: bool) {
        let data = if raw { &mut self.raw } else { &mut self.strip };
        data.resize(BLOCK, [0.0; 2]);
    }
}

struct Stem {
    /// None selects the mixer's direct rings. Some(empty) means silence.
    sources: Option<Vec<usize>>,
    tap: OfflineTap,
}

/// Strip gains for this block. A missing endpoint holds the current value,
/// including a newly automated value that differs from the project fader.
#[derive(Clone, Copy)]
pub struct StemGains<'a> {
    pub start: &'a [f32],
    pub end: Option<&'a [f32]>,
}

fn pair(gains: &[f32], ring: usize) -> [f64; 2] {
    gains
        .as_chunks::<2>()
        .0
        .get(ring)
        .copied()
        .unwrap_or([f32::NAN; 2])
        .map(f64::from)
}

impl Stem {
    fn accumulate(&self, out: &mut [Stereo], source: &Source, gains: StemGains<'_>) {
        if self.tap == OfflineTap::PostFx {
            mix_into(out, &source.raw, [1.0; 2]);
        } else if let Some(to) = gains.end {
            mix_ramp(
                out,
                &source.strip,
                pair(gains.start, source.ring),
                pair(to, source.ring),
            );
        } else {
            mix_into(out, &source.strip, pair(gains.start, source.ring));
        }
    }
}

/// One mix plan per render. Keep one block for each requested input and
/// a single output block, regardless of the total duration or stem count.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub struct StemMixer {
    sources: Vec<Source>,
    outputs: Vec<Stem>,
    direct: Vec<u8>,
    gains: Vec<f32>,
    master: f64,
    scratch: Vec<Stereo>,
    pub(crate) needs_gains: bool,
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
impl StemMixer {
    #[cfg_attr(target_arch = "wasm32", wasm_bindgen(constructor))]
    pub fn new(expected: &[u32], direct: &[u8], gains: &[f32], master: f64) -> Self {
        let mut rings = expected.to_vec();
        rings.sort_unstable();
        rings.dedup();
        let sources = rings
            .into_iter()
            .map(|r| r as usize)
            .filter(|&r| r < RINGS)
            .map(Source::new)
            .collect();
        Self {
            sources,
            outputs: Vec::new(),
            direct: direct.to_vec(),
            gains: gains.to_vec(),
            master,
            scratch: vec![[0.0; 2]; BLOCK],
            needs_gains: false,
        }
    }

    /// Compile requested ring sets once. A selected stem never goes through
    /// the live master chain. Its final master fader is a separate operation.
    pub fn add_output(&mut self, only: Option<Vec<u32>>, tap: OfflineTap) {
        let mut selected = Vec::new();
        for (index, source) in self.sources.iter_mut().enumerate() {
            if let Some(request) = &only {
                if source.ring == MASTER_RING || !request.contains(&(source.ring as u32)) {
                    continue;
                }
                selected.push(index);
                source.require(tap == OfflineTap::PostFx);
                self.needs_gains |= tap != OfflineTap::PostFx;
            } else if self.direct.get(source.ring).is_some_and(|&v| v != 0) {
                source.require(false);
            }
        }
        self.outputs.push(Stem {
            sources: only.map(|_| selected),
            tap,
        });
    }
}

impl StemMixer {
    /// A complete row is read exactly once, in ascending ring order. Each
    /// output sees identical inputs even when replies arrived out of order.
    pub fn mix(
        &mut self,
        gains: Option<StemGains<'_>>,
        mut load: impl FnMut(usize, bool, &mut [Stereo]),
        mut store: impl FnMut(usize, &[Stereo]),
    ) {
        let gains = gains.unwrap_or(StemGains {
            start: &self.gains,
            end: None,
        });
        for input in &mut self.sources {
            if !input.strip.is_empty() {
                load(input.ring, false, &mut input.strip);
            }
            if !input.raw.is_empty() {
                load(input.ring, true, &mut input.raw);
            }
        }
        for (index, stem) in self.outputs.iter().enumerate() {
            let out = &mut self.scratch;
            out.fill([0.0; 2]);
            if let Some(sources) = &stem.sources {
                for &id in sources {
                    stem.accumulate(out, &self.sources[id], gains);
                }
            } else {
                let rings = self.sources.iter().map(Source::direct_signal);
                mix_direct(out, rings, &self.direct, &self.gains);
            }
            // Round each strip addition before applying the master fader.
            if stem.tap == OfflineTap::Master && self.master != 1.0 {
                for s in out.as_flattened_mut() {
                    *s = (f64::from(*s) * self.master) as f32;
                }
            }
            store(index, out);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use OfflineTap::*;

    #[test]
    fn direct_and_selected_stems_apply_the_correct_gains() {
        let mut direct = [0; RINGS];
        direct[0] = 1;
        direct[MASTER_RING] = 1;
        let mut gains = [1.0; RINGS * 2];
        gains[0] = 0.5;
        let rings = [2, MASTER_RING as u32, 1, 0, 0, 999];
        for master in [1.0, 0.25] {
            let mut m = StemMixer::new(&rings, &direct, &gains, master);
            m.add_output(None, Master);
            m.add_output(Some(vec![0, 1, MASTER_RING as u32]), Master);
            m.add_output(Some(vec![1]), PostFader);
            m.add_output(Some(vec![1]), PostFx);
            m.add_output(Some(vec![]), Master);
            m.add_output(None, PostFader);
            assert!(m.needs_gains);

            let mut reads = Vec::new();
            let mut blocks = Vec::new();
            let mut end = gains;
            end[2] = 0.;
            let mut fill = |ring, raw, dst: &mut [Stereo]| {
                reads.push((ring, raw));
                let x = if raw { 8. } else { ring as f32 + 1. };
                dst.fill([x, -x]);
            };
            let ramp = StemGains {
                start: &gains,
                end: Some(&end),
            };
            m.mix(Some(ramp), &mut fill, |_, data| blocks.push(data.to_vec()));
            let gain = master as f32;
            assert_eq!(blocks[0][0], [73.5 * gain, -74. * gain]);
            assert_eq!(blocks[1][0], [2.5 * gain, -3. * gain]);
            assert_eq!(blocks[2][BLOCK / 2], [1., -2.]);
            assert_eq!(blocks[3][0], [8., -8.]);
            assert_eq!(blocks[4][0], [0., 0.]);
            assert_eq!(blocks[5][0], [73.5, -74.]);
            assert_eq!(
                reads,
                [(0, false), (1, false), (1, true), (MASTER_RING, false)]
            );
        }
    }

    #[test]
    fn sorted_addition_exposes_f32_rounding_and_clears_the_previous_block() {
        let mut m = StemMixer::new(&[2, 0, 1], &[1; 3], &[1.; 6], 1.);
        m.add_output(Some(vec![2, 1, 0]), PostFader);
        m.add_output(None, Master);
        let x = [16777216.0, -16777216.0, 1.];
        m.mix(
            None,
            |ring, _, p| p.fill([x[ring]; 2]),
            |_, out| {
                assert!(out.iter().all(|&pair| pair == [1.; 2]));
            },
        );
        m.mix(
            None,
            |_, _, p| p.fill([0.; 2]),
            |_, out| {
                assert!(out.iter().all(|&pair| pair == [0.; 2]));
            },
        );
    }

    #[test]
    fn a_shared_endpoint_holds_the_current_gain_only_for_requested_stems() {
        let mut m = StemMixer::new(&[0, 1], &[1, 1], &[1.; 4], 0.5);
        m.add_output(None, Master);
        m.add_output(Some(vec![0]), Master);
        m.add_output(Some(vec![1]), PostFader);
        m.add_output(Some(vec![0]), PostFx);
        let current = StemGains {
            start: &[0.25, 0.5, 1., 1.],
            end: None,
        };
        let expected = [[0.75, 0.75], [0.125, 0.25], [0.5; 2], [0.125; 2]];
        m.mix(
            Some(current),
            |ring, raw, data| {
                let v = if raw { 0.125 } else { [1., 0.5][ring] };
                data.fill([v; 2]);
            },
            |index, out| assert!(out.iter().all(|&pair| pair == expected[index])),
        );
    }

    #[test]
    fn a_raw_freeze_reads_no_post_strip_audio() {
        let mut m = StemMixer::new(&[0, 1], &[1; 2], &[0.; 4], 0.);
        m.add_output(Some(vec![1]), PostFx);
        assert!(!m.needs_gains);
        m.mix(
            None,
            |ring, raw, p| {
                assert_eq!(ring, 1);
                assert!(raw);
                p.fill([0.5; 2]);
            },
            |_, out| assert_eq!(out[0], [0.5; 2]),
        );
    }
}
