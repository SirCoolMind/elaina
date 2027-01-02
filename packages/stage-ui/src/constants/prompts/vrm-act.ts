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
    'To play a motion more than one time, add "repeat" with the count, from 2 to 10. Use one token, not one token for each time: <|ACT {"emotion":"happy","motion":"peace","repeat":4}|>',
    'To keep a pose or to loop a motion, add "hold": <|ACT {"emotion":"happy","motion":"peace","hold":true}|>',
    'You keep it until you play another motion or end it: <|ACT {"hold":false}|>. An emotion alone changes only your face. When the user wants you to stop or relax, end it.',
  ].join('\n\n')
}
