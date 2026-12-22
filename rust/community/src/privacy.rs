const DRAFT: u32 = 31_234;
const PREFERENCES: u32 = 30_078;

/// A deletion's k tag may carry an arbitrary number. Compare it before any
/// integer conversion so e.g. a fractional kind cannot name a private event.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
pub fn private_kind(kind: f64) -> bool {
    kind == f64::from(DRAFT) || kind == f64::from(PREFERENCES)
}

/// Check the exact coordinate prefix even if the remaining address is bad.
/// A malformed link to a draft is still private.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
pub fn private_coordinate(value: &str) -> bool {
    value.starts_with("31234:") || value.starts_with("30078:")
}

#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
#[derive(Debug, PartialEq, Eq)]
pub enum RelayAccess {
    Blocked,
    Allowed,
    PublicOnly,
}

/// An explicit block always takes precedence over user settings or hints.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
pub fn relay_access(blocked: bool, configured: bool, private_hints: bool) -> RelayAccess {
    if blocked {
        RelayAccess::Blocked
    } else if configured || private_hints {
        RelayAccess::Allowed
    } else {
        RelayAccess::PublicOnly
    }
}

/// The caller supplies the canonical, lower-case WHATWG hostname, including
/// IPv6 brackets. This classifies literals and local names before any DNS.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
pub fn private_host(hostname: &str) -> bool {
    let host = hostname.strip_suffix('.').unwrap_or(hostname);
    if host.starts_with('[') {
        // IPv6 global unicast only. Exclude 6to4 and Teredo hints.
        return !matches!(host.as_bytes(), [b'[', b'2' | b'3', _, _, _, b':', ..])
            || host.starts_with("[2002:")
            || host.starts_with("[2001:0:")
            || host.starts_with("[2001::");
    }
    if !host.contains('.') {
        return true;
    }
    if host.bytes().all(|b| b.is_ascii_digit() || b == b'.') {
        let mut octets = host
            .split('.')
            .map(|s| s.parse::<u32>().unwrap_or_default());
        return matches!(
            (octets.next(), octets.next()),
            (Some(0 | 10 | 127 | 224..), _)
                | (Some(169), Some(254))
                | (Some(172), Some(16..=31))
                | (Some(192), Some(168))
                | (Some(100), Some(64..=127))
                | (Some(198), Some(18 | 19))
        );
    }
    [
        "localhost",
        "local",
        "localdomain",
        "internal",
        "home",
        "lan",
        "home.arpa",
    ]
    .iter()
    .any(|suffix| {
        host.strip_suffix(suffix)
            .is_some_and(|p| p.is_empty() || p.ends_with('.'))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn coordinates_match_exactly_and_kinds_do_not_wrap() {
        for kind in [DRAFT, PREFERENCES] {
            assert!(private_kind(f64::from(kind)));
            assert!(private_coordinate(&format!("{kind}:")));
            assert!(private_coordinate(&format!("{kind}:author:id")));
            assert!(!private_coordinate(&format!("0{kind}:author:id")));
            assert!(!private_coordinate(&format!("{kind}0:author:id")));
            assert!(!private_kind(f64::from(kind) + 0.25));
            assert!(!private_kind(f64::from(kind) + 4_294_967_296.));
        }
        assert!(!private_kind(f64::NAN));
    }

    #[test]
    fn blocking_overrides_configuration_and_opt_in() {
        use RelayAccess::*;
        assert_eq!(relay_access(true, true, true), Blocked);
        assert_eq!(relay_access(false, true, false), Allowed);
        assert_eq!(relay_access(false, false, true), Allowed);
        assert_eq!(relay_access(false, false, false), PublicOnly);
    }

    #[test]
    fn private_suffixes_and_ip_ranges_have_boundaries() {
        for host in [
            "dev",
            "dev.local.",
            "x.localdomain",
            "internal",
            "studio.lan",
            "home.arpa",
            "host.home.arpa",
            "0.0.0.0",
            "127.0.0.1",
            "224.1.1.1",
            "10.1.1.1",
            "169.254.1.1",
            "172.16.0.1",
            "172.31.0.1",
            "192.168.1.1",
            "100.64.1.1",
            "100.127.1.1",
            "198.18.1.1",
            "198.19.1.1",
            "[::1]",
            "[2002:1234::]",
            "[2001:0:a::]",
            "[2001::]",
        ] {
            assert!(private_host(host), "{host}");
        }
        for host in [
            "relay.notlocal",
            "public.example.",
            "not-home.arpa",
            "172.15.0.1",
            "172.32.0.1",
            "100.63.1.1",
            "100.128.1.1",
            "198.17.1.1",
            "198.20.1.1",
            "223.1.1.1",
            "[2001:db8::1]",
            "[2606:4700:4700::1111]",
        ] {
            assert!(!private_host(host), "{host}");
        }
    }
}
