// The wubl docs theme, shared by the guide and the developer docs. A suite adds
// only its accent and density (guide/.vitepress/theme/guide.css, dev/…/dev.css).
import '@fontsource/space-grotesk/400.css';
import '@fontsource/space-grotesk/500.css';
import '@fontsource/space-grotesk/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/700.css';
import type { Theme } from 'vitepress';
import DefaultTheme from 'vitepress/theme';
import { h } from 'vue';
import Badge from './SuiteBadge.vue';
import Crumb from './Crumb.vue';
import StatusBar from './StatusBar.vue';
import './wubl.css';

export default {
  extends: DefaultTheme,
  Layout: () => h(DefaultTheme.Layout, null, {
    'nav-bar-title-after': () => h(Badge),
    'doc-before': () => h(Crumb),
    'layout-bottom': () => h(StatusBar),
  }),
} satisfies Theme;
