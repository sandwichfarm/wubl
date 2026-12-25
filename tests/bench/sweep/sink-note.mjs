// Playwright serializes this whole function. The tap starts at signal.frame,
// while each live event goes to the scheduler's frontier at that instant.
// Neither the wall-clock wait nor the horizon at the end identifies that block.
export function installNoteProbe(target=window) {
  const block=512;
  function peak(pcm,from,to) {
    let value=0;
    for (let i=from*2;i<to*2;i++) value=Math.max(value,Math.abs(pcm[i]));
    return value;
  }
  function level({pcm}) {
    const frames=pcm.length/2;
    return {frames,peak:peak(pcm,0,frames),tailPeak:peak(pcm,frames-block,frames)};
  }
  function issue(note) {
    if (!Number.isFinite(note.peak)) return 'nonfinite-pcm';
    if (note.prePeak>=.001 || note.leadPeak>.0001) return 'overlapping-note';
    if (note.onset===null || note.onset>=note.pressFrame+block) return 'missing-attack';
    if (note.heldPeak<=.01 || note.heldEndPeak<=.01) return 'missing-held-note';
    if (note.tailPeak>=.001) return 'audible-tail';
    return null;
  }
  function measure(signal,pressFrame,releaseFrame,expectedFrames) {
    const {pcm,frame:startFrame}=signal;
    const frames=pcm.length/2, press=pressFrame-startFrame, release=releaseFrame-startFrame;
    const note={startFrame,frames,pressFrame,releaseFrame,valid:false,issue:'incomplete-capture',
      onset:null,prePeak:null,heldPeak:null,tailPeak:null,tailFrames:0};
    if (frames!==expectedFrames || signal.missingFrames!==0 ||
        ![startFrame,pressFrame,releaseFrame].every(n=>Number.isSafeInteger(n) && n>=0)) return note;
    // Require an observed pre-roll, a separate held block and time for Poly's
    // 10 ms release. Test just the final block to allow Saturate's filter tail.
    if (press<block || release-press<2*block || frames-release<2*block) return note;
    note.prePeak=peak(pcm,0,press);
    note.leadPeak=peak(pcm,press-block,press);
    note.heldPeak=peak(pcm,press,release);
    note.heldEndPeak=peak(pcm,release-block,release);
    note.tailFrames=block;
    note.tailPeak=peak(pcm,frames-block,frames);
    note.peak=Math.max(note.prePeak,note.heldPeak,peak(pcm,release,frames));
    for (let i=press*2;i<release*2;i++) {
      if (Math.abs(pcm[i])>.0001) { note.onset=startFrame+Math.floor(i/2); break; }
    }
    note.issue=issue(note);
    note.valid=note.issue===null;
    return note;
  }
  target.__sinkNote={measure,level};
}
