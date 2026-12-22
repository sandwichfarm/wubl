use wubl_mixer::{MASTER_RING, RING_RETURNS, RING_TRACKS, RINGS};

/// Every ring fits in one mask. Taking the low bit first preserves f32
/// accumulation order even when device replies arrive in reverse order.
#[derive(Clone, Copy)]
pub(crate) struct Rings(pub u128);

impl Iterator for Rings {
    type Item = usize;

    fn next(&mut self) -> Option<usize> {
        if self.0 == 0 {
            return None;
        }
        let first = self.0.trailing_zeros() as usize;
        self.0 &= self.0 - 1;
        Some(first)
    }
}

pub(crate) fn bit(ring: usize) -> u128 {
    if ring < RINGS { 1u128 << ring } else { 0 }
}

pub(crate) fn mask(rings: &[u8]) -> u128 {
    rings.iter().fold(0, |m, &ring| m | bit(ring as usize))
}

pub(crate) fn send_index(source: usize, bus: usize) -> usize {
    source * RING_RETURNS + bus - RING_TRACKS
}

pub(crate) fn is_return(bus: usize) -> bool {
    (RING_TRACKS..MASTER_RING).contains(&bus)
}
