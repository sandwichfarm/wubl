use crate::Writer;
use crate::history::{CAPACITY, Change, History};

/// The adapter understands field-level conflicts (notes, lanes, members by id).
/// Only conflicts affecting the audible document are reported to the caller.
fn subtract<P: Clone, E>(
    snapshot: &P,
    changes: &[Change<P>],
    report: bool,
    remove: &mut impl FnMut(&P, &Change<P>, bool) -> Result<P, E>,
) -> Result<P, E> {
    changes
        .iter()
        .rev()
        .try_fold(snapshot.clone(), |project, change| {
            remove(&project, change, report)
        })
}

impl<P: Clone, L> History<P, L> {
    /// Reconstruct the document without this call. Undone edits are already absent.
    pub fn before<E>(
        &self,
        writer: &Writer<P, L>,
        mut remove: impl FnMut(&P, &Change<P>, bool) -> Result<P, E>,
    ) -> Result<P, E> {
        if let Some(change) = &writer.navigation {
            return remove(&self.project, change, true);
        }
        let mut project = self.project.clone();
        for entry in self.steps.iter().take(self.cursor).rev() {
            if writer.owns(entry) {
                project = remove(&project, &entry.borrow().change, true)?;
            }
        }
        Ok(project)
    }

    /// Rebase surviving past *and* future steps, or redo can resurrect a failed
    /// edit. Compute all replacements first while the original timeline is intact.
    pub fn rollback<E>(
        &mut self,
        writer: &mut Writer<P, L>,
        mut remove: impl FnMut(&P, &Change<P>, bool) -> Result<P, E>,
    ) -> Result<(), E> {
        let project = self.before(writer, &mut remove)?;
        let mut removed = Vec::new();
        let mut updates = Vec::new();
        let mut cursor = self.cursor;
        for (index, entry) in self.steps.iter().enumerate() {
            let change = &entry.borrow().change;
            if writer.owns(entry) {
                removed.push(change.clone());
                cursor -= usize::from(index < self.cursor);
            } else if !removed.is_empty() {
                let before = subtract(&change.before, &removed, false, &mut remove)?;
                let after = subtract(&change.after, &removed, false, &mut remove)?;
                updates.push((entry.clone(), Change { before, after }));
            }
        }
        let branched = !updates.is_empty();
        for (entry, updated) in updates {
            entry.borrow_mut().change = updated;
        }
        self.project = project;
        if !removed.is_empty() {
            self.steps.retain(|entry| !writer.owns(entry));
            self.cursor = cursor;
            if !branched {
                self.steps.append(&mut writer.detached);
            }
            if self.steps.len() < CAPACITY
                && let Some(step) = writer.displaced.take()
            {
                self.steps.push_front(step);
                self.cursor += 1;
            }
        }
        Ok(())
    }
}
