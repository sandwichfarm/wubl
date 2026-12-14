/**
 * Browser prelude: bundle this file as an IIFE and inline it ahead of a
 * module's script (the shell's srcdoc) to give the module a wubl runtime.
 */
import { installWublRuntime } from './index.ts';

(globalThis as { WublShim?: unknown }).WublShim = { install: installWublRuntime };
