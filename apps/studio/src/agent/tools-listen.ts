import { MAX_TRACKS } from '@wubl/engine';
import { renderAttachment } from '../audio/render-worker.ts';
import { MAX_LISTEN_SECONDS, SAMPLE_RATE } from '../audio/backend.ts';
import { attach, numIn, obj, opt, ToolError, track0, type AgentTool } from './args.ts';

export const LISTEN_TOOLS: readonly AgentTool[] = [
  {
    name: 'listen_live',
    description: 'Hear the studio as it plays, with a continuous stereo WAV of the next seconds (default 4, up to 12). Omit track for the final mix, including the metronome if on. Pass track for a single post-fader strip, before downstream group, send and master effects. Playback and editing continue while you listen. The WAV requires an audio-capable connection. Use render_preview for offline playback or analysis.',
    inputSchema: obj({
      seconds: { type: 'number', minimum: 0.25, maximum: MAX_LISTEN_SECONDS },
      track: { type: 'integer', minimum: 1, maximum: MAX_TRACKS },
    }),
    readOnly: true,
    async run(store, a, signal) {
      const seconds = opt(a.seconds, (v) => numIn(v, 0.25, MAX_LISTEN_SECONDS, 'seconds')) ?? 4;
      const track = a.track === undefined ? null : track0(a.track);
      const source = track === null ? 'Master mix' : store.project.tracks[track]!.name;
      const heard = await store.studio.listen(seconds, track).catch((e: Error) => { throw new ToolError(e.message); });
      const result = {
        source, ...(track !== null ? { track: track + 1 } : {}),
        seconds, sample_rate: SAMPLE_RATE, channels: 2, start_frame: heard.frame, start_song_tick: heard.songTick,
      };
      const data = await renderAttachment({ kind: 'stereo', pcm: heard.pcm, sampleRate: SAMPLE_RATE }, signal);
      return attach(result, [{ type: 'audio', mime: 'audio/wav', data, caption: `Live · ${source} · ${seconds}s stereo` }]);
    },
  },
];
