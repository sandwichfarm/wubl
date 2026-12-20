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
    { text: 'Open the studio', link: 'https://wubl.one/app/' },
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
      { text: 'Automate tempo, parameters and scenes', link: '/guides/automation-and-follow-actions' },
      { text: 'Shape the sound', link: '/guides/shape-the-sound' },
      { text: 'Save and use presets', link: '/guides/presets' },
      { text: 'Use returns, sends and the master chain', link: '/guides/routing-returns-sends' },
      { text: 'Mix and export', link: '/guides/mix-and-export' },
      { text: 'Load a module', link: '/guides/load-a-module' },
      { text: 'Use a MIDI controller', link: '/guides/midi-controllers' },
      { text: 'Play with Ableton Push', link: '/guides/ableton-push' },
      { text: 'Work with the agent', link: '/guides/work-with-the-agent' },
      { text: 'Undo and the history', link: '/guides/undo-and-history' },
      { text: 'Save and open projects', link: '/guides/save-and-open' },
      { text: 'Publish and share songs', link: '/guides/publish-and-share' },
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
