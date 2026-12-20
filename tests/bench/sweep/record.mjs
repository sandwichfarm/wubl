// Measure complete review draws on a stopped transport. Never open an input.
export async function measureRecord() {
  const s = window.__wubl, scheduler = s.studio.scheduler;
  if (scheduler.playing) throw Error('A stopped transport is required');
  s.armLive = async () => { throw Error('Unexpected input request'); };
  const id = 'sha256:' + 'a'.repeat(64), other = 'sha256:' + 'b'.repeat(64), frames = 8192;
  const pcm = new Float32Array(frames*2);
  for (let i=0;i<frames;i++) pcm[i*2] = pcm[i*2+1] = ((i*73%255)-127)/128;
  const samples = new Map([[id,{pcm,name:'first'}],[other,{pcm:pcm.map(value=>value*.25),name:'second'}]]);
  const kept = await s.keepSongParts(s.project,{samples});
  if (kept.refused.length) throw Error('Could not install synthetic input');
  s.createClip(0,1,1);
  const clip = s.project.tracks[0].slots[1], audio = {sample:id,start:512,frames:7168,gain:-3,bpm:120};
  const edit = changes => s.setClip(0,1,{...clip,audio:{...audio,...changes}});
  edit({});
  s.reviewTake = clip.id;
  const original = window.requestAnimationFrame, frame = () => new Promise(resolve=>original.call(window,resolve));
  const proto = CanvasRenderingContext2D.prototype, fill = proto.fillRect;
  let active, loop;
  try {
    window.requestAnimationFrame = cb => original.call(window,time=>{
      active = cb;
      try { cb(time); } finally { active = null; }
    });
    proto.fillRect = function(...args) {
      if (active && this.canvas.matches('.scope canvas')) loop = active;
      return fill.apply(this,args);
    };
    s.live = 'denied';
    s.setLayout(l=>({...l,centre:{view:'record'}}));
    for(let i=0;i<12;i++) await frame();
  } finally {
    proto.fillRect = fill;
    window.requestAnimationFrame = original;
  }
  const canvas = document.querySelector('.scope canvas');
  if (!loop || !canvas?.width) throw Error('Record draw loop did not mount');
  async function resize(width,height) {
    canvas.parentElement.style.width = width+'px';
    canvas.parentElement.style.height = height+'px';
    for (let i=0;i<4;i++) await frame();
  }
  // Match every pixel, including edges, at 1, 1.25 and 2 device pixels per CSS pixel.
  await resize(768,400);
  const trackAt = scheduler.trackAt, tickAt = scheduler.tickAtFrame;
  const captures = [], times = [], moving = [], updates = 32;
  let stamp = performance.now(), position = null;
  const draw = tick => {
    position = tick;
    loop(stamp += 100);
  };
  async function readPixels(tick) {
    draw(tick);
    const { width,height } = canvas;
    // Read a separate snapshot so repeated pixel checks cannot switch the
    // production canvas from GPU to software rasterization during the test.
    const snapshot = await createImageBitmap(canvas);
    const copy = new OffscreenCanvas(width,height);
    const ctx = copy.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(snapshot,0,0);
    snapshot.close();
    return ctx.getImageData(0,0,width,height).data;
  }
  async function digest(bytes) {
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
  }
  async function capture(label, tick=null) {
    const bytes = await readPixels(tick);
    const { width,height } = canvas;
    let trim = 0, head = 0;
    for (let i=0;i<bytes.length;i+=4) {
      if (bytes[i]===255 && bytes[i+1]===107 && bytes[i+2]===26) trim++;
      if (bytes[i]===31 && bytes[i+1]===209 && bytes[i+2]===138) head++;
    }
    const hash = await digest(bytes);
    if ((label !== 'live') !== (trim > 0) || (tick !== null) !== (head > 0)) throw Error('Incorrect waveform markers '+label);
    captures.push({label,hash,trim,head,width,height});
  }
  // At 1.25x the rounded canvas includes a partially covered last row and
  // column. Earlier builds can leave cursor color behind in those pixels.
  async function checkEdges() {
    await resize(602,399);
    const idle = await readPixels(null);
    await readPixels(27);
    const released = await readPixels(null);
    const { width,height } = canvas;
    let changed = 0, interior = 0;
    for (let i=0;i<idle.length;i+=4) {
      if (idle[i]===released[i] && idle[i+1]===released[i+1] && idle[i+2]===released[i+2] && idle[i+3]===released[i+3]) continue;
      changed++;
      if ((i/4)%width < width-1 && i/4 < width*(height-1)) interior++;
    }
    return { width,height,changed,interior };
  }
  let edges;
  try {
    // Drive only the animation callback. Audio remains stopped. Collect all
    // drawing calls in the elapsed time without instrumenting individual bars.
    window.requestAnimationFrame = cb => cb===loop ? 0 : original.call(window,cb);
    scheduler.trackAt = () => ({ slot:position===null ? null : 1, startTick:0 });
    scheduler.tickAtFrame = () => position;
    for(let i=0;i<36;i++) {
      await frame();
      draw(null);
      const start = performance.now();
      for(let j=0;j<updates;j++) draw(null);
      const split = performance.now();
      for(let j=0;j<updates;j++) draw(10+4*j);
      const end = performance.now();
      if(i>=4) { times.push(split-start); moving.push(end-split); }
    }
    await capture('idle');
    await capture('cursor',27);
    await capture('moved',66);
    await capture('released');
    if(captures[0].hash!==captures[3].hash) throw Error('Playhead left a trail');
    edit({gain:-18}); await frame(); await frame();
    await capture('gain');
    edit({start:1536,frames:4608,gain:-18}); await frame(); await frame();
    await capture('trim');
    await resize(604,400);
    if (canvas.clientWidth !== 604 || canvas.clientHeight !== 400) throw Error('Resize did not reach the scope');
    await capture('resize',12);
    edit({sample:other}); await frame(); await frame();
    await capture('sample');
    s.reviewTake=null; await frame(); await frame();
    await capture('live');
    s.reviewTake=clip.id; await frame(); await frame();
    await capture('reopened');
    if(captures[7].hash!==captures[9].hash || new Set(captures.map(c=>c.hash)).size!==8) throw Error('Waveform did not refresh');
    edges = await checkEdges();
  } finally {
    window.requestAnimationFrame = original;
    scheduler.trackAt=trackAt;
    scheduler.tickAtFrame=tickAt;
  }
  return {updates,times,moving,captures,edges,dpr:devicePixelRatio};
}
