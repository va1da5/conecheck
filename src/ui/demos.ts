import { HEALTHY } from '../audio/simRig.ts'
import type { SimSetup } from '../audio/simRig.ts'

export const DEMOS: { id: string; title: string; setup: SimSetup }[] = [
  { id: 'healthy', title: 'Healthy pair', setup: { left: HEALTHY, right: HEALTHY } },
  { id: 'tweeter', title: 'Worn right tweeter', setup: { left: HEALTHY, right: { ...HEALTHY, tweeterDb: -9 } } },
  { id: 'crackle', title: 'Crackling left speaker', setup: { left: { ...HEALTHY, crackle: 6 }, right: HEALTHY } },
  { id: 'rub', title: 'Rubbing right woofer', setup: { left: HEALTHY, right: { ...HEALTHY, rubBelow: 110 } } },
  { id: 'phase', title: 'Reversed wiring', setup: { left: HEALTHY, right: HEALTHY, reversed: true } },
]
