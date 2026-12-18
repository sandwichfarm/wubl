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
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFStringGetCString(s: *const c_void, to: *mut c_char, size: isize, encoding: u32) -> u8;
        fn CFRelease(s: *const c_void);
        static kCFRunLoopDefaultMode: *const c_void;
        fn CFRunLoopRunInMode(mode: *const c_void, seconds: f64, return_after_source: u8) -> i32;
    }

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
}
