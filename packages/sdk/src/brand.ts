/**
 * wubl's brand tokens (DESIGN.md "Visual language"), shared by every wubl tool:
 * the module notice, the CLI, conformance reports and screenshots.
 */
export const BRAND = {
  ground: '#0A0A0C',
  panel: '#0F0F12',
  card: '#16161B',
  cell: '#121216',
  line: '#22222A',
  line2: '#2A2A32',
  text: '#EDEDF0',
  muted: '#9A9AA6',
  /** The wordmark colour, also encoder R. */
  orange: '#FF6B1A',
  /** Encoders Q W E R, in order. */
  encoders: ['#3D7BFF', '#1FD18A', '#F4F4F4', '#FF6B1A'],
  blue: '#3D7BFF',
  green: '#1FD18A',
  white: '#F4F4F4',
  yellow: '#FFD23F',
  pink: '#FF4F9A',
} as const;

export const LINKS = {
  /** The studio. */
  home: 'https://wubl.one',
  /** What a wubl module is, for someone who meets one outside wubl. */
  modules: 'https://github.com/sandwichfarm/wubl/blob/main/docs/modules.md',
  repo: 'https://github.com/sandwichfarm/wubl',
  /** Upstream: wubl's tooling wraps these. */
  napplet: 'https://github.com/napplet/napplet',
  naps: 'https://github.com/napplet/naps',
} as const;

/** The discovery topic every published wubl module carries, as `["t", "wubl"]`. */
export const WUBL_TOPIC = 'wubl';
