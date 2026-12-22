use crate::MAX_SAFE_INTEGER;

const AUTH: u32 = 22_242;
const UPLOAD: u32 = 24_242;
const ZAP_REQUEST: u32 = 9_734;
const EVENT_BYTES: usize = 65_536;
const CLOCK_SKEW: f64 = 600.;

#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
#[derive(Debug, PartialEq, Eq)]
pub enum Header {
    Valid,
    Malformed,
    TooManyTags,
}

/// Numbers cross as f64 so negative, fractional or wrapping kinds cannot be
/// truncated to valid u16s before validation. Lengths count JS UTF-16 units.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
pub fn check_header(kind: f64, created: f64, content: usize, tags: f64) -> Header {
    if !(0.0..=65_535.0).contains(&kind)
        || kind.fract() != 0.
        || !(0.0..=MAX_SAFE_INTEGER as f64).contains(&created)
        || created.fract() != 0.
        || content >= EVENT_BYTES
    {
        Header::Malformed
    } else if tags <= (EVENT_BYTES - content) as f64 / 4. {
        Header::Valid
    } else {
        Header::TooManyTags
    }
}

/// Count the complete compact JSON envelope, including its id and signature.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
pub fn fits_envelope(bytes: usize) -> bool {
    bytes < EVENT_BYTES
}

/// Avoid a second serialization of ordinary events. The longest empty signed
/// envelope (kind 65535, maximum timestamp) is 352 ASCII bytes. Each UTF-16
/// unit takes at most six JSON bytes. Each quoted part also pays for its comma.
/// A false result means measure the exact bytes, never reject on an estimate.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
pub fn fits_without_encoding(quoted_units: usize, tags: usize) -> bool {
    quoted_units < EVENT_BYTES
        && tags < EVENT_BYTES
        && fits_envelope(352 + 6 * quoted_units + 3 * tags)
}

/// NIP-42, upload authorization and zap requests each have a separate transport.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
pub fn allow_publish(kind: u32) -> bool {
    !matches!(kind, AUTH | UPLOAD | ZAP_REQUEST)
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
pub fn allow_cache(kind: u32) -> bool {
    !matches!(kind, ZAP_REQUEST | 20_000..=29_999)
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
#[derive(Debug, PartialEq, Eq)]
pub enum Clock {
    Valid,
    Future,
    StaleAuthentication,
    ExpectedOneExpiration,
    InvalidExpiration,
    Expired,
}

/// Check the clock before interpreting an optional NIP-40 value. An empty
/// value also represents ambiguous or missing values on an expiration tag.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
pub fn check_clock(kind: u32, created: f64, now: f64, expiration: Option<String>) -> Clock {
    if created > now + CLOCK_SKEW || now.is_nan() {
        return Clock::Future;
    }
    if kind == AUTH && created < now - CLOCK_SKEW {
        return Clock::StaleAuthentication;
    }
    let Some(value) = expiration else {
        return Clock::Valid;
    };
    if value.is_empty() {
        return Clock::ExpectedOneExpiration;
    }
    match value.parse::<u64>() {
        Ok(n) if n <= MAX_SAFE_INTEGER && !value.starts_with('+') => {
            if n as f64 > now {
                Clock::Valid
            } else {
                Clock::Expired
            }
        }
        _ => Clock::InvalidExpiration,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signed_size_is_strict_and_special_requests_stay_off_relays() {
        assert!(fits_envelope(65_535));
        assert!(!fits_envelope(65_536));
        assert!(!fits_envelope(usize::MAX));
        for kind in [9_734, 22_242, 24_242] {
            assert!(!allow_publish(kind));
        }
        assert!(allow_publish(9_735));
    }

    #[test]
    fn header_uses_safe_integers_and_reserves_four_units_per_tag() {
        for kind in [-1., 0.1, 65_536., 4_294_967_296., f64::NAN] {
            assert_eq!(check_header(kind, 1., 0, 0.), Header::Malformed);
        }
        for time in [-1., 0.1, 9_007_199_254_740_992., f64::INFINITY] {
            assert_eq!(check_header(0., time, 0, 0.), Header::Malformed);
        }
        assert_eq!(
            check_header(65_535., MAX_SAFE_INTEGER as f64, 0, 16_384.),
            Header::Valid
        );
        assert_eq!(check_header(0., 0., 1, 16_384.), Header::TooManyTags);
        assert_eq!(check_header(0., 0., 0, 4_294_967_296.), Header::TooManyTags);
        assert_eq!(check_header(0., 0., 65_536, 0.), Header::Malformed);
        assert!(fits_without_encoding(10_863, 1));
        assert!(!fits_without_encoding(10_863, 2));
        assert!(!fits_without_encoding(usize::MAX, 0));
        assert!(!fits_without_encoding(0, usize::MAX));
    }

    #[test]
    fn cache_drops_ephemeral_events_and_payments_only() {
        for kind in [9_734, 20_000, 22_242, 24_242, 29_999] {
            assert!(!allow_cache(kind));
        }
        for kind in [9_735, 19_999, 30_000] {
            assert!(allow_cache(kind));
        }
    }

    #[test]
    fn authentication_and_expiration_have_independent_clock_rules() {
        assert_eq!(check_clock(AUTH, 400., 1000., None), Clock::Valid);
        assert_eq!(
            check_clock(AUTH, 399., 1000., None),
            Clock::StaleAuthentication
        );
        assert_eq!(check_clock(1, 399., 1000., None), Clock::Valid);
        assert_eq!(check_clock(1, 1600., 1000., None), Clock::Valid);
        assert_eq!(
            check_clock(1, 1601., 1000., Some(String::new())),
            Clock::Future
        );
        assert_eq!(check_clock(1, 0., f64::NAN, None), Clock::Future);
        let expires = |s: &str| check_clock(1, 0., 1000., Some(s.to_owned()));
        assert_eq!(expires(""), Clock::ExpectedOneExpiration);
        assert_eq!(expires("1000"), Clock::Expired);
        assert_eq!(expires("00001001"), Clock::Valid);
        assert_eq!(expires("9007199254740991"), Clock::Valid);
        for value in [
            "-1",
            "+10",
            "9e3",
            "1000 ",
            "9007199254740992",
            "18446744073709551616",
        ] {
            assert_eq!(expires(value), Clock::InvalidExpiration);
        }
    }
}
