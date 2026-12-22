export type SpeakerKind = 'bookshelf' | 'floorstanding' | 'active' | 'portable'
export type Connection = 'bluetooth' | 'cable'

export interface Profile {
  id: SpeakerKind
  name: string
  hint: string
  stereo: boolean
  sweepLow: number
  tones: number[]
  levelTones: number[]
  /** Bass a healthy example should reach. */
  bassBand: [number, number]
  /** Small speakers limit bass on purpose, so allow more level loss there. */
  compressionLimit: number
  distance: string
}

const MID_AND_HIGH = [220, 330, 500, 1000, 3000, 7000]

export const PROFILES: Record<SpeakerKind, Profile> = {
  bookshelf: {
    id: 'bookshelf', name: 'Bookshelf pair', hint: 'Two compact speakers, passive or powered', stereo: true,
    sweepLow: 40, tones: [50, 63, 80, 100, 125, 160, ...MID_AND_HIGH], levelTones: [80, 1000, 4000],
    bassBand: [80, 200], compressionLimit: 3, distance: '30 cm',
  },
  floorstanding: {
    id: 'floorstanding', name: 'Floorstanding pair', hint: 'Two tall speakers with several drivers', stereo: true,
    sweepLow: 30, tones: [35, 45, 55, 70, 90, 125, 160, ...MID_AND_HIGH], levelTones: [60, 1000, 4000],
    bassBand: [60, 160], compressionLimit: 3, distance: '60 cm',
  },
  active: {
    id: 'active', name: 'Soundbar or single speaker', hint: 'One cabinet with mains power or an amplifier', stereo: false,
    sweepLow: 45, tones: [55, 70, 90, 125, 160, ...MID_AND_HIGH], levelTones: [90, 1000, 4000],
    bassBand: [100, 220], compressionLimit: 5, distance: '30 cm',
  },
  portable: {
    id: 'portable', name: 'Portable speaker', hint: 'Battery powered, usually Bluetooth', stereo: false,
    sweepLow: 60, tones: [80, 100, 125, 160, ...MID_AND_HIGH], levelTones: [110, 1000, 4000],
    bassBand: [120, 250], compressionLimit: 8, distance: '30 cm',
  },
}
