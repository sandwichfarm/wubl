import { captureInstances } from './rust-profiles.mjs';

// The Node runner exits explicitly when the Rust tests finish. Only
// synchronous writes are safe in this callback.
process.once('exit', captureInstances());
