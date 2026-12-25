import type { VrmBodyMotionName } from '@proj-airi/stage-ui-three/body-motions'

/** The motions that she can choose herself. The stage starts the other ones. */
const VRM_ACT_MOTIONS: Partial<Record<VrmBodyMotionName, string>> = {
  greet: 'wave a hand',
  peace: 'a peace sign',
  heart: 'a heart with both hands',
  excited: 'jump with both arms up',
  giggle: 'giggle behind a hand',
  question: 'shrug',
  curious: 'lean in with the hands behind the back',
  awkward: 'touch the back of the head',
  angry: 'hands on the hips, then pout',
  furious: 'shake both fists',
  nod: 'nod',
  shakeHead: 'shake the head',
  stretch: 'stretch both arms up',
}

/** Builds the ACT instructions for the body motions of a VRM model. Every VRM model can play them. */
export function formatVrmActPrompt(): string {
  return [
    'You have a 3D body, and the user sees it move.',
    'Add a motion to an ACT token when it fits your words: <|ACT {"emotion":"happy","motion":"greet"}|>',
    'Available motions:',
    Object.entries(VRM_ACT_MOTIONS).map(([name, description]) => `- "${name}": ${description}`).join('\n'),
  ].join('\n\n')
}
