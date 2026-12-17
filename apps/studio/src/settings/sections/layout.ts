import { action, defineSection } from '../types.ts';

/** The panes and the layouts you saved. Pane sizes are not settings (drag them); these put things back. */
export const LAYOUT = defineSection({
  id: 'layout', title: 'Layout', order: 30,
  help: 'panes and the layouts you saved',
  settings: {
    pane_sizes: action({ label: 'Pane sizes', help: 'the editor height and sidebar width go back to their defaults', button: 'RESET' }),
    saved_layouts: action({ label: 'Saved layouts', help: 'forget the layouts you saved (COMPOSE, TRACK, ARRANGE and MIX stay)', button: 'FORGET', danger: true, context: 'layout menu' }),
  },
});
