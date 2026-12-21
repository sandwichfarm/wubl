/**
 * The EXPORT window's state: whether it is open, and the export running behind it. The job lives here, not in the
 * window, so hiding the window leaves it running and opening it again shows the same export.
 */
import { exportAndDownload, ExportCancelled, fileList, type ExportOptions } from './export.ts';
import type { Store } from './state.svelte.ts';
import { RenderError, type RenderWait } from './audio/studio.ts';

export type ExportStage = 'rendering' | 'encoding' | 'saving' | 'done' | 'cancelled' | 'failed';
export interface ExportJob {
  readonly title: string;
  readonly options: ExportOptions;
  readonly projectEpoch: number;
  readonly scene: number | null;
  readonly stage: ExportStage;
  /** Cancel was asked for; the render ends at its next step. */
  readonly stopping: boolean;
  /** 0..1 of the render. */
  readonly progress: number;
  readonly files: readonly { readonly name: string; readonly bytes?: number }[];
  readonly saved: number;
  readonly startedAt: number;
  readonly endedAt?: number;
  readonly error?: string;
  /** Held on a module that has gone quiet; the render goes on by itself when it answers. */
  readonly waiting?: RenderWait | null;
  /** It failed because a module could not run: it can be exported without that module. */
  readonly failedModuleId?: string;
  /** Modules that could not run: the files lack their sound, as was asked. */
  readonly missing?: readonly string[];
}

class ExportJobs {
  open = $state(false);
  job = $state.raw<ExportJob | null>(null);
  private abort: AbortController | null = null;
  private run: Promise<void> = Promise.resolve();

  get active(): boolean { return this.job?.stage === 'rendering' || this.job?.stage === 'encoding' || this.job?.stage === 'saving'; }

  /** EXPORT, ⌘E: the export that is running, or one that failed unseen, else a new one. */
  show(): void {
    if (!this.active && !(this.job?.stage === 'failed' && !this.open)) this.job = null;
    this.open = true;
  }
  /** The status bar chip: whatever the export came to. */
  review(): void { this.open = true; }
  /** Put the window away. A running export goes on; a finished one has been seen. */
  hide(): void {
    this.open = false;
    if (!this.active) this.job = null;
  }
  /** Back to the options, from a finished export. */
  again(): void { if (!this.active) this.job = null; }

  cancel(): void {
    if (!this.active || !this.abort) return;
    this.patch({ stopping: true });
    this.abort.abort();
  }

  matchesScope(store: Store, job = this.job): boolean {
    return !!job && job.projectEpoch === store.projectEpoch && (job.scene === null || job.scene === store.scene);
  }

  /** The same export again, from the start. One still held on a module is given up first; that module is started afresh. */
  async retry(store: Store, omitFailed = false): Promise<void> {
    const job = this.job;
    if (!job || job.stopping || !this.matchesScope(store, job)) return;
    const run = this.run;
    if (this.active) { this.cancel(); await run; }
    if (run !== this.run || !this.matchesScope(store, job)) return;
    // A normal retry requests every module again. EXPORT WITHOUT IT covers
    // only the named failure, so another missing module still gets a choice.
    const allowMissing = omitFailed && job.failedModuleId ? [...(job.options.allowMissing ?? []), job.failedModuleId] : [];
    await this.start(store, { ...job.options, allowMissing });
  }

  private patch(p: Partial<ExportJob>): void { if (this.job) this.job = { ...this.job, ...p }; }

  start(store: Store, options: ExportOptions): Promise<void> {
    if (this.active) { this.open = true; return this.run; }
    if (store.renderBlocks()) return Promise.resolve();
    this.run = this.go(store, options);
    return this.run;
  }

  private async go(store: Store, options: ExportOptions): Promise<void> {
    // A render stops playback, which would cut the take off.
    if (store.take) { store.flash('stop the take first: an export stops playback'); return; }
    const abort = new AbortController();
    this.abort = abort;
    this.job = {
      title: store.project.name || 'untitled', options, projectEpoch: store.projectEpoch,
      scene: options.what === 'scene' ? store.scene : null,
      stage: 'rendering', stopping: false, progress: 0, files: fileList(store, options), saved: 0, startedAt: Date.now(),
    };
    try {
      await exportAndDownload(store, options, {
        signal: abort.signal,
        onProgress: (progress) => this.patch({ progress, stage: progress === 1 ? 'encoding' : 'rendering' }),
        onWait: (waiting) => this.patch({ waiting }),
        onMissing: (missing) => this.patch({ missing }),
        onSaved: (f) => {
          const j = this.job!;
          this.patch({ stage: 'saving', progress: 1, saved: j.saved + 1, files: j.files.map((x) => (x.name === f.name ? { ...x, bytes: f.blob.size } : x)) });
        },
      });
      this.patch({ stage: 'done', endedAt: Date.now() });
    } catch (e) {
      const cancelled = e instanceof ExportCancelled;
      const error = e instanceof Error ? e.message : String(e);
      const failedModuleId = e instanceof RenderError && e.diagnostic.error === 'module_not_ready' ? e.diagnostic.module?.id : undefined;
      this.patch({
        stage: cancelled ? 'cancelled' : 'failed', stopping: false, waiting: null, endedAt: Date.now(),
        ...(cancelled ? {} : { error }), ...(failedModuleId ? { failedModuleId } : {}),
      });
      store.flash(cancelled ? 'export cancelled' : `export failed: ${error}`);
      // Cancelled: the options again, as they were. Hidden: nothing left to show.
      if (cancelled && !this.job?.saved) this.job = null;
    } finally {
      this.abort = null;
    }
  }
}

export const exportJobs = new ExportJobs();
