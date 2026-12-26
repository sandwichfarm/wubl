/** Build-time integration only. Neither hook belongs in a playback bundle. */
import { readWasmDescription } from '@sandwichfarm/flow/admission';
import { AUDIO_PROFILE, type Role } from '@wubl/protocol';

export { devicePolicies, processorOptions } from './build-devices.ts';
export { packageBoundary } from './bundle-boundary.ts';

/** Studio loads this package before generation. Only a coverage probe needs
 * the generated worker envelope. */
export async function processorProgram(source: string) {
  const { processorProgram: generate } = await import('@sandwichfarm/flow/processor-build');
  return generate(source);
}

/** The coverage probe runs after generation. Building policies must also work
 * on a clean checkout, before the registry exists. */
export async function reviewedEffect() {
  const { REVIEWED_EFFECT } = await import('./generated/device-policies.ts');
  return REVIEWED_EFFECT;
}

/** Workbench needs its parser and restricted runner on the first offline audition. */
export function isWorkbenchAsset(moduleId: string | null): boolean {
  return moduleId !== null && /[/\\]web[/\\](?:src[/\\]strict|generated[/\\]strict-bootstrap)\.[jt]s$/.test(moduleId);
}

/** Match the registry identity to a statically inspected build. Admission still
 * verifies every delivered artifact against an independently held pin. */
export async function assertBundledProcessor(bytes: Uint8Array, id: string, role: Role): Promise<void> {
  const description = await readWasmDescription(bytes);
  if (description.profile !== AUDIO_PROFILE || description.name !== id || description.role !== role) {
    throw new Error('Processor description differs from registry for ' + id);
  }
}
