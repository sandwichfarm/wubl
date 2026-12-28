import assert from 'node:assert/strict';

// Only inject hooks in the isolated benchmark copy. Stop on a changed anchor.
// Every mixer (including original JS + INC) runs its own unmodified math.
function replaceOnce(source, anchor, replacement) {
  const pos = source.indexOf(anchor);
  assert.ok(pos >= 0 && pos === source.lastIndexOf(anchor), 'Ambiguous or missing native hook: ' + anchor);
  return source.slice(0, pos) + replacement + source.slice(pos + anchor.length);
}

export function observeMain(source) {
  const before = 'fn telemetry(p: Arc<Pipes>) {';
  source = replaceOnce(source, before, before + '\n    let mut observer = p.journal.writer();');
  const sleep = '        std::thread::sleep(Duration::from_millis(1));';
  source = replaceOnce(source, sleep, '        p.journal.drain(&mut observer);\n' + sleep);
  const test = '    let test = args.iter().any(|a| a == "--test-clock");';
  source = replaceOnce(source, test, test + '\n    if !test { return Err("observed mixer requires --test-clock".into()); }');
  return replaceOnce(source, 'if p.blocks.push(block).is_err() {', [
    'if let Err(rejected) = p.blocks.push(block) {',
    '                    p.journal.overflow(&rejected, p.frame.load(Relaxed));',
  ].join('\n'));
}

function admissions(source) {
  const start = source.indexOf('    fn accept(&mut self, b: Block) {');
  const end = source.indexOf('    // Mix contiguous PCM', start);
  assert.ok(start >= 0 && end > start);
  const before = source.slice(start, end);
  // Preserve all actual branch conditions, classification follows each branch.
  const refused = [
    'if b.epoch != self.epoch { consumption::STALE } else { consumption::INVALID }',
    'consumption::INVALID', 'consumption::STALE', 'consumption::EXPIRED', 'consumption::DUPLICATE',
  ];
  const after = before.replaceAll('return;', () => {
    assert.ok(refused.length);
    return 'self.probe.admit(&b, now, ' + refused.shift() + '); return;';
  });
  assert.equal(refused.length, 0);
  const write = '        slot.at = b.at;';
  const accepted = '        self.probe.admit(&b, now, if slot.at == b.at { consumption::REPLACED } else { consumption::ACCEPTED });';
  return source.slice(0, start) + replaceOnce(after, write, accepted + '\n' + write) + source.slice(end);
}

const hooks = [
  ['pub struct Pipes {', '    pub journal: consumption::Journal,'],
  ['        Arc::new(Self {', '            journal: consumption::Journal::new(),'],
  ['pub struct Mixer {', '    probe: consumption::Probe,'],
  ['            pipes,\n            slots:', null],
  ['        let old = self.report.frame;', '        self.probe.begin(&self.pipes, start, old, self.epoch);'],
  ['            let pcm = &slot.samples[offset * 2..(offset + count) * 2];', '            self.probe.lane(t, pcm, gl, gr);'],
  ['        for (i, s) in sum.iter_mut().enumerate() {', '            self.probe.level(f, i, *s * self.master + click);'],
  ['        self.capture_output(f, index, offset, sum);', '        self.probe.frame(f, sum);'],
  ['        r.observe_callback(measured, out.len() / channels, rate);', [
    '        self.probe.publish(&self.pipes, r, consumption::State {',
    '            expected: &self.expected, direct: &self.direct, gains: &self.gains,',
    '            quiet: self.quiet, master: self.master, lock: self.lock,',
    '            elapsed: measured,',
    '        });',
  ].join('\n')],
];

export function observeMixer(source) {
  source = admissions(source) + '\npub mod consumption;\n';
  source = replaceOnce(source, '        r.observe_callback(start.elapsed(), out.len() / channels, rate);',
    '        let measured = start.elapsed();\n        r.observe_callback(measured, out.len() / channels, rate);');
  for (const [anchor, line] of hooks) {
    const changed = line === null ? '            probe: consumption::Probe::new(),\n' + anchor : anchor + '\n' + line;
    source = replaceOnce(source, anchor, changed);
  }
  return source;
}
