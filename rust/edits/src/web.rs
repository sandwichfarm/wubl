//! Bind immutable snapshots and labels by JS identity. The host supplies the
//! display vocabulary, field access for guards, and field-level conflict merge.
use crate::{Actor, Burst, Change, Commit, Edit, History, Writer};
use js_sys::{Array, Date, Function, JsString};
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct EditWriter(Writer<JsValue, JsValue>);

#[wasm_bindgen]
impl EditWriter {
    #[wasm_bindgen(js_name = musician)]
    pub fn musician() -> Self {
        Self(Writer::musician())
    }

    pub fn close(&mut self) {
        self.0.close();
    }

    #[wasm_bindgen(getter)]
    pub fn closed(&self) -> bool {
        !self.0.active()
    }

    #[wasm_bindgen(getter, unchecked_return_type = "string | undefined")]
    pub fn label(&self) -> JsValue {
        self.0.latest_label().unwrap_or(JsValue::UNDEFINED)
    }
}

fn guard(f: &Function, undo: bool) -> impl FnOnce(&JsValue, &JsValue) -> Result<(), JsValue> + '_ {
    move |before, after| {
        f.call3(&JsValue::UNDEFINED, before, after, &undo.into())
            .map(|_| ())
    }
}

fn subtract(
    f: &Function,
) -> impl FnMut(&JsValue, &Change<JsValue>, bool) -> Result<JsValue, JsValue> + '_ {
    move |current, change, report| {
        f.call4(
            &JsValue::UNDEFINED,
            current,
            &change.before,
            &change.after,
            &report.into(),
        )
    }
}

#[wasm_bindgen]
pub struct EditHistory {
    history: History<JsValue, JsValue>,
    // Lazily keep the unchanged prefix of chronological display metadata.
    // This cache never retains a project, step or callback.
    display: Option<Array>,
}

#[wasm_bindgen]
impl EditHistory {
    #[wasm_bindgen(constructor)]
    pub fn new(project: JsValue) -> Self {
        Self {
            history: History::new(project),
            display: None,
        }
    }

    pub fn begin(&self, agent: bool) -> EditWriter {
        let actor = if agent { Actor::Agent } else { Actor::Musician };
        EditWriter(self.history.begin(actor))
    }

    #[wasm_bindgen(js_name = canWrite)]
    pub fn can_write(&self, writer: &EditWriter) -> bool {
        self.history.can_write(&writer.0)
    }

    /// Missing labels denote transient edits (A/B, render caches and drafts).
    pub fn commit(
        &mut self,
        writer: &mut EditWriter,
        next: JsValue,
        key: JsValue,
        time: f64,
        authorize: &Function,
        label: JsValue,
    ) -> Result<Commit, JsValue> {
        let burst = key.is_string().then(|| Burst {
            gesture: key.unchecked_ref::<JsString>().starts_with("gesture:", 0),
            key,
            time,
        });
        let remember = !label.is_undefined();
        let edit = Edit {
            next,
            remember,
            burst,
            timestamp: Date::now,
        };
        let describe = |before: &JsValue, after: &JsValue| {
            if let Some(f) = label.dyn_ref::<Function>() {
                f.call2(&JsValue::UNDEFINED, before, after)
            } else {
                Ok(label)
            }
        };
        let outcome =
            self.history
                .commit(&mut writer.0, edit, guard(authorize, false), describe)?;
        if remember
            && matches!(outcome, Commit::Saved | Commit::RolledOver)
            && let Some(display) = &self.display
        {
            if outcome == Commit::RolledOver {
                display.shift();
            }
            let unchanged = (self.history.past() - 1) as u32;
            if display.length() > unchanged {
                display.set_length(unchanged);
            }
        }
        Ok(outcome)
    }

    pub fn navigate(
        &mut self,
        writer: &mut EditWriter,
        target: f64,
        authorize: &Function,
    ) -> Result<JsValue, JsValue> {
        if self
            .history
            .navigate(&mut writer.0, target, guard(authorize, true))?
        {
            Ok(self.history.project().clone())
        } else {
            Ok(JsValue::UNDEFINED)
        }
    }

    #[wasm_bindgen(js_name = markReplacement)]
    pub fn mark_replacement(&self) {
        self.history.mark_replacement();
    }

    #[wasm_bindgen(getter, js_name = crossedReplacement)]
    pub fn crossed_replacement(&self) -> bool {
        self.history.crossed_replacement()
    }

    pub fn clear(&mut self) {
        self.history.clear();
        self.display = None;
    }

    pub fn relabel(&mut self, writer: &EditWriter, label: JsValue) -> bool {
        let changed = writer.0.relabel(label);
        if changed
            && let Some(display) = &self.display
            && let Some(index) = self
                .history
                .steps
                .iter()
                .position(|entry| writer.0.continues(entry))
        {
            display.set_length(display.length().min(index as u32));
        }
        changed
    }

    pub fn summaries(&mut self, row: &Function) -> Result<Array, JsValue> {
        let display = self.display.get_or_insert_with(Array::new);
        for entry in self.history.steps.iter().skip(display.length() as usize) {
            let step = entry.borrow();
            let item = row.call3(
                &JsValue::UNDEFINED,
                &step.label,
                &(step.actor == Actor::Agent).into(),
                &step.at.into(),
            )?;
            display.push(&item);
        }
        Ok(display.clone())
    }

    pub fn before(&self, writer: &EditWriter, remove: &Function) -> Result<JsValue, JsValue> {
        self.history.before(&writer.0, subtract(remove))
    }

    pub fn rollback(
        &mut self,
        writer: &mut EditWriter,
        remove: &Function,
    ) -> Result<JsValue, JsValue> {
        self.history.rollback(&mut writer.0, subtract(remove))?;
        self.display = None;
        Ok(self.history.project().clone())
    }

    #[wasm_bindgen(getter)]
    pub fn past(&self) -> usize {
        self.history.past()
    }

    #[wasm_bindgen(getter)]
    pub fn future(&self) -> usize {
        self.history.future()
    }

    pub fn projects(&self) -> Array {
        let out = Array::new();
        self.history.visit(|step| {
            out.push(&step.change.before);
            out.push(&step.change.after);
        });
        out
    }
}

#[wasm_bindgen(js_name = authorizeEdit)]
pub fn authorize_edit(
    mode: &str,
    changed: bool,
    #[wasm_bindgen(unchecked_param_type = "readonly string[]")] locks: Vec<JsValue>,
    scoped: bool,
    inspect: &Function,
) -> Result<crate::EditDecision, JsValue> {
    let names = locks
        .iter()
        .map(|value| value.as_string().unwrap_or_default())
        .collect::<Vec<_>>();
    crate::authorize(mode, changed, &names, scoped, |field, index| {
        let changed = inspect.call2(&JsValue::UNDEFINED, &(field as u32).into(), &index.into())?;
        Ok(changed.is_truthy())
    })
}
