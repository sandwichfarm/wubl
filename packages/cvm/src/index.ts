/**
 * @wubl/cvm: make a wubl module from an idea with a napplet CVM
 * (napplet/cvm, the generation service behind applet.broker). wubl adds the
 * device contract to the idea, and checks what comes back with
 * @wubl/conformance; the CVM does the generation, build and verification.
 */
export { contract, frameIdea, IDEA_LIMIT } from './contract.ts';
export { makeModule, CvmError, type CvmCaller, type MakeOptions, type MadeModule } from './client.ts';
export { connectCvm, type CvmConfig } from './connect.ts';
