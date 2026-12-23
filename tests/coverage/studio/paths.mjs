// The same isolated controls run in regular browser shards and in the extended
// coverage profile, each with a fresh preview server and browser process.
export const areas = [
  'timeline', 'notes', 'mixer', 'outputs', 'sampling', 'monitor', 'workspace',
  'assistants', 'signin', 'discover', 'torus', 'flow',
];
export const controls = new Map(areas.map(area => ['controls-' + area, area]));
