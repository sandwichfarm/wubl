// Runs in the page. Allocate once for the admitted graph. Device callbacks
// change fixed slots only. Conversion to transportable bytes happens after drain.
export class GraphRecorder {
  constructor(env = globalThis) {
    this.env = env;
    const { count, seconds } = env.__flowTrial;
    const maximum = Math.ceil((seconds + 40) * 48000 / 512);
    if (!Number.isInteger(count) || count < 1 || count > 128 ||
        !Number.isInteger(maximum) || maximum < 1 || maximum > 40000) throw Error('Oversize graph capture');
    this.limit = maximum;
    this.count = count;
    this.devices = new Map();
    this.channels = new Map();
    this.lanes = new Map();
    this.marks = {};
    this.armed = false;
    this.firstFrame = -1;
    this.length = 0;
    this.firstAccepted = -1;
    this.firstStages = { attempt:null, admission:null, post:null, arrival:null, validated:null, submit:null };
    this.admitted = 0;
    this.committed = 0;
    this.posted = 0;
    this.arrived = 0;
    this.offPlan = 0;
    this.failures = { stale:0, duplicate:0, rejected:0, timeout:0, cancelled:0, overflow:0 };
    this.columns = this.storage(maximum);
    this.clockStep = this.resolution();
    this.install(env.__wubl.studio);
  }

  storage(n) {
    return {
      planned:new Uint8Array(n), dispatch:new Float64Array(n), cursor:new Float64Array(n),
      notified:new Float64Array(n), commit:new Float64Array(n), submit:new Float64Array(n),
      stages:new Uint8Array(n * this.count), submitted:new Uint32Array(3 * n),
      done:new Uint16Array(n), failures:new Uint8Array(n), notes:new Uint16Array(n),
    };
  }

  resolution() {
    const clock = this.env.performance;
    let last = clock.now(), step = Infinity, changes = 0;
    for (let i=0; i<100000 && changes<8; i++) {
      const now = clock.now();
      if (now > last) { step = Math.min(step, now-last); changes++; }
      last = now;
    }
    return Number.isFinite(step) ? step : null;
  }

  install(studio) {
    const roster = [...studio.devices.values()].sort((a,b) =>
      a.info.track - b.info.track || a.info.slot - b.info.slot);
    if (roster.length !== this.count) throw Error('Missing device in admitted graph');
    this.roster = roster.map((session, index) => {
      const { track:lane, slot, kind, instanceId:id } = session.info;
      const channel = session.handle.__benchChannel;
      if (!channel || this.channels.has(channel)) throw Error('Missing or repeated observation channel');
      this.devices.set(session, index);
      this.channels.set(channel, index);
      this.lanes.set(lane, (this.lanes.get(lane) ?? 0) + 1);
      return {id, slot, lane, kind, binding:index, direct:!!studio.plan.direct[lane]};
    });
  }

  plan(plan, studio) {
    if (!this.armed || !plan.playing) return;
    if (this.firstFrame < 0) this.firstFrame = plan.t0;
    const i = (plan.t0 - this.firstFrame) / 512;
    if (!Number.isInteger(i) || i < 0 || i >= this.limit || plan.frames !== 512) {
      this.failures.overflow++;
      return;
    }
    const c = this.columns;
    if (c.planned[i]) { this.failures.duplicate++; return; }
    c.planned[i] = 1;
    c.dispatch[i] = this.env.performance.now();
    c.notified[i] = studio.audibleFrame;
    c.cursor[i] = studio.ctx ? Math.round(studio.ctx.currentTime * 48000) : -1;
    if (i < this.length) { this.failures.stale++; c.failures[i] |= 1; }
    this.length = Math.max(this.length, i + 1);
    for (const events of plan.notes) c.notes[i] += events?.length ?? 0;
  }

  slot(session, frame, stage) {
    const device = this.devices.get(session);
    this.record(device, frame, stage);
    if (this.armed && stage === 1 && session.quality?.reduced && device !== undefined) {
      const row = (frame - this.firstFrame) / 512;
      if (this.columns.planned[row]) this.columns.stages[row * this.count + device] |= 64;
    }
  }

  port(channel, frame, stage) {
    this.record(this.channels.get(channel), frame, stage);
  }

  record(device, frame, stage) {
    if (!this.armed) return;
    const row = (frame - this.firstFrame) / 512;
    const c = this.columns;
    // The engine also processes stopped audition. A prior idle result does
    // not belong to the first playing plan, even when it arrives after Play.
    if (!c.planned[row]) { this.offPlan++; return; }
    if (device === undefined) { this.failures.stale++; c.failures[row] |= 1; return; }
    const position = row * this.count + device;
    if (c.stages[position] & stage) {
      this.failures.duplicate++;
      c.failures[row] |= 2;
      return;
    }
    c.stages[position] |= stage;
    this.countStage(stage,row);
  }

  countStage(stage, row) {
    const first = this.firstStages;
    if (stage === 1) {
      if (++this.admitted === 1) first.admission = this.env.performance.now();
    } else if (stage === 2) {
      if (++this.posted === 1) first.post = this.env.performance.now();
    } else if (stage === 4) {
      if (++this.arrived === 1) first.arrival = this.env.performance.now();
    } else if (stage === 8) first.validated ??= this.env.performance.now();
    else if (stage === 32) first.attempt ??= this.env.performance.now();
    else if (stage === 16) {
      const c = this.columns;
      this.committed++;
      if (this.firstAccepted < 0) this.firstAccepted = this.env.performance.now();
      if (++c.done[row] === this.count) c.commit[row] = this.env.performance.now();
    }
  }

  submit(lane, frame) {
    const i = (frame - this.firstFrame) / 512;
    const c = this.columns;
    if (!this.armed || !c.planned[i]) return;
    if (!this.lanes.has(lane)) { this.failures.stale++; c.failures[i] |= 1; return; }
    const word = i * 3 + (lane >>> 5), bit = 1 << (lane & 31);
    if (c.submitted[word] & bit) { this.failures.duplicate++; c.failures[i] |= 2; return; }
    c.submitted[word] |= bit;
    this.firstStages.submit ??= this.env.performance.now();
    if (c.done[i] === this.count) c.submit[i] = this.env.performance.now();
  }

  failure(frame, cause) {
    const i = (frame - this.firstFrame) / 512;
    if (!this.armed || !this.columns.planned[i]) return;
    if (cause === 'expired') { this.failures.timeout++; this.columns.failures[i] |= 4; }
    else { this.failures.cancelled++; this.columns.failures[i] |= 8; }
  }

  press() {
    this.pressedAt = this.env.performance.now();
  }

  mark(name) {
    if (Object.hasOwn(this.marks, name)) throw Error('Duplicate graph boundary');
    const st = this.env.__wubl.studio;
    if (name === 'play') { this.armed = true; this.env.__wublRelay?.begin(); }
    if (name === 'steady-end') this.env.__wublRelay?.end();
    if (name === 'drain-end') this.armed = false;
    const pageMs = this.env.performance.now();
    const mark = {
      pageMs, epochMs:this.env.Date.now(), frame:st.audibleFrame,
      cursor:st.ctx ? Math.round(st.ctx.currentTime * 48000) : null,
      frontier:st.scheduler.frontier, clockStepMs:this.clockStep, length:this.length,
      outstanding:[...this.devices.keys()].map(s => s.outstanding),
      activeJobs:st.jobs.size, admitted:this.admitted, posted:this.posted, arrived:this.arrived,
      committed:this.committed, offPlan:this.offPlan, failures:{...this.failures},
      skipped:st.skippedBlocks, stopped:[...this.devices.keys()].filter(s => s.info.status === 'stopped').length,
      xruns:st.xruns, lost:st.lostBlocks, degraded:st.performanceReport?.reduced ?? 0,
    };
    this.marks[name] = mark;
    return mark;
  }

  freeze() {
    this.armed = false;
    const { count, length, columns } = this;
    const width = { stages:count, submitted:3 };
    const raw = {};
    for (const [name, values] of Object.entries(columns)) {
      const bytes = new Uint8Array(values.buffer, 0, length * (width[name] ?? 1) * values.BYTES_PER_ELEMENT);
      // The page and operator are on the same machine. Keep every low bit
      // of the page's actual clock, including repeated timestamps.
      raw[name] = bytes.toBase64();
    }
    return {
      count, length, raw, firstFrame:this.firstFrame, firstAccepted:this.firstAccepted,
      timeOrigin:this.env.performance.timeOrigin, roster:this.roster, marks:this.marks, firstStages:this.firstStages,
      pressedAt:this.pressedAt ?? this.marks.play?.pageMs,
      clockStepMs:this.clockStep, failures:this.failures,
      relay:this.env.__wublRelay?.snapshot() ?? null,
    };
  }
}
