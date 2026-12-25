import { afterAll } from 'vitest';
import { captureInstances } from './rust-profiles.mjs';

afterAll(captureInstances());
