/** Device protocol over the shell's NAP-FLOW binding, plus theme and resources. */
export { WUBL_FLOW, type FlowValue } from '@wubl/protocol';
export { isRenderPull, type FlowApi, type FlowHandle, type FlowPull } from './flow.ts';
export { legacyDeviceApi, type LegacyDeviceOptions, type LegacyDeviceApi } from './legacy.ts';
export { themeGet, themeOnChanged } from '@napplet/nap/theme/sdk';
export { resourceInfo, resourceBytes, resourceBytesMany, resourceBytesAsObjectURL } from '@napplet/nap/resource/sdk';
export type { ChannelHandle, ChannelEvent, ChannelClosed, Subscription, ResourceInfo, ResourceBytes } from '@napplet/core';
export type { Theme, ThemeColors } from '@napplet/nap/theme/types';

export { WUBL_DOMAINS, WUBL_NAPS, type WublDomain } from './domains.ts';
export { BRAND, LINKS, WUBL_TOPIC } from './brand.ts';
export {
  connectToDeviceFlow, connectToWubl, incOnChannelOpened,
  type ShellKind, type ConnectOptions, type FlowConnectOptions, type Connection,
} from './detect.ts';
export { renderWublNotice, showWublNotice, hideWublNotice, type NoticeModule } from './notice.ts';
