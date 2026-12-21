import { DEFAULT_LICENSE } from '../../licenses/catalogue.ts';
import { defineSection, license } from '../types.ts';

/**
 * What goes with your work when you publish it. The licence is the musician's: agents may read it (to say what a
 * song is under) but never change it.
 */
export const SHARING = defineSection({
  id: 'sharing', title: 'Sharing', order: 55,
  help: 'the licence your work goes out under',
  settings: {
    default_license: license({
      label: 'Default licence', help: 'for new songs, and for publishing anything that names none; a song can choose its own in PROJECT INFO',
      default: DEFAULT_LICENSE, agent: 'read', context: 'PROJECT INFO › LICENCE · PUBLISH',
      keywords: ['license', 'licence', 'copyright', 'creative commons', 'cc', 'public domain', 'rights'],
    }),
  },
});
