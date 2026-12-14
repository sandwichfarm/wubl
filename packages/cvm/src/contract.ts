import { PROTOCOL_VERSION } from '@wubl/protocol';
import { LINKS } from '@wubl/sdk/brand';

/** napplet-cvm bounds `start_session.idea` to 4000 characters. */
export const IDEA_LIMIT = 4000;

/**
 * The wubl device contract, written for napplet-cvm's generator. The CVM's
 * template, skills and verification are fixed server-side and only
 * `src/main.ts`, `src/styles.css` and `src/capabilities.json` can change, so
 * the contract travels in the idea and the module speaks the protocol by hand
 * over the runtime-injected NAP-INC binding (the scaffold's SDK may predate
 * INC channels). wubl conformance then checks the result over the wire.
 */
export function contract(role: 'instrument' | 'effect'): string {
  const inst = role === 'instrument';
  return `WUBL MODULE CONTRACT (wubl ${PROTOCOL_VERSION}; follow exactly)
This is a wubl ${role}: a headless audio DSP module for the wubl music workstation. No AudioContext, no network, no timers for audio, no Math.random (use a seeded PRNG). src/capabilities.json: {"required":["inc"],"optional":[]}.
Transport: the runtime injects window.napplet.inc (NAP-INC). Read it through a typed local interface (not the SDK): window.napplet.inc.channel.onOpened(h => ...). Accept the first channel only. h.emit(msg) sends; h.on(e => e.payload) receives. If no channel opens within 4 s, show a centred note "This is a wubl module. Open it in wubl: ${LINKS.home}" on #0A0A0C with #FF6B1A accent; remove it when a channel opens.
On open, emit {type:"hello",protocol:"${PROTOCOL_VERSION}",name,role:"${role}",params:[{id,name,min,max,default,unit?,curve?:"exp",options?}],pages:[{name,params:[up to 4 ids]}],encodings:["f32"]}. name <= 40 chars; param name <= 8 chars, uppercase; every page id must exist.
Payloads from the shell:
- {type:"configure",sampleRate,blockFrames}: init, reply {type:"ready"}.
- {type:"render",t0,frames,events,playing,bpm${inst ? '' : ',input'}}: reply synchronously with exactly one {type:"block",t0,frames,pcm} where pcm is a Float32Array of frames*2, interleaved stereo L,R.${inst ? '' : ' input is a Float32Array in the same layout (may be absent: treat as silence).'} events are sorted, each has absolute sample time t in [t0,t0+frames): apply each at offset t-t0 by splitting the block. kinds: {kind:"on",note,vel 0..1} {kind:"off",note} {kind:"param",id,value} {kind:"panic"} (silence at once); ignore unknown kinds and message types.
- {type:"state.set"} / {type:"state.get",id}: ignore / reply {type:"state",id,state:null}.
Rules: apply every param once with its default after configure. Output finite, |x| <= 1.${inst ? ' Exactly 0 output before any note-on; the first non-zero sample must be exactly at the note-on sample (start oscillators at phase 0.25).' : ' Pass audio through when idle; an impulse in must produce output.'} Same input must give the same bytes (deterministic). Budget: under 1 ms per 512-frame block with 8 voices. The UI is optional: a small param readout using the theme is fine.
THE ${inst ? 'INSTRUMENT' : 'EFFECT'} TO BUILD:
`;
}

/** The full `idea` for start_session: the contract, then the author's idea, within the CVM's limit. */
export function frameIdea(idea: string, role: 'instrument' | 'effect'): string {
  const head = contract(role);
  const room = IDEA_LIMIT - head.length;
  const body = idea.trim();
  if (!body) throw new Error('describe the module you want');
  if (body.length > room) throw new Error(`the idea is ${body.length} characters; with the wubl contract there is room for ${room}`);
  return head + body;
}
