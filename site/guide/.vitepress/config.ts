import { suiteConfig } from '../../shared/config.ts';

export default suiteConfig({
  id: 'guide',
  title: 'wubl guide',
  badge: 'GUIDE',
  accent: '#FF6B1A',
  description: 'Learn to make music in wubl, the music workstation that runs in your browser: tutorials, how-to guides, explainers and every key.',
  nav: [
    { text: 'Start', link: '/start/first-track', activeMatch: '/start/' },
    { text: 'Guides', link: '/guides/clips-and-scenes', activeMatch: '/guides/' },
    { text: 'Concepts', link: '/concepts/time', activeMatch: '/concepts/' },
    { text: 'Keys', link: '/reference/keys', activeMatch: '/reference/' },
    { text: 'Developers', link: 'https://docs.wubl.one/dev/', target: '_self', rel: '' },
    { text: 'Open the studio', link: 'https://wubl.one' },
  ],
  sidebar: [
    { text: 'Start', items: [
      { text: 'What is wubl?', link: '/start/' },
      { text: 'Your first track', link: '/start/first-track' },
      { text: 'Tour of the studio', link: '/start/tour' },
    ] },
    { text: 'Guides', items: [
      { text: 'Clips and scenes', link: '/guides/clips-and-scenes' },
      { text: 'Write notes', link: '/guides/write-notes' },
      { text: 'Arrange on the timeline', link: '/guides/arrange-on-the-timeline' },
      { text: 'Shape the sound', link: '/guides/shape-the-sound' },
      { text: 'Mix and export', link: '/guides/mix-and-export' },
      { text: 'Load a module', link: '/guides/load-a-module' },
      { text: 'Work with the agent', link: '/guides/work-with-the-agent' },
      { text: 'Save and open projects', link: '/guides/save-and-open' },
      { text: 'The desktop app', link: '/guides/desktop-app' },
    ] },
    { text: 'Concepts', items: [
      { text: 'How wubl keeps time', link: '/concepts/time' },
      { text: 'What is a module?', link: '/concepts/modules' },
      { text: 'Panes, views and layouts', link: '/concepts/panes-views-layouts' },
    ] },
    { text: 'Reference', items: [
      { text: 'Every key', link: '/reference/keys' },
      { text: 'Every bundled module', link: '/reference/modules' },
    ] },
  ],
});
