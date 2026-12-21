/// <reference lib="webworker" />
/** The rendered mix encoded and hashed off the main thread: an MP3 of a long song takes seconds. */
import { mixFiles, sha256Hex } from './mix-encode.ts';
import { expose, type Port } from './port.ts';

const api = { mixFiles, sha256Hex };
export type MixApi = typeof api;
expose(self as unknown as Port, api);
