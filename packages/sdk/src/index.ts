/**
 * @wubl/sdk: the module side of wubl's tooling.
 *
 * A thin wrapper around the napplet SDK (napplet/napplet, MIT) that exposes
 * only the NAP domains a wubl module needs: NAP-INC (the device protocol's
 * channel), NAP-THEME, and NAP-RESOURCE (for remote samples later). Each
 * domain comes straight from `@napplet/nap/<domain>/sdk`, so upstream fixes
 * arrive with a version bump and nothing else is bundled.
 *
 * Most module authors never import this directly: `@wubl/device` uses it.
 */
export { incOnChannelOpened, incOpenChannel, incEmit, incOn } from '@napplet/nap/inc/sdk';
export { themeGet, themeOnChanged } from '@napplet/nap/theme/sdk';
export { resourceInfo, resourceBytes, resourceBytesMany, resourceBytesAsObjectURL } from '@napplet/nap/resource/sdk';
export type { ChannelHandle, ChannelEvent, ChannelClosed, Subscription, ResourceInfo, ResourceBytes } from '@napplet/core';
export type { Theme, ThemeColors } from '@napplet/nap/theme/types';

export { WUBL_DOMAINS, WUBL_NAPS, type WublDomain } from './domains.ts';
export { BRAND, LINKS, WUBL_TOPIC } from './brand.ts';
export { connectToWubl, type ShellKind, type ConnectOptions, type Connection } from './detect.ts';
export { renderWublNotice, showWublNotice, hideWublNotice, type NoticeModule } from './notice.ts';
