//! Fader changes are immediate. Topology changes take effect at the first
//! block stamped with the new route, even if an earlier block is buffered.
use crate::pcm::{CAPACITY, SLOTS};
use std::cmp::Reverse;
use wubl_mixer::{RINGS, Stereo};

pub type Mask = [u8; RINGS];

#[derive(Clone, Copy)]
pub struct Faders {
    pub gains: [Stereo; RINGS],
    pub master: f64,
    pub direct: Mask,
}

impl Faders {
    pub fn new() -> Self {
        Self {
            gains: [[0.; 2]; RINGS],
            master: 1.,
            direct: [1; RINGS],
        }
    }

    fn update_levels(&mut self, levels: &Self) {
        self.gains = levels.gains;
        self.master = levels.master;
    }
}

struct Cutover {
    frame: u64,
    faders: Option<(Faders, bool)>,
    expected: Option<Mask>,
}

pub struct Controls {
    pub faders: Faders,
    pub expected: Mask,
    pending: Vec<Cutover>,
}

impl Controls {
    pub fn new() -> Self {
        Self {
            faders: Faders::new(),
            expected: [0; RINGS],
            pending: Vec::with_capacity(SLOTS),
        }
    }

    pub fn clear(&mut self) {
        self.pending.clear();
    }

    fn edit(&mut self, now: u64, frame: u64) -> Option<&mut Cutover> {
        if frame >= now + CAPACITY {
            return None;
        }
        // Nearest first at the back, so consuming a cutover never shifts a queue.
        let index = match self
            .pending
            .binary_search_by_key(&Reverse(frame), |c| Reverse(c.frame))
        {
            Ok(i) => i,
            Err(_) if self.pending.len() == SLOTS => return None,
            Err(i) => {
                self.pending.insert(
                    i,
                    Cutover {
                        frame,
                        faders: None,
                        expected: None,
                    },
                );
                i
            }
        };
        self.pending.get_mut(index)
    }

    pub fn gains(&mut self, now: u64, frame: u64, next: Faders, preserve: bool) {
        if frame > now {
            if let Some(edit) = self.edit(now, frame) {
                edit.faders = Some((next, preserve));
            }
        } else if preserve {
            self.faders.update_levels(&next);
            for edit in &mut self.pending {
                if let Some((values, _)) = &mut edit.faders {
                    values.update_levels(&next);
                }
            }
        } else {
            self.faders = next;
        }
    }

    pub fn expect(&mut self, now: u64, frame: u64, mask: Mask) {
        if frame <= now {
            self.expected = mask;
        } else if let Some(edit) = self.edit(now, frame) {
            edit.expected = Some(mask);
        }
    }

    pub fn advance(&mut self, now: u64) {
        while let Some(edit) = self.pending.pop_if(|edit| edit.frame <= now) {
            if let Some((values, preserve)) = edit.faders {
                if preserve {
                    self.faders.update_levels(&values);
                } else {
                    self.faders = values;
                }
            }
            if let Some(mask) = edit.expected {
                self.expected = mask;
            }
        }
    }
}
