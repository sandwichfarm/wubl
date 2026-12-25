use crate::math;
use wubl_mixer::{MASTER_RING, RING_RETURNS, RING_TRACKS, RINGS, Stereo};

const OFF: f64 = -70.;
const PAIRS: usize = RING_TRACKS * RING_RETURNS;
const FADERS: usize = MASTER_RING + PAIRS;
const SEND_FIELDS: usize = 1 + RING_RETURNS;

#[cfg_attr(
    all(target_arch = "wasm32", feature = "bindings"),
    wasm_bindgen::prelude::wasm_bindgen
)]
pub fn db_to_gain(db: f64) -> f64 {
    if db <= OFF {
        0.
    } else {
        math::pow(10., db / 20.)
    }
}

#[cfg_attr(
    all(target_arch = "wasm32", feature = "bindings"),
    wasm_bindgen::prelude::wasm_bindgen
)]
pub fn gain_to_db(gain: f64) -> f64 {
    if gain <= 1e-6 {
        -120.
    } else {
        20. * math::log10(gain)
    }
}

fn balance(gain: f64, pan: f64) -> Stereo {
    if pan.is_nan() {
        return [f32::NAN; 2];
    }
    let p = pan.clamp(-1., 1.);
    [
        (gain * (1. - p).min(1.)) as f32,
        (gain * (1. + p).min(1.)) as f32,
    ]
}

// Packed controls from mix.ts: volume, pan, mute, solo, parent ring (-1 = master).
type Strip = [f64; 5];

// Most controls do not move in a block. One entry per channel/send avoids
// repeating the exponentiation and the browser Math call on every automation
// tick. An exact f64 comparison also handles a reordered channel safely.
#[derive(Clone, Copy)]
struct Fader {
    db: f64,
    linear: f64,
    staged: usize,
}

impl Fader {
    const UNITY: Self = Self {
        db: 0.,
        linear: 1.,
        staged: 0,
    };

    fn gain(&mut self, db: f64, powers: &[f64]) -> f64 {
        if self.db != db {
            self.db = db;
            self.linear = if powers.is_empty() || db <= OFF {
                db_to_gain(db)
            } else {
                powers[self.staged]
            };
        }
        self.linear
    }
}

/// Keep changed, audible-range controls in one contiguous vector. Positions
/// refer to channel faders followed by send pairs in the same ring layout.
struct GainBatch {
    exponents: [f64; FADERS],
    len: usize,
}

impl GainBatch {
    fn stage(&mut self, level: &mut Fader, db: f64) {
        if db <= OFF || db == level.db {
            return;
        }
        level.staged = self.len;
        self.exponents[self.len] = db / 20.;
        self.len += 1;
    }

    fn apply(&mut self) {
        if self.len > 0 {
            math::powers(&mut self.exponents[..self.len]);
        }
    }
}

fn soloed(strips: &[Strip]) -> bool {
    strips.iter().any(|[_, _, _, solo, _]| *solo != 0.)
}

fn direct(strips: &[Strip], rings: &mut [Stereo], faders: &mut [Fader], powers: &[f64]) {
    let soloing = soloed(strips);
    for ((&[db, pan, mute, solo, _], out), fade) in strips.iter().zip(rings).zip(faders) {
        let audible = mute == 0. && (!soloing || solo != 0.);
        *out = balance(if audible { fade.gain(db, powers) } else { 0. }, pan);
    }
}

/// Unrouted strips can be longer than the fixed mixer layout.
#[derive(Default)]
pub struct StripGains {
    faders: Vec<Fader>,
    output: Vec<Stereo>,
}

impl StripGains {
    pub fn update(&mut self, controls: &[f64]) -> &[f32] {
        let strips = controls.as_chunks::<5>().0;
        self.faders.resize(strips.len(), Fader::UNITY);
        self.output.resize(strips.len(), [0.; 2]);
        direct(strips, &mut self.output, &mut self.faders, &[]);
        self.output.as_flattened()
    }
}

/// A solo opens its ancestors for summing and its descendants for input.
/// An open ancestor must never implicitly open a non-soloed sibling.
fn open_tracks(tracks: &[Strip]) -> [bool; RING_TRACKS] {
    if !soloed(tracks) {
        return [true; RING_TRACKS];
    }
    let n = tracks.len().min(RING_TRACKS);
    let mut open = [false; RING_TRACKS];
    for i in 0..n {
        let solo = tracks[i][3] != 0.;
        open[i] |= solo;
        let mut current = i;
        // A malformed project can contain a group cycle.
        for _ in 0..n {
            let parent = tracks[current][4];
            if !(0.0..n as f64).contains(&parent) || parent == current as f64 {
                break;
            }
            current = parent as usize;
            if solo {
                open[current] = true;
            } else if tracks[current][3] != 0. {
                open[i] = true;
                break;
            }
        }
    }
    open
}

/// Fixed ring layout. A caller copies the two independent outputs after each
/// update, so transferring a ring array cannot detach the corresponding sends.
pub struct RoutingGains {
    pub(crate) rings: [Stereo; RINGS],
    pub(crate) sends: [f32; RING_TRACKS * RING_RETURNS],
    faders: [Fader; FADERS],
    batch: GainBatch,
}

impl Default for RoutingGains {
    fn default() -> Self {
        let mut rings = [[0.; 2]; RINGS];
        rings[MASTER_RING] = [1.; 2];
        Self {
            rings,
            sends: [0.; RING_TRACKS * RING_RETURNS],
            faders: [Fader::UNITY; FADERS],
            batch: GainBatch {
                exponents: [0.; FADERS],
                len: 0,
            },
        }
    }
}

impl RoutingGains {
    fn prepare_dense(&mut self, tracks: &[Strip], returns: &[Strip], sends: &[[f64; SEND_FIELDS]]) {
        for (fader, strip) in self.faders[..RING_TRACKS].iter_mut().zip(tracks) {
            self.batch.stage(fader, strip[0]);
        }
        for (fader, strip) in self.faders[RING_TRACKS..MASTER_RING]
            .iter_mut()
            .zip(returns)
        {
            self.batch.stage(fader, strip[0]);
        }
        let rows = self.faders[MASTER_RING..].as_chunks_mut::<RING_RETURNS>().0;
        for row in sends {
            let track = (row[0] as usize) >> RING_RETURNS;
            if let Some(levels) = rows.get_mut(track) {
                for (fader, &db) in levels.iter_mut().zip(&row[1..]) {
                    self.batch.stage(fader, db);
                }
            }
        }
        self.batch.apply();
    }

    /// The two strip lists are followed by rows of send dB values. Each row
    /// starts with its source track above a bit per pre-fader return.
    pub fn update(&mut self, controls: &[f64], track_count: usize, return_count: usize) {
        let (channels, sends) = controls.split_at((track_count + return_count) * 5);
        let (tracks, returns) = channels.as_chunks::<5>().0.split_at(track_count);
        let sends = sends.as_chunks::<SEND_FIELDS>().0;
        self.batch.len = 0;
        if (RING_RETURNS..=RING_TRACKS).contains(&sends.len()) {
            self.prepare_dense(tracks, returns, sends);
        }
        let powers = &self.batch.exponents[..self.batch.len];
        self.rings[..MASTER_RING].fill([0.; 2]);
        self.sends.fill(0.);
        let mut feeds = open_tracks(tracks);
        let solo_return = soloed(returns);
        for (i, &[volume, pan, mute, _, _]) in tracks.iter().take(RING_TRACKS).enumerate() {
            feeds[i] &= mute == 0.;
            let fader = if feeds[i] {
                self.faders[i].gain(volume, powers)
            } else {
                0.
            };
            let gain = if solo_return { 0. } else { fader };
            self.rings[i] = balance(gain, pan);
        }
        for row in sends {
            let flags = row[0] as usize;
            let track = flags >> RING_RETURNS;
            if track >= track_count.min(RING_TRACKS) || !feeds[track] {
                continue;
            }
            let first = track * RING_RETURNS;
            let post = self.faders[track].linear;
            for (r, &db) in row[1..].iter().enumerate() {
                if db <= OFF {
                    continue;
                }
                let fader = if flags & (1 << r) != 0 { 1. } else { post };
                let send = self.faders[MASTER_RING + first + r].gain(db, powers);
                self.sends[first + r] = (send * fader) as f32;
            }
        }
        direct(
            returns,
            &mut self.rings[RING_TRACKS..MASTER_RING],
            &mut self.faders[RING_TRACKS..MASTER_RING],
            powers,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const UNITY: Strip = [0., 0., 0., 0., -1.];

    #[test]
    fn scalar_and_stereo_gains_match_the_meter_floor_and_balance_law() {
        assert_eq!(db_to_gain(-70.), 0.);
        assert_eq!(gain_to_db(1e-6), -120.);
        assert_eq!(gain_to_db(0.1), -20.);
        assert!(balance(1., f64::NAN)[0].is_nan());
        let strips = [UNITY, [-20., 2., 0., 0., -1.], [0., -0.5, 0., 0., -1.]];
        assert_eq!(
            StripGains::default().update(strips.as_flattened()),
            [1., 1., 0., 0.1, 1., 0.5]
        );
    }

    #[test]
    fn handles_solo_through_ancestors_and_descendants_without_opening_siblings() {
        let mut tracks = [UNITY; 6];
        tracks[0][4] = 1.;
        tracks[1][4] = 2.;
        tracks[1][3] = 1.;
        tracks[3][4] = 2.;
        tracks[4][4] = 5.;
        tracks[5][4] = 4.;
        assert_eq!(
            &open_tracks(&tracks)[..6],
            [true, true, true, false, false, false]
        );
        tracks[5][3] = 1.;
        assert!(open_tracks(&tracks)[4]);
    }

    #[test]
    fn ignores_self_routes_and_sends_to_strips_past_the_project_end() {
        let tracks = [[0., 0., 1., 1., 0.], UNITY];
        assert_eq!(StripGains::default().update(tracks.as_flattened()), [0.; 4]);
        let mut controls = tracks.as_flattened().to_vec();
        controls.extend([512., 0., 0., 0., 0., 0., 0., 0., 0.]);
        let mut gains = RoutingGains::default();
        gains.update(&controls, 2, 0);
        assert_eq!(gains.sends[16], 0.);
        assert_eq!(gains.rings[1], [0., 0.]);
    }

    #[test]
    fn dense_automation_recomputes_only_changed_audible_levels() {
        let mut strips = [UNITY; MASTER_RING];
        strips[0][0] = -6.;
        strips[1][0] = -80.;
        strips[RING_TRACKS][0] = -3.;
        let mut controls = strips.as_flattened().to_vec();
        let start = controls.len();
        for track in 0..RING_TRACKS {
            controls.push(((track << RING_RETURNS) | 2) as f64);
            controls.extend([-3., -4., OFF, -5., -6., -7., -8., -9.]);
        }
        let mut gains = RoutingGains::default();
        gains.update(&controls, RING_TRACKS, RING_RETURNS);
        assert_eq!(gains.sends[0], (db_to_gain(-6.) * db_to_gain(-3.)) as f32);
        assert_eq!(gains.sends[1], db_to_gain(-4.) as f32);
        assert_eq!(gains.sends[2], 0.);
        assert_eq!(gains.rings[1], [0.; 2]);
        assert_eq!(gains.rings[RING_TRACKS], [db_to_gain(-3.) as f32; 2]);
        let previous = gains.sends;
        gains.update(&controls, RING_TRACKS, RING_RETURNS);
        assert_eq!(gains.batch.len, 0);
        assert_eq!(gains.sends, previous);
        controls[start + 1] = -13.;
        gains.update(&controls, RING_TRACKS, RING_RETURNS);
        assert_eq!(gains.batch.len, 1);
        assert_eq!(gains.sends[0], (db_to_gain(-6.) * db_to_gain(-13.)) as f32);
        controls[start] = (RING_TRACKS << RING_RETURNS) as f64;
        gains.update(&controls, RING_TRACKS, RING_RETURNS);
        assert_eq!(gains.sends[0], 0.);
    }

    #[test]
    fn separates_faders_from_sends_and_clears_unused_rings() {
        let mut gains = RoutingGains::default();
        let mut strips = [[-20., -1., 0., 0., -1.], UNITY, UNITY, UNITY];
        strips[1][2] = 1.;
        let mut controls = strips.as_flattened().to_vec();
        controls.extend([2., -20., -20., -70., -70., -70., -70., -70., -70.]);
        controls.extend([256., 0., 0., 0., 0., 0., 0., 0., 0.]);
        gains.update(&controls, 2, 2);
        assert_eq!(gains.rings[0], [0.1, 0.]);
        assert_eq!(gains.rings[1], [0., 0.]);
        assert_eq!(gains.rings[RING_TRACKS], [1., 1.]);
        assert_eq!(&gains.sends[..3], [0.01, 0.1, 0.]);
        assert_eq!(gains.sends[8], 0.);
        controls[13] = 1.;
        gains.update(&controls, 2, 2);
        assert_eq!(gains.rings[0], [0., 0.]);
        assert_eq!(gains.rings[RING_TRACKS + 1], [0., 0.]);
        assert_eq!(gains.sends[0], 0.01);
        gains.update(&[], 0, 0);
        assert_eq!(gains.sends[0], 0.);
        assert_eq!(gains.rings[RING_TRACKS], [0., 0.]);
        assert_eq!(gains.rings[MASTER_RING], [1., 1.]);
    }
}
