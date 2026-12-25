import type { Position } from '../audio/rig.ts'
import type { Profile } from '../engine/profiles.ts'

export const PLACE: Record<Position, string> = {
  left: 'Left speaker', right: 'Right speaker', center: 'Between the speakers', front: 'In front of the speaker',
}

/** Name of the button on the player phone that sounds every test for a position. */
export const playAllLabel = (position: Position) => `${PLACE[position]}, all tests`

export const stepLabel = (s: { title: string; position: Position }) =>
  s.position === 'left' || s.position === 'right' ? `${s.title}, ${s.position}` : s.position === 'center' ? `${s.title}, centre` : s.title

export function placeText(position: Position, profile: Profile): string {
  if (position === 'center') return 'Hold the phone exactly midway between the speakers. Move them close together if you can.'
  const target = position === 'front' ? 'speaker' : `${position} speaker`
  return `Hold the phone about ${profile.distance} from the ${target}, bottom edge towards it, level with the tweeter. ${
    position === 'right' ? 'Use the same distance as on the left. ' : ''}Rest it on something solid if possible.`
}
