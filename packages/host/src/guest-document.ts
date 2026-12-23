import { prepareNappletSrcdoc } from '@kehto/shell';

/** Inject only into the sandbox copy, after artifact verification. */
export function prepareGuestDocument(html: string, domains: readonly string[]): string {
  return prepareNappletSrcdoc(html, { domains });
}
