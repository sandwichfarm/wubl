import { renderNappletNamespacePrelude } from '@kehto/shell';

/** Exercise the installed shell in both MessageChannel and opaque-frame tests. */
export function guestPrelude(domains: string[] = ['flow']): string {
  return renderNappletNamespacePrelude({ domains });
}
