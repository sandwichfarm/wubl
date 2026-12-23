import { PROTOCOL_VERSION, WUBL_FLOW } from '@wubl/protocol';
import { LINKS } from '@wubl/sdk/brand';

/** napplet-cvm bounds `start_session.idea` to 4000 characters. */
export const IDEA_LIMIT = 4000;

/**
 * The wubl device contract, written for napplet-cvm's generator. The CVM's
 * template, skills and verification are fixed server-side and only
 * `src/main.ts`, `src/styles.css` and `src/capabilities.json` can change, so
 * we describe the injected FLOW API in the prompt. The generated module
 * can use it even if the CVM scaffold's installed SDK predates FLOW.
 */
export function contract(role: 'instrument' | 'effect'): string {
  const inst = role === 'instrument';
  return `WUBL MODULE CONTRACT (wubl ${PROTOCOL_VERSION})
Build a headless wubl ${role}. No AudioContext, network, Math.random or audio timers. Deterministic DSP, seeded PRNG only.
src/capabilities.json = {"required":["flow"],"optional":[]}
Use local TS types for injected NAP-FLOW. No SDK imports. Subscribe to window.napplet.flow.onOpened(h=>...) if present. Accept one handle (format "${WUBL_FLOW.format}", ticksPerSecond ${WUBL_FLOW.ticksPerSecond}, capacity ${WUBL_FLOW.capacity}). Close others with h.close(). Drop it via h.onClosed(()=>...). If absent at 4 s show "This is a wubl module. Open it in wubl: ${LINKS.home}" centred on #0A0A0C, accent #FF6B1A. Remove when opened.
Install h.onSignal and h.onPull before h.signal({type:"hello",transport:"flow",protocol:"${PROTOCOL_VERSION}",name,role:"${role}",params:[{id,name,min,max,default,unit?,curve?:"exp",options?}],pages:[{name,params:[up to 4 existing ids]}],encodings:["f32"]}). Name <=40 chars, param names uppercase <=8.
h.onSignal(m=>...) gets m directly. For {type:"configure",sampleRate,blockFrames} initialize DSP, apply all defaults and h.signal({type:"ready"}). For {type:"state.get",id} h.signal({type:"state",id,state:null}). Ignore other signals.
h.onPull(p=>...) gets {id:string,start:number,length:number,payload}. Require payload={type:"render",t0,frames,events,playing,bpm${inst ? '' : ',input?'}}, t0===p.start and frames===p.length or return h.fail(p.id,"invalid pull"). Reply synchronously once via h.reply(p.id,{type:"block",t0,frames,pcm,ms}) where ms is render time. Use stereo interleaved Float32Array(frames*2)${inst ? '' : ' for pcm and input (absent means silence)'}, finite |x|<=1. Only transfer exclusively owned pcm via third arg {transfer:[pcm.buffer]}. Otherwise omit for cloning. Never JSON-encode PCM or send blocks as signals.
Split at sorted events, offset=t-t0 (absolute sample t). Handle {kind:"on",note,vel 0..1}, {kind:"off",note}, {kind:"param",id,value}, {kind:"panic"} (silence at once). Ignore unknown kinds. ${inst ? 'Exact silence before note-on. First nonzero sample at note-on (start oscillators at phase 0.25).' : 'Pass input through when idle. An impulse in must produce output.'} Under 1 ms/512 frames with 8 voices.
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
