// REPORTER: a test fixture for protocol 0.5 (LI-001 §13), not a real instrument. A plain runtime module written
// against the `wubl` global (as the studio's agent writes one), so it runs in the unit tests (through the device
// core) and in the e2e (loaded into the studio). It declares `performance` and `reports`, and every written note
// can make it report one of the four kinds:
//   inferred    a note with no ART value: it picks legato (overlapping the note before), gentle (soft) or normal
//   infeasible  a note outside the player's range, played as written in FREE and ASSIST; HUMAN plays it an octave in
//   adjusted    a harmonic below the comfortable range: ASSIST and HUMAN play it as a normal note (minor problem)
//   limited     more notes at once than the player's physical polyphony: the oldest is released
// The sound is a plain decaying sine: exact zero when idle, sound on the note-on's sample.
const { runDevice, PlayerModel, PERFORMER_MODES, PERFORMER_PARAM, IDENTITY_PARAM, midiToHz } = wubl;
const ART = ['normal', 'legato', 'staccato', 'harmonic'];
const RANGE = { Small: { lowest: 48, highest: 84, comfortable: [52, 79] }, Large: { lowest: 36, highest: 72, comfortable: [40, 67] } };
const POLY = { Small: 3, Large: 4 };
const MODELS = ['Small', 'Large'];

runDevice({
  name: 'REPORTER', role: 'instrument', color: '#3D7BFF',
  params: [
    PERFORMER_PARAM,
    { id: 'model', name: 'MODEL', min: 0, max: 1, default: 0, options: MODELS },
    IDENTITY_PARAM,
    { id: 'level', name: 'LEVEL', min: 0, max: 1, default: 0.5 },
  ],
  pages: [{ name: 'PLAYER', params: ['performer', 'model', 'identity', 'level'] }],
  noteFx: [{ id: 'art', name: 'ART', min: 0, max: 3, default: 0, options: ART }],
  performance: {
    range: RANGE.Small, articulations: ART, articulationFx: 'art', expression: ['level'],
    performer: { modes: ['FREE', 'ASSIST', 'HUMAN'], param: 'performer', constraints: ['reach'] },
    polyphony: { physical: POLY.Small }, model: 'model', identity: 'identity',
    models: { Large: { range: RANGE.Large, polyphony: { physical: POLY.Large } } },
  },
  reports: true,
  surface: { w: 320, h: 64 },
  create({ sampleRate }) {
    const player = new PlayerModel('REPORTER', 'FREE');
    let model = 'Small';
    let level = 0.5;
    const pending = new Map();
    const voices = [];
    let last = null;
    const name = (n) => ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][n % 12] + (Math.floor(n / 12) - 1);
    return {
      reports: player.report,
      param(id, v) {
        if (id === 'performer') player.mode = PERFORMER_MODES[Math.round(v)] ?? 'FREE';
        else if (id === 'model') model = MODELS[Math.round(v)] ?? 'Small';
        else if (id === 'level') level = v;
      },
      noteFx(note, id, v) { if (id === 'art') pending.set(note, Math.round(v)); },
      noteOn(note, vel) {
        const at = { note };
        let art = pending.get(note);
        pending.delete(note);
        if (art === undefined) {
          art = last !== null && voices.some((x) => x.note === last && x.held) ? 1 : 0;
          player.infer(art === 1 ? 'legato: it overlaps the note before' : vel < 0.3 ? 'played close and gentle (soft, short)' : 'a normal stroke', at);
        }
        const r = RANGE[model];
        let pitch = note;
        if (note > r.highest || note < r.lowest) {
          const up = note < r.lowest;
          if (player.resolve({ ...at, detail: `${name(note)} is outside the ${model.toLowerCase()} player's range (${name(r.lowest)}–${name(r.highest)})`, adjustment: `played an octave ${up ? 'higher' : 'lower'}`, severity: 'major', suggestion: `write it an octave ${up ? 'higher' : 'lower'}` })) pitch += up ? 12 : -12;
        }
        if (art === 3 && note < r.comfortable[0]) {
          if (player.resolve({ ...at, detail: `a harmonic on ${name(note)}, below the comfortable range`, adjustment: 'played as a normal note', severity: 'minor', suggestion: `harmonics from ${name(r.comfortable[0])} up` })) art = 0;
        }
        const sounding = voices.filter((x) => x.held);
        if (sounding.length >= POLY[model]) {
          const old = sounding[0];
          old.held = false;
          old.decay = Math.min(old.decay, Math.exp(-1 / (0.05 * sampleRate)));
          player.limited(`polyphony ${POLY[model]}: ${name(old.note)} was released to play ${name(note)}`, at);
        }
        const hz = midiToHz(pitch) * (art === 3 ? 2 : 1);
        voices.push({ note, held: true, phase: 0, inc: (2 * Math.PI * hz) / sampleRate, amp: 0.25 * vel * (0.5 + level), decay: Math.exp(-1 / ((art === 2 ? 0.08 : 0.6) * sampleRate)) });
        last = note;
        if (voices.length > 16) voices.shift();
      },
      noteOff(note) { for (const v of voices) if (v.note === note && v.held) { v.held = false; v.decay = Math.min(v.decay, Math.exp(-1 / (0.05 * sampleRate))); } },
      panic() { voices.length = 0; pending.clear(); last = null; },
      render(out, offset, frames) {
        for (let i = voices.length - 1; i >= 0; i--) {
          const v = voices[i];
          for (let k = 0; k < frames; k++) {
            const s = v.amp * Math.cos(v.phase);
            v.phase += v.inc; v.amp *= v.held ? 1 - (1 - v.decay) * 0.2 : v.decay;
            out[(offset + k) * 2] += s; out[(offset + k) * 2 + 1] += s;
          }
          if (v.amp < 1e-6) voices.splice(i, 1);
        }
      },
    };
  },
}, {
  surface(root, api) {
    root.style.cssText += ';background:#0A0A0C;color:#EDEDF0;font:11px ui-monospace,monospace;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:0 12px;box-sizing:border-box;white-space:nowrap';
    const label = document.createElement('div');
    label.innerHTML = '<b style="color:#3D7BFF">REPORTER</b><br><span style="color:#9A9AA6">test fixture · protocol 0.5</span>';
    const vals = document.createElement('div');
    vals.style.color = '#B4B4BE';
    root.append(label, vals);
    const draw = () => {
      const p = api.view().params;
      vals.innerHTML = `${["FREE", "ASSIST", "HUMAN"][Math.round(p.performer ?? 0)]} · ${MODELS[Math.round(p.model ?? 0)]}<br>ID ${Math.round(p.identity ?? 42)}`;
      requestAnimationFrame(draw);
    };
    draw();
  },
});
