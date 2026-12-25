//! Bound the opening wave of work without waiting for an instrument reply.
//! The host cancels superseded microtasks and supplies current in-flight counts.
#[cfg(all(feature = "bindings", target_arch = "wasm32"))]
use wasm_bindgen::prelude::*;

#[cfg_attr(all(feature = "bindings", target_arch = "wasm32"), wasm_bindgen)]
pub struct StartupWindow {
    block: f64,
    first: f64,
    serial_until: f64,
    expires: f64,
}

#[cfg_attr(all(feature = "bindings", target_arch = "wasm32"), wasm_bindgen)]
impl StartupWindow {
    #[cfg_attr(
        all(feature = "bindings", target_arch = "wasm32"),
        wasm_bindgen(constructor)
    )]
    pub fn new(block: f64) -> Self {
        Self {
            block,
            first: 0.,
            serial_until: 0.,
            expires: 0.,
        }
    }

    pub fn start(&mut self, first: f64, return_through_master: bool, now: f64) {
        self.first = first;
        // Returns feeding the master add two serial stages. Keep the second
        // wave behind the first one if deadlines permit.
        self.serial_until = first
            + if return_through_master {
                2. * self.block
            } else {
                0.
            };
        self.expires = now + 250.;
    }

    pub fn reset(&mut self) {
        self.expires = 0.;
    }

    pub fn active(&self) -> bool {
        self.expires != 0.
    }

    pub fn expired(&self, now: f64) -> bool {
        now >= self.expires
    }

    fn capacity(&self, frontier: f64) -> f64 {
        if frontier < self.serial_until { 1. } else { 2. }
    }

    pub fn has_room(&self, frontier: f64, in_flight: f64) -> bool {
        in_flight < self.capacity(frontier)
    }

    pub fn limit(
        &mut self,
        frontier: f64,
        frame: f64,
        target: f64,
        now: f64,
        in_flight: f64,
    ) -> f64 {
        if frontier < frame
            || frontier < self.first
            || frontier >= self.first + 12. * self.block
            || self.expired(now)
        {
            self.reset();
            return target;
        }
        // Never defer more than three blocks or hold back the next two.
        let available = (self.capacity(frontier) - in_flight).max(0.);
        let floor = (frame + 2. * self.block).max(target - 3. * self.block);
        target.min(floor.max(frontier + available * self.block))
    }
}
