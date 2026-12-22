/// History and each live minute have independent budgets. A relay cannot
/// refresh a live budget by replaying the end-of-stored-events marker.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
pub struct RequestBudget {
    remaining: u32,
    live_since: Option<f64>,
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
impl RequestBudget {
    #[cfg_attr(
        target_arch = "wasm32",
        wasm_bindgen::prelude::wasm_bindgen(constructor)
    )]
    pub fn new(limit: u32) -> Self {
        Self {
            remaining: limit,
            live_since: None,
        }
    }

    /// Charge all events before parsing, including errors and duplicates.
    pub fn admit(&mut self, eose: bool, now_ms: f64, limit: u32) -> bool {
        let renew = match self.live_since {
            None => eose,
            Some(start) => !eose && now_ms - start >= 60_000.,
        };
        if renew {
            self.live_since = Some(now_ms);
            self.remaining = limit;
        }
        if eose {
            return true;
        }
        if self.remaining == 0 {
            return false;
        }
        self.remaining -= 1;
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn live_window_starts_at_first_eose_only() {
        let mut budget = RequestBudget::new(1);
        assert!(budget.admit(false, 0., 1));
        assert!(!budget.admit(false, 70_000., 1));
        assert!(budget.admit(true, 70_000., 1));
        assert!(budget.admit(false, 70_001., 1));
        assert!(budget.admit(true, 90_000., 1));
        assert!(!budget.admit(false, 129_999., 1));
        assert!(budget.admit(false, 130_000., 2));
        assert!(budget.admit(false, 130_001., 2));
        assert!(!budget.admit(false, 130_002., 2));
    }
}
