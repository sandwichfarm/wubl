use crate::MAX_SAFE_INTEGER;

const DELETION: u32 = 5;
const MAX_CANDIDATES: usize = 5_000;

/// NIP-01 sorts newest first and breaks ties with the lowest signed id.
/// The caller can compare the original ids without copying hashes across Wasm.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
pub fn event_order(a: f64, b: f64, id_order: i32) -> f64 {
    if b == a { f64::from(id_order) } else { b - a }
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
#[derive(Debug, PartialEq, Eq)]
pub enum DeletionScope {
    None,
    Id,
    IdOrAddress,
}

/// NIP-09. Never delete another signer's event or a deletion request. A
/// coordinate only covers replaceable revisions up through the request time.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
pub fn deletion_scope(
    request: u32,
    target: u32,
    same_author: bool,
    request_time: f64,
    target_time: f64,
) -> DeletionScope {
    if !same_author || request != DELETION || target == DELETION {
        DeletionScope::None
    } else if request_time >= target_time
        && matches!(target, 0 | 3 | 10_000..=19_999 | 30_000..=39_999)
    {
        DeletionScope::IdOrAddress
    } else {
        DeletionScope::Id
    }
}

/// Both endpoints are inclusive. Zero is a valid explicit upper bound.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
pub fn in_window(created: f64, since: Option<f64>, until: Option<f64>) -> bool {
    since.is_none_or(|start| created >= start) && until.is_none_or(|end| created <= end)
}

/// For a local search, fetch enough candidates to amortize negative matches.
/// Even a store full of corrupt rows must not force an unbounded rescan.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
pub fn first_page(limit: f64, search: bool) -> usize {
    if !(1.0..=MAX_SAFE_INTEGER as f64).contains(&limit) || limit.fract() != 0. {
        return 0;
    }
    let minimum = if search { 100 } else { 1 };
    (limit as usize).clamp(minimum, MAX_CANDIDATES)
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
pub fn next_page(page: usize, received: usize, satisfied: bool) -> usize {
    if satisfied || received < page || page >= MAX_CANDIDATES {
        0
    } else {
        (page * 2).min(MAX_CANDIDATES)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn descending_time_then_ascending_id() {
        assert_eq!(event_order(2., 4., -1), 2.);
        assert_eq!(event_order(4., 2., 1), -2.);
        for id_order in [-1, 0, 1] {
            assert_eq!(event_order(2., 2., id_order), f64::from(id_order));
        }
    }

    #[test]
    fn deletion_cannot_cross_authors_or_future_coordinates() {
        use DeletionScope::*;
        assert_eq!(deletion_scope(5, 0, false, 1., 1.), None);
        assert_eq!(deletion_scope(1, 0, true, 1., 1.), None);
        assert_eq!(deletion_scope(5, 5, true, 1., 1.), None);
        for kind in [0, 3, 10_000, 19_999, 30_000, 39_999] {
            assert_eq!(deletion_scope(5, kind, true, 7., 7.), IdOrAddress);
            assert_eq!(deletion_scope(5, kind, true, 6., 7.), Id);
        }
        for kind in [1, 7, 9_999, 20_000, 29_999, 40_000] {
            assert_eq!(deletion_scope(5, kind, true, 8., 7.), Id);
        }
    }

    #[test]
    fn windows_are_inclusive_and_explicit_zero_never_widens() {
        assert!(in_window(1., None, None));
        assert!(in_window(0., Some(0.), Some(0.)));
        assert!(!in_window(1., None, Some(0.)));
        assert!(!in_window(1., Some(2.), None));
    }

    #[test]
    fn overscan_is_bounded_even_when_no_rows_are_accepted() {
        for invalid in [0., -1., 1.5, f64::NAN, 9_007_199_254_740_992.] {
            assert_eq!(first_page(invalid, true), 0);
        }
        assert_eq!(first_page(1., true), 100);
        assert_eq!(first_page(1., false), 1);
        assert_eq!(first_page(9_000., false), 5_000);
        assert_eq!(next_page(100, 100, false), 200);
        assert_eq!(next_page(3_200, 3_200, false), 5_000);
        assert_eq!(next_page(5_000, 5_000, false), 0);
        assert_eq!(next_page(100, 99, false), 0);
        assert_eq!(next_page(100, 100, true), 0);
    }
}
