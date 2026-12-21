/**
 * A sample's WAV as wubl publishes and saves it: the studio's float stereo 48 kHz with the licence in its INFO
 * `ICOP` field. Every path that makes such a file (publishing, the song file, the worker, rebuilding a held sample
 * to skip a download) goes through here, so the same sample under the same licence is always the same bytes.
 */
import { encodeWav, SAMPLE_RATE } from '@wubl/engine';
import { copyrightNotice } from './catalogue.ts';

export function licensedWav(pcm: Float32Array, license: string | undefined): Uint8Array {
  return encodeWav(pcm, SAMPLE_RATE, 'f32', license ? { ICOP: copyrightNotice(license), ISFT: 'wubl' } : undefined);
}
