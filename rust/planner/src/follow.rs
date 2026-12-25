//! Scene changes are scheduled in transport time. Exact export boundaries
//! supersede follows. A manual launch also wins on the same tick.

use crate::clock::Clock;
use crate::score::{Action, Follow, Score};
use crate::states::States;
use crate::track::{Mark, Pending};
use std::collections::VecDeque;

#[derive(Default)]
pub(crate) struct Scenes {
    pub pending: Vec<Mark>,
    pub active: Option<Mark>,
    exact: VecDeque<(f64, Option<usize>)>,
}

impl Scenes {
    pub fn clear(&mut self) {
        self.pending.clear();
        self.active = None;
        self.exact.clear();
    }

    pub fn queue(&mut self, row: Option<usize>, tick: f64) {
        let i = self.exact.partition_point(|(at, _)| *at < tick);
        if i < self.exact.len() && self.exact[i].0 == tick {
            self.exact[i].1 = row;
        } else {
            self.exact.insert(i, (tick, row));
        }
    }

    pub fn next(&self) -> f64 {
        self.exact.front().map_or(f64::INFINITY, |p| p.0)
    }

    pub fn apply_exact(&mut self, score: &Score, tracks: &mut States, tick: f64) {
        while let Some(&(_, row)) = self.exact.front().filter(|x| x.0 <= tick) {
            self.exact.pop_front();
            self.pending.clear();
            if let Some(row) = row {
                self.pending.push(Mark { tick, row });
            } else {
                self.active = None;
            }
            queue_row(score, tracks, row, tick, true);
        }
    }

    pub fn land(&mut self, from: f64, to: f64, clock: &Clock, marks: Option<&mut Vec<Mark>>) {
        let mut marks = marks;
        self.pending.retain(|p| {
            if p.tick >= to {
                return true;
            }
            let at = p.tick.max(from);
            if let Some(output) = marks.as_mut()
                && at >= clock.song_from
            {
                output.push(Mark {
                    tick: clock.map.at(at),
                    row: p.row,
                });
            }
            self.active = Some(Mark {
                tick: at,
                row: p.row,
            });
            false
        });
    }

    fn rule(&self, score: &Score, clock: &Clock) -> Option<(Mark, Follow, f64)> {
        let active = self.active?;
        let rule = score.follows.get(active.row).copied().flatten()?;
        let at = if clock.song_from.is_infinite() {
            active.tick
        } else {
            clock.map.at(active.tick)
        };
        let duration = rule.bars * score.scene_length(active.row, at);
        (duration > 0.).then_some((active, rule, duration))
    }

    pub fn due(&self, score: &Score, clock: &Clock) -> Option<f64> {
        self.rule(score, clock)
            .map(|(active, _, len)| active.tick + len)
    }

    pub fn follow(
        &mut self,
        score: &Score,
        clock: &Clock,
        tracks: &mut States,
        range: std::ops::Range<f64>,
    ) {
        let Some((active, rule, len)) = self.rule(score, clock) else {
            return;
        };
        let mut due = active.tick + len;
        if due < range.start {
            // The follow interval was shortened during playback.
            due += ((range.start - due) / len).ceil() * len;
        }
        if due >= range.end {
            self.active = Some(Mark {
                tick: due - len,
                ..active
            });
            return;
        }
        if self.pending.iter().any(|q| q.tick <= due) {
            return;
        }
        let mut random =
            SceneDice((active.row as u32).wrapping_mul(73_856_093) ^ (due % 4_294_967_296.) as u32);
        if random.draw() >= rule.chance.unwrap_or(1.) {
            self.active = Some(Mark {
                tick: due,
                ..active
            });
            return;
        }
        if matches!(rule.action, Action::Stop) {
            queue_row(score, tracks, None, due, false);
            self.active = None;
        } else if let Some(row) = choose(score, active.row, rule.action, &mut random) {
            self.pending.push(Mark { tick: due, row });
            queue_row(score, tracks, Some(row), due, false);
        } else {
            self.active = Some(Mark {
                tick: due,
                ..active
            });
        }
    }
}

pub(crate) fn queue_row(
    score: &Score,
    tracks: &mut States,
    row: Option<usize>,
    at: f64,
    force: bool,
) {
    for (i, spec) in score.tracks.iter().take(tracks.len()).enumerate() {
        let state = &mut tracks[i];
        if force || state.queued.is_none_or(|q| q.at > at) {
            let slot = row.filter(|&index| spec.slot(index).is_some());
            state.queued = Some(Pending {
                slot,
                at,
                timeline: false,
            });
        }
    }
}

fn choose(score: &Score, row: usize, action: Action, dice: &mut SceneDice) -> Option<usize> {
    let n = score.follows.len();
    let populated = |&i: &usize| score.tracks.iter().any(|t| t.slot(i).is_some());
    match action {
        Action::Again => Some(row),
        Action::First => (0..n).find(populated),
        Action::Next => (1..=n).map(|k| (row + k) % n).find(populated),
        Action::Prev => (1..=n).map(|k| (row + n - k) % n).find(populated),
        _ => {
            let others = (0..n).filter(|&i| i != row).filter(populated);
            let count = others.clone().count();
            if count == 0 {
                return populated(&row).then_some(row);
            }
            others
                .into_iter()
                .nth((dice.draw() * count as f64) as usize)
        }
    }
}

/// Mulberry32 uses JS bitwise operations and Math.imul, both modulo 2^32.
struct SceneDice(u32);

impl SceneDice {
    fn draw(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6d2b79f5);
        let a = self.0;
        let mut t = (a ^ (a >> 15)).wrapping_mul(1 | a);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(61 | t));
        (t ^ (t >> 14)) as f64 / 4_294_967_296.
    }
}
