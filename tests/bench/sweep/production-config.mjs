// Historical records remain readable, but experimental prototype runs cannot be
// matched to production measurements. Missing and legacy default flags are safe.
export function legacyPrototype(flags={}) {
  flags ??= {};
  const mode=flags.WUBL_DSP;
  const buffer=flags.WUBL_DSP_BUFFER;
  const query=typeof flags.QUERY==='string' ? flags.QUERY : '';
  const params=new URLSearchParams(query.replace(/^\?/, ''));
  return (mode != null && mode !== '' && mode !== 'frame') ||
    (buffer != null && buffer !== '') || params.has('dsp') || params.has('dspBuffer');
}
