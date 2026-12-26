import assert from 'node:assert/strict';

// Regenerated from source by capacity-reference.test.mjs outside all trials.
// SHA-256 over exactly 96,000 stereo frames of little-endian Float32 PCM,
// from the first scheduled playing frame inclusive. Each pair is Web, native.
const chains = {
  16:[
    'b53e801924f2137bac01a227bfe8bc968fa031b2e381cea55b8b9a70e6be9345',
    'c8ead9e51020ec269e069b047c0826e2f6e3b335024667412bb519ec2a90df1e',
  ],
  32:[
    '4796652fbfc9409b718592ca7c88bb9e853a4a693f742b4dd15b361dd9562730',
    '34104fe459115b6d068dc7abbc20c30b71661e0f60e04881a2f656b1b1378f68',
  ],
  64:[
    '41c396c5bc02866520ecca8cc9b92024741fe6eac159a409487eb6d43257fe3a',
    'fa3ca1efecafb8e0f45214231946558a649013c0239f7873a3a77551c1fa6c6b',
  ],
  96:[
    'c089b44a32c0ab0d7eb40e102f7385315de77d48d689b01340ded5d68bd13a6c',
    '30657688392e121c99c8093f7c54d2b4274bccaca0f5d379ba1dcadf0c83a0b5',
  ],
};

const markers = {
  16:[
    '39860525c234274ea5ac7f2674e874d19c379b5a1552ff8f9c1811e64354a706',
    'dced85d73c5ad9ead6a7d26460e8eb06e1e1c31689fc91e3dafdc0c9f1da4170',
  ],
  32:[
    'd5b5d8e43e40a66d3ff69235a7ec485baf5c2cd8b7dd33f049daf3be5690659a',
    '29e634d34ba803b692dba5e7cc50b534844b43b668af645aa29aaec184d0739d',
  ],
  64:[
    '1aab47e8caef0bd21e855a2bbd9feef552f83a598e4d7c1d02fdd1bdf5ef3678',
    '07de10f09ab1f5ffac40f5ae4fa03e02dbe8d5f06db8823c421a349e8422bacc',
  ],
  96:[
    '84c8386106dc6cc64e931440123b5bd87022caa8e2157896cc3fb2a667d7761c',
    'd4aacb30eb72ffa5b1e6e4943ba9f6cf8920f344d73f465616ec60703d61908e',
  ],
};

export function expectedMaster({fixture, count, native}) {
  if (fixture === 'input' || fixture === 'workload') return undefined;
  assert.equal(typeof native,'boolean');
  const hash = {chains, markers}[fixture]?.[count]?.[Number(native)];
  assert.match(hash,/^[a-f0-9]{64}$/, 'Unknown fixed score');
  return hash;
}
