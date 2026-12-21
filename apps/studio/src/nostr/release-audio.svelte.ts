/**
 * PUBLISH's audio for listeners, as the Publish window shows it: whether the open song goes out with its MIX (in which
 * encodings, plus audio files the musician attaches) and its STEMS (which tracks), and how far the render PUBLISH
 * starts has got. Kept per project in this browser; attached files only for the session. Light on purpose: the plan
 * and the render are in release-plan.ts, loaded with the publishing session. The studio connects the renderer.
 */
import type { Project } from '@wubl/engine';

export interface StemSource { track: number; name: string }
export interface RenderedFiles { mix: Blob; stems: { track: number; blob: Blob }[] }
export interface Renderer {
  project(): Project;
  /** Tracks that can be a stem (instrument tracks, returns in use), in mix order. */
  stemSources(): StemSource[];
  /** One render of the whole song: the mix, and a stem for each track asked for. */
  render(tracks: readonly number[], onProgress: (x: number) => void): Promise<RenderedFiles>;
}
/** An audio file the musician added to the mix: any type. Its bytes stay in memory until PUBLISH stores them. */
export interface Attached { sha256: string; size: number; mime: string; name: string; load(): Promise<Uint8Array> }

export interface AudioChoice { mix: boolean; mp3: boolean; wav: boolean; stems: boolean; skip: number[] }
const DEFAULT: AudioChoice = { mix: true, mp3: true, wav: false, stems: false, skip: [] };
const STORE = 'wubl:publish-audio:';

function load(id: string): AudioChoice {
  try {
    const v = JSON.parse(localStorage.getItem(STORE + id) ?? 'null') as Partial<AudioChoice> | null;
    return v && typeof v === 'object' ? { ...DEFAULT, ...v, skip: Array.isArray(v.skip) ? v.skip.filter(Number.isInteger) : [] } : { ...DEFAULT };
  } catch (e) {
    // No storage (a private window) or a damaged entry: the defaults, as for a song never published.
    console.warn('publish audio choice unreadable', e);
    return { ...DEFAULT };
  }
}

class ReleaseAudio {
  /** The open project's choice. */
  choice = $state<AudioChoice>({ ...DEFAULT });
  attached = $state.raw<Attached[]>([]);
  /** While PUBLISH renders and encodes: 0..1. */
  progress = $state<{ stage: 'rendering' | 'encoding'; value: number } | null>(null);
  renderer: Renderer | null = null;
  projectId = '';
  /** The session plans again when a choice changes. */
  onChange: () => void = () => {};

  connect(r: Renderer): () => void { this.renderer = r; return () => { if (this.renderer === r) this.renderer = null; }; }
  get sources(): StemSource[] { return this.renderer?.stemSources() ?? []; }
  /** Stems that will be rendered: every source but those unticked. */
  get stemTracks(): StemSource[] { return this.sources.filter(s => !this.choice.skip.includes(s.track)); }
  /** Encodings PUBLISH renders for the mix. */
  get render(): string[] { return [...(this.choice.mp3 ? ['audio/mpeg'] : []), ...(this.choice.wav ? ['audio/wav'] : [])]; }

  open(projectId: string) {
    if (projectId === this.projectId) return;
    this.projectId = projectId; this.choice = load(projectId); this.attached = [];
  }
  set(patch: Partial<AudioChoice>) {
    const next = { ...this.choice, ...patch };
    // A mix needs at least one file: the MP3 comes back when the last other one is taken away.
    if (!next.mp3 && !next.wav && !this.attached.length) next.mp3 = true;
    this.choice = next;
    try { localStorage.setItem(STORE + this.projectId, JSON.stringify(next)); } catch (e) { console.warn('publish audio choice not kept', e); }
    this.onChange();
  }
  toggleStem(track: number) {
    this.set({ skip: this.choice.skip.includes(track) ? this.choice.skip.filter(t => t !== track) : [...this.choice.skip, track] });
  }
  /** Another rendition of the mix, of any audio type: a master made elsewhere, a FLAC, an AAC… */
  async attach(file: File) {
    if (!file.type.startsWith('audio/')) throw new Error(`${file.name} is not an audio file`);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const sha256 = await (await import('./mix-files.ts')).sha256Hex(bytes);
    if (!this.attached.some(f => f.sha256 === sha256)) this.attached = [...this.attached, { sha256, size: bytes.byteLength, mime: file.type, name: file.name, load: async () => bytes }];
    this.onChange();
  }
  detach(sha256: string) { this.attached = this.attached.filter(f => f.sha256 !== sha256); this.set({}); }
}

export type { ReleaseAudio };
export const releaseAudio = new ReleaseAudio();
