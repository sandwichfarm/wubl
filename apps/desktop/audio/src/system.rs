//! What the system does to a device's sound after the mixer: its volume and mute, and apps that capture other apps'
//! sound. Only macOS answers; elsewhere everything is unknown.

#[derive(Default, Debug)]
pub struct Level {
    pub volume: Option<f32>,
    pub muted: Option<bool>,
}

#[cfg(not(target_os = "macos"))]
pub fn level(_device: &str) -> Level {
    Level::default()
}
#[cfg(not(target_os = "macos"))]
pub fn unmute(_device: &str) {}
#[cfg(not(target_os = "macos"))]
pub fn capture() -> Option<String> {
    None
}

/// Whether this is a Bluetooth device, where the audio library does not say.
#[cfg(not(target_os = "macos"))]
pub fn bluetooth(_device: &str) -> bool {
    false
}

#[cfg(all(test, target_os = "macos"))]
pub(crate) use mac::virtual_hal::present;
#[cfg(target_os = "macos")]
pub use mac::{bluetooth, capture, level, poll_midi, unmute};

#[cfg(target_os = "macos")]
mod mac {
    use super::Level;
    use std::{
        ffi::{c_char, c_void, CStr},
        ptr::{null, null_mut},
    };

    #[repr(C)]
    struct Address {
        selector: u32,
        scope: u32,
        element: u32,
    }
    #[cfg(not(test))]
    #[link(name = "CoreAudio", kind = "framework")]
    extern "C" {
        fn AudioObjectGetPropertyDataSize(
            object: u32,
            address: *const Address,
            qualifier_size: u32,
            qualifier: *const c_void,
            size: *mut u32,
        ) -> i32;
        fn AudioObjectSetPropertyData(
            object: u32,
            address: *const Address,
            qualifier_size: u32,
            qualifier: *const c_void,
            size: u32,
            data: *const c_void,
        ) -> i32;
        fn AudioObjectGetPropertyData(
            object: u32,
            address: *const Address,
            qualifier_size: u32,
            qualifier: *const c_void,
            size: *mut u32,
            data: *mut c_void,
        ) -> i32;
    }
    #[cfg(not(test))]
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFStringGetCString(s: *const c_void, to: *mut c_char, size: isize, encoding: u32) -> u8;
        fn CFRelease(s: *const c_void);
        static kCFRunLoopDefaultMode: *const c_void;
        fn CFRunLoopRunInMode(mode: *const c_void, seconds: f64, return_after_source: u8) -> i32;
    }

    #[cfg(test)]
    use virtual_hal::{
        data as AudioObjectGetPropertyData, mode as CFRunLoopRunInMode, release as CFRelease,
        set as AudioObjectSetPropertyData, size as AudioObjectGetPropertyDataSize,
        string as CFStringGetCString, DEFAULT_MODE as kCFRunLoopDefaultMode,
    };

    // Core MIDI delivers topology changes to the thread that created its client. Our
    // MIDI monitor has no UI loop, so drain pending events there before listing ports.
    pub fn poll_midi() {
        // SAFETY: the default mode is a Core Foundation constant, valid for this call.
        unsafe { CFRunLoopRunInMode(kCFRunLoopDefaultMode, 0.0, 0) };
    }

    const SYSTEM: u32 = 1;
    const GLOBAL: u32 = code(b"glob");
    const OUTPUT: u32 = code(b"outp");
    const UTF8: u32 = 0x0800_0100;
    const fn code(s: &[u8; 4]) -> u32 {
        u32::from_be_bytes(*s)
    }

    /// One fixed-size property. T must be plain data of exactly the property's size (checked).
    fn get<T: Copy>(object: u32, selector: u32, scope: u32, element: u32, empty: T) -> Option<T> {
        let mut value = empty;
        let mut size = size_of::<T>() as u32;
        let address = Address {
            selector,
            scope,
            element,
        };
        // SAFETY: `value` holds `size` bytes, and the call writes at most that many.
        let status = unsafe {
            AudioObjectGetPropertyData(
                object,
                &address,
                0,
                null(),
                &mut size,
                (&raw mut value).cast(),
            )
        };
        (status == 0 && size as usize == size_of::<T>()).then_some(value)
    }
    fn list(selector: u32) -> Vec<u32> {
        let address = Address {
            selector,
            scope: GLOBAL,
            element: 0,
        };
        let mut size = 0;
        // SAFETY: the buffer is as large as the size passed with it; the second call says how much it filled.
        unsafe {
            if AudioObjectGetPropertyDataSize(SYSTEM, &address, 0, null(), &mut size) != 0
                || size < 4
            {
                return Vec::new();
            }
            let mut ids = vec![0u32; size as usize / 4];
            size = ids.len() as u32 * 4;
            if AudioObjectGetPropertyData(
                SYSTEM,
                &address,
                0,
                null(),
                &mut size,
                ids.as_mut_ptr().cast(),
            ) != 0
            {
                return Vec::new();
            }
            ids.truncate(size as usize / 4);
            ids
        }
    }
    fn text(object: u32, selector: u32) -> Option<String> {
        let s = get::<*const c_void>(object, selector, GLOBAL, 0, null_mut())?;
        if s.is_null() {
            return None;
        }
        let mut buf = [0 as c_char; 512];
        // SAFETY: the property hands over a retained CFString; it is read into `buf` and released once.
        unsafe {
            let ok = CFStringGetCString(s, buf.as_mut_ptr(), buf.len() as isize, UTF8) != 0;
            CFRelease(s);
            ok.then(|| CStr::from_ptr(buf.as_ptr()).to_string_lossy().into_owned())
        }
    }

    fn find(uid: &str) -> Option<u32> {
        list(code(b"dev#"))
            .into_iter()
            .find(|&d| text(d, code(b"uid ")).as_deref() == Some(uid))
    }

    pub fn bluetooth(uid: &str) -> bool {
        find(uid)
            .and_then(|d| get::<u32>(d, code(b"tran"), GLOBAL, 0, 0))
            .is_some_and(|t| t == code(b"blue") || t == code(b"blea"))
    }

    /// The volume and mute of the output device with this UID.
    pub fn level(uid: &str) -> Level {
        let Some(device) = find(uid) else {
            return Level::default();
        };
        let volume = |element| get::<f32>(device, code(b"volm"), OUTPUT, element, 0.);
        let mute = |element| get::<u32>(device, code(b"mute"), OUTPUT, element, 0);
        // Some devices have one control for the device, some one per side.
        let sides = [volume(1), volume(2)];
        Level {
            volume: volume(0)
                .or_else(|| sides.into_iter().flatten().reduce(f32::max))
                .map(|v| (v * 100.).round() / 100.),
            muted: mute(0)
                .map(|m| m != 0)
                .or_else(|| match (mute(1), mute(2)) {
                    (None, None) => None,
                    (a, b) => Some(a.unwrap_or(1) != 0 && b.unwrap_or(1) != 0),
                }),
        }
    }

    /// Lift this output's mute, and a volume of 0 to a quiet 25%. Only ever on the person's click.
    pub fn unmute(uid: &str) {
        let Some(device) = find(uid) else { return };
        let set = |selector: &[u8; 4], element, value: *const c_void| {
            let address = Address {
                selector: code(selector),
                scope: OUTPUT,
                element,
            };
            // SAFETY: both properties are 4 bytes, and `value` points to 4 readable bytes.
            unsafe { AudioObjectSetPropertyData(device, &address, 0, null(), 4, value) };
        };
        // A device without one of these controls refuses it, which changes nothing.
        let zero = level(uid).volume == Some(0.);
        for element in 0..3 {
            set(b"mute", element, (&raw const OFF).cast());
            if zero {
                set(b"volm", element, (&raw const QUIET).cast());
            }
        }
    }
    static OFF: u32 = 0;
    static QUIET: f32 = 0.25;

    /// An app known to take other apps' sound, while it is moving sound in and out. The system does not tell an app
    /// that it is captured, so this can only say that it may be. (macOS 14.2 and later list the processes.)
    pub fn capture() -> Option<String> {
        list(code(b"prs#")).into_iter().find_map(|process| {
            let running =
                |selector: &[u8; 4]| get::<u32>(process, code(selector), GLOBAL, 0, 0) == Some(1);
            (running(b"piri")
                && running(b"piro")
                && text(process, code(b"pbid"))?.starts_with("com.rogueamoeba."))
            .then(|| "Rogue Amoeba (Loopback, SoundSource or Audio Hijack)".to_string())
        })
    }

    /// Only tests provide this Core Audio implementation. The actual property
    /// readers, size checks and volume policy all run against it.
    #[cfg(test)]
    pub(crate) mod virtual_hal {
        use super::*;
        use std::{cell::RefCell, collections::HashMap, ptr::copy_nonoverlapping};

        #[derive(Default)]
        struct Properties {
            lists: HashMap<u32, Vec<u32>>,
            names: HashMap<(u32, u32), Option<&'static CStr>>,
            words: HashMap<(u32, u32, u32), u32>,
            writes: Vec<(u32, u32, u32, u32)>,
            releases: usize,
            polls: usize,
            read_error: bool,
        }

        thread_local! { static HAL: RefCell<Properties> = RefCell::default(); }

        pub(super) const DEFAULT_MODE: *const c_void = null();

        pub(super) unsafe fn mode(_: *const c_void, _: f64, _: u8) -> i32 {
            HAL.with_borrow_mut(|state| state.polls += 1);
            0
        }

        pub(super) unsafe fn release(_: *const c_void) {
            HAL.with_borrow_mut(|state| state.releases += 1);
        }

        pub(super) unsafe fn string(
            src: *const c_void,
            dst: *mut c_char,
            capacity: isize,
            encoding: u32,
        ) -> u8 {
            assert_eq!(encoding, UTF8);
            // SAFETY: data() returns only pointers to static, nul-terminated
            // strings. Respect the caller's destination size including the nul.
            let bytes = unsafe { CStr::from_ptr(src.cast()).to_bytes_with_nul() };
            if bytes.len() > capacity as usize {
                return 0;
            }
            unsafe { copy_nonoverlapping(bytes.as_ptr(), dst.cast(), bytes.len()) };
            1
        }

        pub(super) unsafe fn size(
            object: u32,
            address: *const Address,
            _: u32,
            _: *const c_void,
            bytes: *mut u32,
        ) -> i32 {
            assert_eq!(object, SYSTEM);
            // SAFETY: list() passes its live Address and size variable.
            let selector = unsafe { (*address).selector };
            HAL.with_borrow(|state| {
                let Some(ids) = state.lists.get(&selector) else {
                    return -1;
                };
                unsafe { bytes.write(ids.len() as u32 * 4) };
                0
            })
        }

        pub(super) unsafe fn data(
            object: u32,
            address: *const Address,
            _: u32,
            _: *const c_void,
            bytes: *mut u32,
            dst: *mut c_void,
        ) -> i32 {
            // SAFETY: get() and list() pass a live Address, a size in bytes
            // and storage for that many bytes. No reference survives the call.
            let a = unsafe { &*address };
            let capacity = unsafe { *bytes } as usize;
            HAL.with_borrow(|state| {
                if state.read_error {
                    return -1;
                }
                let key = (object, a.selector);
                if let Some(ids) = state.lists.get(&a.selector) {
                    assert_eq!((object, a.scope), (SYSTEM, GLOBAL));
                    assert!(ids.len() * 4 <= capacity);
                    unsafe {
                        copy_nonoverlapping(ids.as_ptr(), dst.cast(), ids.len());
                        bytes.write(ids.len() as u32 * 4);
                    }
                } else if let Some(name) = state.names.get(&key) {
                    assert_eq!(capacity, size_of::<*const c_void>());
                    let text = name.map_or(null(), |s| s.as_ptr().cast::<c_void>());
                    unsafe { dst.cast::<*const c_void>().write(text) };
                } else if let Some(&word) = state.words.get(&(object, a.selector, a.element)) {
                    assert!(capacity >= 4);
                    unsafe {
                        copy_nonoverlapping(word.to_ne_bytes().as_ptr(), dst.cast(), 4);
                        bytes.write(4);
                    }
                } else {
                    return -1;
                }
                0
            })
        }

        pub(super) unsafe fn set(
            object: u32,
            address: *const Address,
            _: u32,
            _: *const c_void,
            bytes: u32,
            src: *const c_void,
        ) -> i32 {
            assert_eq!(bytes, 4);
            // SAFETY: unmute() passes the address of a four-byte static.
            let a = unsafe { &*address };
            let word = unsafe { src.cast::<u32>().read_unaligned() };
            assert_eq!(a.scope, OUTPUT);
            HAL.with_borrow_mut(|s| s.writes.push((object, a.selector, a.element, word)));
            0
        }

        fn device(uid: &'static CStr) {
            HAL.with_borrow_mut(|s| {
                s.lists.insert(code(b"dev#"), vec![8]);
                s.names.insert((8, code(b"uid ")), Some(uid));
            });
        }

        pub(crate) fn present(uid: &'static CStr, volume: f32) {
            device(uid);
            HAL.with_borrow_mut(|s| {
                s.words.insert((8, code(b"tran"), 0), code(b"blue"));
                s.words.insert((8, code(b"volm"), 0), volume.to_bits());
            });
        }

        #[test]
        fn unknown_devices_and_failed_property_queries_cannot_change_volume() {
            assert!(list(code(b"dev#")).is_empty());
            HAL.with_borrow_mut(|s| {
                s.lists.insert(code(b"dev#"), vec![]);
            });
            assert!(find("missing").is_none());
            device(c"other");
            assert!(level("missing").volume.is_none());
            unmute("missing");
            HAL.with_borrow_mut(|s| {
                assert!(s.writes.is_empty());
                s.names.insert((8, code(b"uid ")), None);
            });
            assert!(text(8, code(b"uid ")).is_none());
            HAL.with_borrow_mut(|s| s.read_error = true);
            assert!(list(code(b"dev#")).is_empty());
            assert!(text(8, code(b"uid ")).is_none());
            poll_midi();
            HAL.with_borrow(|s| assert_eq!(s.polls, 1));
        }

        #[test]
        fn a_uid_without_room_for_its_terminator_is_released_and_never_truncated() {
            const UID: [u8; 513] = {
                let mut bytes = [b'x'; 513];
                bytes[512] = 0;
                bytes
            };
            device(CStr::from_bytes_with_nul(&UID).unwrap());
            assert_eq!(text(8, code(b"uid ")), None);
            HAL.with_borrow(|s| assert_eq!(s.releases, 1));
        }

        #[test]
        fn system_level_uses_master_first_then_per_channel_maximum_and_mute() {
            device(c"studio");
            assert_eq!(level("studio").muted, None);
            HAL.with_borrow_mut(|s| {
                for (i, volume) in [(1, 0.553_f32), (2, 0.678)] {
                    s.words.insert((8, code(b"volm"), i), volume.to_bits());
                }
                s.words.insert((8, code(b"mute"), 1), 1);
            });
            assert_eq!(level("studio").volume, Some(0.68));
            assert_eq!(level("studio").muted, Some(true));
            HAL.with_borrow_mut(|s| {
                s.words.insert((8, code(b"mute"), 2), 0);
            });
            assert_eq!(level("studio").muted, Some(false));
            HAL.with_borrow_mut(|s| {
                s.words.insert((8, code(b"mute"), 1), 0);
                s.words.insert((8, code(b"mute"), 2), 1);
            });
            assert_eq!(level("studio").muted, Some(false));
            HAL.with_borrow_mut(|s| {
                s.words.insert((8, code(b"mute"), 0), 1);
                s.words.insert((8, code(b"volm"), 0), 0);
            });
            assert_eq!(level("studio").muted, Some(true));
            assert_eq!(level("studio").volume, Some(0.));
            assert_eq!(get(8, code(b"volm"), OUTPUT, 0, 0_u64), None);
            unmute("studio");
            HAL.with_borrow_mut(|s| {
                for side in 0..3 {
                    assert!(s.writes.contains(&(8, code(b"mute"), side, 0)));
                    assert!(s
                        .writes
                        .contains(&(8, code(b"volm"), side, 0.25f32.to_bits())));
                }
                s.writes.clear();
                s.words.insert((8, code(b"volm"), 0), 0.6f32.to_bits());
            });
            unmute("studio");
            HAL.with_borrow(|s| {
                assert_eq!(s.writes.len(), 3);
                assert!(s.writes.iter().all(|w| w.1 == code(b"mute")));
            });
        }

        #[test]
        fn identifies_both_bluetooth_transports_and_only_running_capture_processes() {
            device(c"studio");
            for (transport, expected) in [(b"blue", true), (b"blea", true), (b"usb ", false)] {
                HAL.with_borrow_mut(|s| {
                    s.words.insert((8, code(b"tran"), 0), code(transport));
                });
                assert_eq!(bluetooth("studio"), expected);
            }
            HAL.with_borrow_mut(|s| {
                s.lists.insert(code(b"prs#"), vec![10, 11, 12, 13]);
                s.words.insert((11, code(b"piri"), 0), 1);
                for id in [12, 13] {
                    s.words.insert((id, code(b"piri"), 0), 1);
                    s.words.insert((id, code(b"piro"), 0), 1);
                }
                s.names
                    .insert((12, code(b"pbid")), Some(c"org.other.player"));
            });
            assert_eq!(capture(), None);
            HAL.with_borrow_mut(|s| {
                s.names
                    .insert((13, code(b"pbid")), Some(c"com.rogueamoeba.loopback"));
            });
            assert!(capture().unwrap().contains("Rogue Amoeba"));
            HAL.with_borrow(|s| assert_eq!(s.releases, 6));
        }
    }
}

#[cfg(all(test, not(target_os = "macos")))]
#[test]
fn unavailable_system_controls_remain_unknown() {
    assert_eq!(level("virtual").volume, None);
    assert_eq!(level("virtual").muted, None);
    assert_eq!(capture(), None);
    assert!(!bluetooth("virtual"));
    unmute("virtual");
}
