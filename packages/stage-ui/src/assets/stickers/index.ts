import affectionate from './airi-affectionate.png'
import agree from './airi-agree.png'
import angry from './airi-angry.png'
import awkward from './airi-awkward.png'
import celebrate from './airi-celebrate.png'
import confused from './airi-confused.png'
import disagree from './airi-disagree.png'
import happy from './airi-happy.png'
import sad from './airi-sad.png'
import surprised from './airi-surprised.png'
import thanks from './airi-thanks.png'
import tired from './airi-tired.png'

// The license of the model of Elaina does not permit redistribution, so Git ignores her folder.
// A copy of the app without the folder shows the artwork of AIRI.
const elainaArtwork = import.meta.glob<string>('../vrm/models/Elaina/stickers/*.png', { eager: true, import: 'default', query: '?url' })

/** Returns the picture of Elaina for a reaction, or `fallback` when this copy of the app does not have it. */
function artworkOf(reaction: string, fallback: string): string {
  return elainaArtwork[`../vrm/models/Elaina/stickers/${reaction}.png`] ?? fallback
}

/** Static artwork shared by the catalog and saved chat slices. The IDs stay the same for both sets of pictures. */
export const chatStickers = [
  { id: 'airi-happy', description: 'Happy', src: artworkOf('happy', happy), emotions: ['happy'] as const },
  { id: 'airi-sad', description: 'Sad', src: artworkOf('sad', sad), emotions: ['sad'] as const },
  { id: 'airi-confused', description: 'Confused', src: artworkOf('confused', confused), emotions: ['confused'] as const },
  { id: 'airi-surprised', description: 'Surprised', src: artworkOf('surprised', surprised), emotions: ['surprised'] as const },
  { id: 'airi-thanks', description: 'Thank you', src: artworkOf('thanks', thanks), emotions: ['thanks', 'affectionate'] as const },
  { id: 'airi-celebrate', description: 'Celebration', src: artworkOf('celebrate', celebrate), emotions: ['celebrate', 'happy'] as const },
  { id: 'airi-angry', description: 'Angry', src: artworkOf('angry', angry), emotions: ['angry'] as const },
  { id: 'airi-tired', description: 'Tired', src: artworkOf('tired', tired), emotions: ['tired'] as const },
  { id: 'airi-affectionate', description: 'Love', src: artworkOf('affectionate', affectionate), emotions: ['affectionate', 'happy'] as const },
  { id: 'airi-awkward', description: 'Awkward', src: artworkOf('awkward', awkward), emotions: ['awkward'] as const },
  { id: 'airi-agree', description: 'Yes', src: artworkOf('agree', agree), emotions: ['agree'] as const },
  { id: 'airi-disagree', description: 'No thanks', src: artworkOf('disagree', disagree), emotions: ['disagree'] as const },
] as const
