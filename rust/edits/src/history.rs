use crate::{Actor, Writer};
use std::cell::RefCell;
use std::collections::VecDeque;
use std::rc::Rc;

pub(crate) const CAPACITY: usize = 200;

#[derive(Clone, Debug, PartialEq)]
pub struct Change<P> {
    pub before: P,
    pub after: P,
}

pub struct Step<P, L> {
    pub change: Change<P>,
    pub label: L,
    pub actor: Actor,
    pub at: f64,
    pub(crate) owner: Option<Rc<()>>,
    replaced: bool,
}

pub(crate) type Entry<P, L> = Rc<RefCell<Step<P, L>>>;

/// Time in a burst is monotonic. The displayed step timestamp uses wall time.
pub struct Burst<L> {
    pub key: L,
    pub gesture: bool,
    pub time: f64,
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Commit {
    Unchanged,
    Saved,
    RolledOver,
    Stale,
}

pub struct Edit<P, L> {
    pub next: P,
    pub remember: bool,
    pub burst: Option<Burst<L>>,
    /// A wall-clock read is needed only for a newly appended step.
    pub timestamp: fn() -> f64,
}

/// Both sides of the cursor are chronological, even when a call is interrupted.
/// A jump changes only the cursor. Branching detaches the discarded redo steps.
pub struct History<P, L> {
    pub(crate) project: P,
    pub(crate) steps: VecDeque<Entry<P, L>>,
    pub(crate) cursor: usize,
    origin: Rc<()>,
    position: u64,
    burst: Option<Burst<L>>,
    crossed_replacement: bool,
}

impl<P: Clone + PartialEq, L: PartialEq> History<P, L> {
    pub fn new(project: P) -> Self {
        Self {
            project,
            steps: VecDeque::new(),
            cursor: 0,
            origin: Rc::new(()),
            position: 0,
            burst: None,
            crossed_replacement: false,
        }
    }

    pub fn project(&self) -> &P {
        &self.project
    }

    pub fn past(&self) -> usize {
        self.cursor
    }

    pub fn future(&self) -> usize {
        self.steps.len() - self.cursor
    }

    /// The history browser and sample keeper read past and future in stack order.
    pub fn visit(&self, mut read: impl FnMut(&Step<P, L>)) {
        for entry in self
            .steps
            .iter()
            .take(self.cursor)
            .chain(self.steps.iter().skip(self.cursor).rev())
        {
            read(&entry.borrow());
        }
    }

    pub fn begin(&self, actor: Actor) -> Writer<P, L> {
        Writer::session(actor, self.origin.clone(), self.position)
    }

    pub fn can_write(&self, writer: &Writer<P, L>) -> bool {
        writer.valid_at(&self.origin, self.position)
    }

    fn merges(&self, writer: &Writer<P, L>, burst: Option<&Burst<L>>) -> bool {
        if self.cursor == 0 {
            return false;
        }
        if writer.owner.is_some() {
            return writer.continues(&self.steps[self.cursor - 1]);
        }
        self.burst.as_ref().zip(burst).is_some_and(|(old, new)| {
            old.key == new.key && (new.gesture || new.time - old.time < 800.0)
        })
    }

    /// Check the writer before evaluating a proposed update. A denial or a
    /// failed label leaves the project, redo branch and burst untouched.
    pub fn commit<E>(
        &mut self,
        writer: &mut Writer<P, L>,
        edit: Edit<P, L>,
        authorize: impl FnOnce(&P, &P) -> Result<(), E>,
        describe: impl FnOnce(&P, &P) -> Result<L, E>,
    ) -> Result<Commit, E> {
        if !self.can_write(writer) {
            return Ok(Commit::Stale);
        }
        if edit.next == self.project {
            return Ok(Commit::Unchanged);
        }
        if writer.actor == Actor::Agent {
            authorize(&self.project, &edit.next)?;
        }
        let mut outcome = Commit::Saved;
        if edit.remember {
            let merge = self.merges(writer, edit.burst.as_ref());
            if merge {
                let mut step = self.steps[self.cursor - 1].borrow_mut();
                step.label = describe(&step.change.before, &edit.next)?;
                step.change.after = edit.next.clone();
                drop(step);
                self.steps.truncate(self.cursor);
            } else {
                let label = describe(&self.project, &edit.next)?;
                let change = Change {
                    before: self.project.clone(),
                    after: edit.next.clone(),
                };
                outcome = self.append(writer, change, label, (edit.timestamp)());
            }
            self.burst = if writer.owner.is_some() {
                None
            } else {
                edit.burst
            };
        }
        self.project = edit.next;
        Ok(outcome)
    }

    fn append(
        &mut self,
        writer: &mut Writer<P, L>,
        change: Change<P>,
        label: L,
        at: f64,
    ) -> Commit {
        let first = writer.active() && writer.latest.is_none();
        if first {
            writer.detached = self.steps.split_off(self.cursor);
        } else {
            self.steps.truncate(self.cursor);
        }
        let outcome = if self.cursor == CAPACITY {
            let oldest = self.steps.pop_front();
            if first {
                writer.displaced = oldest;
            }
            Commit::RolledOver
        } else {
            Commit::Saved
        };
        let step = Rc::new(RefCell::new(Step {
            change,
            label,
            at,
            actor: writer.actor,
            replaced: false,
            owner: if writer.active() {
                writer.owner.clone()
            } else {
                None
            },
        }));
        if writer.active() {
            writer.latest = Some(step.clone());
        }
        self.steps.push_back(step);
        self.cursor = self.steps.len();
        outcome
    }

    pub fn mark_replacement(&self) {
        if self.cursor > 0 {
            self.steps[self.cursor - 1].borrow_mut().replaced = true;
        }
    }

    pub fn crossed_replacement(&self) -> bool {
        self.crossed_replacement
    }

    /// Validate the net change before moving. Intermediate revisions never
    /// reach the scheduler or affect agent permissions.
    pub fn navigate<E>(
        &mut self,
        writer: &mut Writer<P, L>,
        target: f64,
        authorize: impl FnOnce(&P, &P) -> Result<(), E>,
    ) -> Result<bool, E> {
        // Preserve the host's NaN cursor semantics. Neither stack moves, but
        // the current stored revision is reapplied over any temporary edits.
        let refresh = target.is_nan() && !self.steps.is_empty();
        let to = if refresh {
            self.cursor
        } else {
            (target.round() as usize).min(self.steps.len())
        };
        if !refresh && to == self.cursor {
            return Ok(false);
        }
        let project = if to > 0 {
            self.steps[to - 1].borrow().change.after.clone()
        } else {
            self.steps[0].borrow().change.before.clone()
        };
        if writer.actor == Actor::Agent {
            authorize(&self.project, &project)?;
        }
        if writer.owner.is_some() {
            writer.navigation = Some(Change {
                before: self.project.clone(),
                after: project.clone(),
            });
        }
        let end = if refresh {
            self.steps.len()
        } else {
            self.cursor.max(to)
        };
        self.crossed_replacement = self
            .steps
            .range(self.cursor.min(to)..end)
            .any(|step| step.borrow().replaced);
        self.cursor = to;
        self.project = project;
        self.moved();
        Ok(true)
    }

    fn moved(&mut self) {
        self.burst = None;
        self.position += 1;
    }

    pub fn clear(&mut self) {
        self.steps.clear();
        self.cursor = 0;
        self.moved();
    }
}
