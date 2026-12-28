import { createHash } from 'node:crypto';

// The approved rehearsal chose each permutation from 600 seeded alternatives,
// minimizing repeated positions and predecessors before any timing was known.
// Pin the exact decisions so a new PRNG or sort order cannot change a trial.
const orders = {
  'capacity-16-web': ['BWCIADEFM', 'MFEDAICWB', 'WEACDFBMI', 'IMBFDCAEW'],
  'capacity-16-desktop': ['DICWEFBMA', 'AMBFEWCID', 'FAWMDBIEC', 'CEIBDMWAF'],
  'capacity-32-web': ['BRFPAICDMWE', 'EWMDCIAPFRB', 'RPEIWADFBCM', 'MCBFDAWIEPR'],
  'capacity-32-desktop': ['DWPRBIMCAEF', 'FEACMIBRPWD', 'EMFBCRIPDAW', 'WADPIRCBFME'],
  'capacity-64-web': ['DPBMWEIRAFC', 'CFARIEWMBPD', 'RMFBEPAWCDI', 'IDCWAPEBFMR'],
  'capacity-64-desktop': ['RFICDWAPBEM', 'MEBPAWDCIFR', 'BWFARECMPDI', 'IDPMCERAFWB'],
  'capacity-96-web': ['DEMACFWBI', 'IBWFCAMED', 'WDCIMBFAE', 'EAFBMICDW'],
  'capacity-96-desktop': ['AEWMBICFD', 'DFCIBMWEA', 'IAMEDWFBC', 'CBFWDEMAI'],
  'editor-settled-web': ['CDAI', 'IADC', 'DICA'],
  'editor-settled-desktop': ['IADC', 'CDAI', 'ACID'],
  'editor-immediate-web': ['DICA', 'ACID', 'CDAI'],
  'editor-immediate-desktop': ['ACID', 'DICA', 'IADC'],
  'editor-locked-web': ['ACDI', 'IDCA', 'DAIC'],
  'editor-locked-desktop': ['IDCA', 'ACDI', 'CIAD'],
  'editor-adaptive-web': ['ICAD', 'DACI', 'CDIA'],
  'editor-adaptive-desktop': ['DACI', 'ICAD', 'AIDC'],
  'acid-1-web': ['WADEI', 'IEDAW', 'DWIAE', 'EAIWD', 'AWEID', 'DIEWA'],
  'acid-4-web': ['ADIWE', 'EWIDA', 'DWAEI', 'IEAWD', 'IAEDW', 'WDEAI'],
  'acid-8-web': ['EAIWD', 'DWIAE', 'IEDAW', 'WADEI', 'DIWEA', 'AEWID'],
  'acid-16-web': ['EIAWD', 'DWAIE', 'AEDIW', 'WIDEA', 'IWEAD', 'DAEWI'],
  'acid-32-web': ['IAEDW', 'WDEAI', 'EIWAD', 'DAWIE', 'EWIDA', 'ADIWE'],
  'sustained-64-web': ['DIA', 'AID', 'ADI', 'IDA'],
  'sustained-64-desktop': ['DAI', 'IAD', 'AID', 'DIA'],
};

const studies = [
  ['capacity', [16, 32, 64, 96], 4],
  ['editor', ['settled', 'immediate', 'locked', 'adaptive'], 3],
  ['acid', [1, 4, 8, 16, 32], 6],
  ['sustained', [64], 4],
];

export const seed = 'flow-corrective-review-2026-12-26-order-feasibility';

function recordBlock(rows, study, condition, host, round) {
  const block = [study, condition, host].join('-');
  const sequence = orders[block][round - 1];
  for (const [index, arm] of [...sequence].entries()) {
    rows.push({
      index:rows.length + 1, trial:[block, round, arm].join('-'), block, round, host,
      case:condition, group:'PR'.includes(arm) ? 'placementRoute' : study,
      position:index + 1, predecessor:sequence[index - 1] ?? null, arm,
    });
  }
}

export function observations() {
  const rows = [];
  for (const [name, conditions, rounds] of studies) {
    for (let r = 0; r < rounds; r++) {
      const first = r % conditions.length;
      const rotated = [...conditions.slice(first), ...conditions.slice(0, first)];
      for (const [i, condition] of rotated.entries()) {
        const hosts = name === 'acid' ? ['web'] : ['web', 'desktop'];
        if ((i + Math.floor(r / 2) + r) % 2) hosts.reverse();
        for (const host of hosts) recordBlock(rows, name, condition, host, r + 1);
      }
    }
  }
  return rows;
}

export function acidSchedule() {
  return observations().filter(r => r.group === 'acid').map(r => {
    const wasm = 'EW'.includes(r.arm);
    return {
      arm:r.arm, count:r.case, pair:r.round - 1,
      kind:wasm ? 'acid-wasm' : 'acid', projection:wasm ? 'wasm' : 'iframe',
    };
  });
}

// Independent diagnostic blocks pair each seeded order with its exact reverse.
export function diagnosticOrder(arms, series, round) {
  const key = [seed, 'diagnostics', series, Math.ceil(round / 2)].join('/');
  const hash = arm => createHash('sha256').update(key + '/' + arm).digest('hex');
  const permutation = [...arms].map(arm => [hash(arm), arm]).sort().map(([,arm]) => arm);
  return (round % 2 ? permutation : permutation.reverse()).join('');
}

function residuals(key, paths) {
  const n = paths[0].length;
  const rank = new Map([...paths[0]].map(arm => [arm, Array(n).fill(0)]));
  const edges = new Map(), before = new Map();
  for (const path of paths) {
    for (const [index, arm] of [...path].entries()) {
      rank.get(arm)[index]++;
      const edge = path.slice(index - 1, index + 1);
      if (index) edges.set(edge, (edges.get(edge) ?? 0) + 1);
      for (const next of path.slice(index + 1)) {
        const pair = arm + next;
        before.set(pair, (before.get(pair) ?? 0) + 1);
      }
    }
  }
  return {
    key, orders:paths, positions:Object.fromEntries(rank), precedence:Object.fromEntries(before),
    predecessors:Object.fromEntries(edges), distinctDirectedEdges:edges.size, possibleDirectedEdges:n * (n - 1),
  };
}

export function orderProof() {
  return { seed, blocks:Object.entries(orders).map(([key, paths]) => residuals(key, paths)), rows:observations() };
}
