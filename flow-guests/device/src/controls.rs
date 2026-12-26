//! One declaration drives the editor, preset defaults and automation bounds.
use crate::Module;
use flow_guest::{Error, Result, Value, map};

pub(super) fn strings(items: &[&str]) -> Value {
    Value::Array(items.iter().copied().map(Value::from).collect())
}

pub struct Param {
    id: &'static str,
    name: &'static str,
    min: f64,
    max: f64,
    value: f64,
    extras: Vec<(String, Value)>,
}

impl Param {
    pub fn new(id: &'static str, name: &'static str, min: f64, max: f64, default: f64) -> Self {
        Self {
            id,
            name,
            min,
            max,
            value: default,
            extras: Vec::new(),
        }
    }

    pub fn value(&self) -> f64 {
        self.value
    }

    pub fn exponential(self) -> Self {
        self.with("curve", "exp")
    }

    pub fn unit(self, unit: &str) -> Self {
        self.with("unit", unit)
    }

    pub fn step(self, step: f64) -> Self {
        self.with("step", step)
    }

    pub fn options(self, options: &[&str]) -> Self {
        self.with("options", strings(options))
    }

    fn with(mut self, key: &str, value: impl Into<Value>) -> Self {
        self.extras.push((key.to_owned(), value.into()));
        self
    }

    /// The editor fields travel once, in Ready.description.
    pub(crate) fn take_description(&mut self) -> Value {
        let mut fields = vec![
            ("id".into(), self.id.into()),
            ("name".into(), self.name.into()),
            ("min".into(), self.min.into()),
            ("max".into(), self.max.into()),
            ("default".into(), self.value.into()),
        ];
        fields.append(&mut self.extras);
        Value::Map(fields)
    }

    fn set(&mut self, value: f64) -> f64 {
        self.value = value.clamp(self.min, self.max);
        self.value
    }
}

pub struct Patch<K>(pub(crate) Vec<(K, Param)>);

impl<K: Copy + PartialEq> Patch<K> {
    pub fn value(&self, key: K) -> f64 {
        let (_, param) = self
            .0
            .iter()
            .find(|(k, _)| *k == key)
            .expect("declared control");
        param.value()
    }

    pub(crate) fn apply(&self, dsp: &mut impl Module<Control = K>) {
        for (key, p) in &self.0 {
            dsp.param(*key, p.value());
        }
    }

    pub(crate) fn change(&mut self, dsp: &mut impl Module<Control = K>, id: &str, value: f64) {
        if let Some((key, p)) = self.0.iter_mut().find(|(_, p)| p.id == id) {
            dsp.param(*key, p.set(value));
        }
    }

    pub(crate) fn state(&self) -> Value {
        let params = self
            .0
            .iter()
            .map(|(_, p)| (p.id.into(), p.value.into()))
            .collect();
        map! { "params" => Value::Map(params), "device" => Value::Null }
    }

    pub(crate) fn restore<D: Module<Control = K>>(
        &mut self,
        state: &Value,
        mut dsp: Option<&mut D>,
    ) -> Result<()> {
        let Some(params) = state.get("params") else {
            // A patch with only opaque device state leaves the controls alone.
            return Ok(());
        };
        let fields = params.as_map().ok_or(Error::Invalid)?;
        // Validate the entire update before moving a live ramp or changing any value.
        let mut changes = Vec::new();
        for (id, value) in fields {
            if let Some(index) = self.0.iter().position(|(_, p)| p.id == id) {
                let v = value
                    .as_f64()
                    .filter(|v| v.is_finite())
                    .ok_or(Error::Invalid)?;
                changes.push((index, v));
            }
        }
        for (index, value) in changes {
            let (key, p) = &mut self.0[index];
            p.set(value);
            if let Some(dsp) = dsp.as_deref_mut() {
                dsp.param(*key, p.value());
            }
        }
        Ok(())
    }
}
