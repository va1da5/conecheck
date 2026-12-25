import { bandLevel, bandSnr } from '../dsp/analysis.ts'
import type { CurvePoint, ThdPoint } from '../dsp/analysis.ts'
import { mean } from '../dsp/util.ts'
import { PROFILES } from './profiles.ts'
import type { Connection, Profile, SpeakerKind } from './profiles.ts'
import { buildGroups } from './runner.ts'
import type { Measurements, Side, SideResult } from './runner.ts'

export type Status = 'fail' | 'warn' | 'unknown' | 'pass'

export interface Check {
  id: string
  title: string
  status: Status
  summary: string
  advice?: string
}

export type Answer = 'ok' | 'bad'

export interface ChecklistItem {
  id: string
  title: string
  how: string
  /** A problem here is a reason to walk away, not just to haggle. */
  serious: boolean
  only?: SpeakerKind[]
}

const WIRED: SpeakerKind[] = ['bookshelf', 'floorstanding', 'active']

export const CHECKLIST: ChecklistItem[] = [
  { id: 'surround', title: 'Woofer edges are intact', how: 'Look at the flexible ring around each cone. Foam that is cracked, sticky or crumbling needs replacing.', serious: true },
  { id: 'cone', title: 'Cones move freely', how: 'If the cone is reachable, press it in gently and evenly with several fingers. Scraping means a damaged voice coil.', serious: true, only: ['bookshelf', 'floorstanding'] },
  { id: 'dome', title: 'Tweeter domes are not dented', how: 'Look only, do not touch. A dent or tear changes the treble.', serious: false, only: WIRED },
  { id: 'knobs', title: 'Knobs and buttons are quiet', how: 'Turn volume and tone slowly while music plays. Scratching or one side dropping out means worn controls.', serious: false },
  { id: 'inputs', title: 'Every input works', how: 'Try each socket and wiggle the plug gently. Sound should not cut out.', serious: false },
  { id: 'cabinet', title: 'Cabinet is solid', how: 'Check for water damage, swelling, loose panels and rattles when you tap or tilt it.', serious: false },
  { id: 'smell', title: 'No burnt smell', how: 'Smell near the bass port and the back. A burnt smell suggests an overheated coil or amplifier.', serious: true },
  { id: 'battery', title: 'Runs and charges on battery', how: 'Unplug it and play loudly for a few minutes. Then check that charging starts.', serious: false, only: ['portable'] },
  { id: 'original', title: 'Drivers look original and matching', how: 'Compare left with right: same drivers, same screws, same model and close serial numbers.', serious: false, only: ['bookshelf', 'floorstanding'] },
]

export const checklistFor = (kind: SpeakerKind) => CHECKLIST.filter((c) => !c.only || c.only.includes(kind))

export interface SideCurves {
  side: Side
  curve: [f: number, db: number][]
  thd: [f: number, pct: number, reliable: boolean][]
}

export interface Report {
  version: 1
  id: string
  name: string
  kind: SpeakerKind
  connection: Connection
  date: string
  demo: boolean
  status: Status
  headline: string
  checks: Check[]
  curves: SideCurves[]
}

const SIDE_NAME: Record<Side, string> = { left: 'Left', right: 'Right', front: 'Speaker' }
const RANK: Record<Status, number> = { fail: 0, warn: 1, unknown: 2, pass: 3 }
const worst = (s: Status[]): Status => s.reduce((a, b) => (RANK[b] < RANK[a] ? b : a), 'pass')
/** The 1 kHz test tone is about this much louder than the level check noise. */
const NOISE_TO_TONE = 10
const n0 = (v: number) => Math.round(v).toString()

/** Midrange level, which all response comparisons are measured against. */
const mid = (c: CurvePoint[]) => bandLevel(c, 500, 2000)

/** Bluetooth call links end abruptly near 4 or 8 kHz; a weak tweeter fades far more gently. */
export function looksLikeCallMode(curve: CurvePoint[]): boolean {
  const m = mid(curve)
  const cliff = (below: [number, number], above: [number, number]) =>
    bandLevel(curve, ...below) > m - 15 && bandLevel(curve, ...below) - bandLevel(curve, ...above) > 25
  const top = curve.at(-1)?.f ?? 0
  return top < 9500 || cliff([5500, 7000], [8800, 11000]) || cliff([2600, 3300], [4400, 5500])
}

interface Finding {
  side: Side
  status: Status
  text: string
}

function combine(id: string, title: string, found: Finding[], pass: string, advice?: string): Check | null {
  if (!found.length) return null
  const status = worst(found.map((f) => f.status))
  if (status === 'pass') return { id, title, status, summary: pass }
  const bad = found.filter((f) => f.status !== 'pass')
  const summary = bad.map((f) => `${SIDE_NAME[f.side]}: ${f.text}`).join(' ')
  return { id, title, status, summary, advice: status === 'unknown' ? undefined : advice }
}

const thdBand = (t: ThdPoint[], lo: number, hi: number) => {
  const pts = t.filter((p) => p.f >= lo && p.f <= hi && p.reliable)
  return pts.length >= 2 ? mean(pts.map((p) => p.pct)) : null
}

export function evaluate(m: Measurements, profile: Profile, connection: Connection, checklist: Record<string, Answer> = {}): Check[] {
  const checks: Check[] = []
  const add = (c: Check | null) => c && checks.push(c)
  const names: Side[] = profile.stereo ? ['left', 'right'] : ['front']
  const sides = names.map((s): [Side, SideResult] => [s, m.sides[s] ?? {}])
  const each = (f: (r: SideResult, side: Side) => Omit<Finding, 'side'> | null) =>
    sides.flatMap(([side, r]) => {
      const v = f(r, side)
      return v ? [{ ...v, side }] : []
    })
  const missed = (side: Side, test: string) => m.unheard.includes(`${side}-${test}`)
  const overloaded = (side: Side, test: string) => m.clipped.includes(`${side}-${test}`)
  const callMode = sides.some(([, r]) => r.sweep && looksLikeCallMode(r.sweep.curve))

  if (callMode) {
    add({
      id: 'link', title: 'Audio link quality', status: 'unknown',
      summary: connection === 'bluetooth'
        ? 'The treble stops abruptly, which matches Bluetooth call mode rather than a broken speaker. Treble results are not valid.'
        : 'The treble stops abruptly, as if something in the audio path limits it. Treble results are not valid.',
      advice: 'Repeat the test with a cable or in two-phone mode.',
    })
  }

  add(combine('sound', 'Speaker plays', each((r, side) =>
    missed(side, 'sweep')
      ? { status: 'fail', text: 'the test sound was not heard.' }
      : r.sweep ? { status: 'pass', text: '' } : null,
  ), 'The test sound was heard clearly.', 'Check volume, cable and phone position first. If music plays from it normally, repeat the test closer. Otherwise the speaker or its channel is dead.'))

  const [L, R] = [m.sides.left?.sweep?.curve, m.sides.right?.sweep?.curve]
  const relative = (c: CurvePoint[], lo: number, hi: number) => bandLevel(c, lo, hi) - mid(c)

  if (!callMode) {
    add(combine('tweeter', 'Tweeter', each((r, side) => {
      if (!r.sweep) return null
      const treble = relative(r.sweep.curve, 5000, 14000)
      const other = side === 'left' ? R : side === 'right' ? L : undefined
      const gap = other ? relative(other, 5000, 14000) - treble : 0
      if (treble < -20) return { status: 'fail', text: `treble is ${n0(-treble)} dB below the midrange, so the tweeter seems dead or disconnected.` }
      if (gap > 6) return { status: 'fail', text: `treble is ${n0(gap)} dB weaker than on the other speaker, so the tweeter looks worn or damaged.` }
      if (gap > 3) return { status: 'warn', text: `treble is ${n0(gap)} dB weaker than on the other speaker.` }
      if (treble < -12) return { status: 'warn', text: `treble is ${n0(-treble)} dB below the midrange, which is weak.` }
      if (bandSnr(r.sweep.curve, 5000, 14000) < 10) return { status: 'unknown', text: 'the room was too noisy to judge the treble.' }
      return { status: 'pass', text: '' }
    }), L && R ? 'Treble is strong and similar on both sides.'
      : profile.stereo ? 'Treble is present, but only one speaker was tested. Mild wear shows up when both are compared.'
        : 'Treble is present at a healthy level.',
    'Repeat with the phone pointing straight at the tweeter. If the result stays, budget for a replacement tweeter or walk away.'))
  }

  add(combine('drivers', 'Gaps in the sound', each((r) => {
    if (!r.sweep) return null
    const c = r.sweep.curve
    const m0 = bandLevel(c, 300, 3000)
    let deepest = { f: 0, drop: 0 }
    for (let f = 200; f <= 3500; f *= 2 ** 0.25) {
      const drop = m0 - bandLevel(c, f / 2 ** 0.33, f * 2 ** 0.33)
      if (drop > deepest.drop) deepest = { f, drop }
    }
    const at = deepest.f >= 1000 ? `${(deepest.f / 1000).toFixed(1)} kHz` : `${n0(deepest.f)} Hz`
    if (deepest.drop > 18) return { status: 'fail', text: `a wide hole of ${n0(deepest.drop)} dB near ${at} suggests a driver that does not play.` }
    if (deepest.drop > 12) return { status: 'warn', text: `a wide dip of ${n0(deepest.drop)} dB near ${at}.` }
    return { status: 'pass', text: '' }
  }), 'No missing range between bass and treble.', 'Listen close to each driver to find one that is silent. Reflections can also cause dips, so repeat from a slightly different spot.'))

  add(combine('bass', 'Bass', each((r) => {
    if (!r.sweep) return null
    const bass = relative(r.sweep.curve, ...profile.bassBand)
    if (bass < -28) return { status: 'warn', text: `bass is ${n0(-bass)} dB below the midrange. The woofer may be weak.` }
    return { status: 'pass', text: '' }
  }), 'The woofer produces bass in the expected range.', 'Phone mics hear deep bass poorly, so confirm by ear with a bass-heavy song.'))

  if (L && R) {
    const diffs = L.flatMap((p, i) => (p.f >= 150 && p.f <= (callMode ? 3000 : 12000) && R[i] ? [{ f: p.f, d: p.db - mid(L) - (R[i].db - mid(R)) }] : []))
    const spread = mean(diffs.map((x) => Math.abs(x.d)))
    const status: Status = spread > 5 ? 'fail' : spread > 3 ? 'warn' : 'pass'
    const summary = spread > 3
      ? `The two speakers differ in tone by ${spread.toFixed(1)} dB on average, more than a matched pair should.`
      : `Left and right match in tone within ${spread.toFixed(1)} dB on average.`
    checks.push({
      id: 'match', title: 'Left and right match', status, summary,
      advice: status === 'pass' ? undefined : 'Phone distance and nearby walls matter. Repeat with exactly the same placement on both sides before drawing conclusions.',
    })
  }

  // The level checks ask for equal distance, so they allow a tighter limit than the sweeps alone.
  const checked = m.calibration.left && m.calibration.right
  const balance = checked ? m.calibration.left!.levelDb - m.calibration.right!.levelDb
    : L && R && !m.volumeChanged ? mid(L) - mid(R) : null
  if (balance !== null) {
    const uneven = Math.abs(balance) > (checked ? 3 : 5)
    checks.push({
      id: 'balance', title: 'Left and right loudness', status: uneven ? 'warn' : 'pass',
      summary: uneven ? `The ${balance > 0 ? 'right' : 'left'} speaker is ${n0(Math.abs(balance))} dB quieter at the same volume.` : 'Both speakers are about equally loud.',
      advice: uneven ? 'Check the balance control and repeat the level checks at exactly the same distance. A difference that stays points to a weak driver or amplifier channel.' : undefined,
    })
  }

  add(combine('distortion', 'Distortion', each((r, side) => {
    if (!r.sweep) return null
    if (overloaded(side, 'sweep')) return { status: 'unknown', text: 'the microphone overloaded. Lower the volume and repeat.' }
    const bands = [
      { name: 'bass', v: thdBand(r.sweep.thd, profile.bassBand[0], 180), warn: 10, fail: 25 },
      { name: 'midrange', v: thdBand(r.sweep.thd, 200, 2000), warn: 4, fail: 10 },
      { name: 'treble', v: callMode ? null : thdBand(r.sweep.thd, 2500, 6000), warn: 4, fail: 10 },
    ]
    const known = bands.filter((b) => b.v !== null)
    if (!known.length) return { status: 'unknown', text: 'the room was too noisy to measure distortion.' }
    const over = known.filter((b) => b.v! > b.warn)
    if (!over.length) return { status: 'pass', text: '' }
    return { status: over.some((b) => b.v! > b.fail) ? 'fail' : 'warn', text: `${over.map((b) => `${b.v!.toFixed(0)}% in the ${b.name}`).join(', ')}.` }
  }), 'Low distortion from bass to treble.', 'Repeat at a lower volume. Distortion that stays at low volume points to a damaged driver or amplifier.'))

  const toneCheck = (id: string, title: string, judge: (t: NonNullable<SideResult['tones']>) => Omit<Finding, 'side'>, pass: string, advice: string) =>
    add(combine(id, title, each((r, side) =>
      !r.tones ? null
        : overloaded(side, 'tones') ? { status: 'unknown', text: 'the microphone overloaded. Lower the volume and repeat.' }
          : judge(r.tones)), pass, advice))

  toneCheck('crackle', 'Crackling', (tones) => {
    const bad = tones.filter((t) => t.clicks > 0 && !t.periodic)
    const total = bad.reduce((a, t) => a + t.clicks, 0)
    if (total < 2) return { status: 'pass', text: '' }
    return {
      status: total >= 6 ? 'fail' : 'warn',
      text: `${total} crackles, mostly at ${n0([...bad].sort((a, b) => b.clicks - a.clicks)[0].f)} Hz.`,
    }
  }, 'No crackles found in any test tone.', 'Swap the cable and wiggle the plugs. If crackling stays, suspect a worn voice coil, a bad solder joint or the amplifier.')

  toneCheck('buzz', 'Buzz and rattle', (tones) => {
    const low = tones.filter((t) => t.f < 700)
    const rub = low.filter((t) => t.periodic)
    // Crackles also raise the residue, and are reported on their own.
    const buzz = low.filter((t) => (t.clicks === 0 || t.periodic) && t.buzzAboveRoomDb > 6 && t.buzzDb > -42)
    if (!rub.length && !buzz.length) return { status: 'pass', text: '' }
    const all = [...new Set([...rub, ...buzz])].map((t) => t.f)
    const range = all.length > 1 ? `${Math.min(...all)}–${Math.max(...all)} Hz` : `${all[0]} Hz`
    return {
      status: rub.length > 1 || buzz.some((t) => t.buzzDb > -30) ? 'fail' : 'warn',
      text: rub.length ? `buzzing in step with the bass at ${range}, typical of a rubbing coil, torn surround or loose part.` : `extra buzz at ${range}.`,
    }
  }, 'Bass tones are clean, with no rattle.', 'Remove objects on or near the speaker and hold loose grilles, then repeat. If the buzz stays it comes from inside.')

  toneCheck('dropouts', 'Cut-outs', (tones) => {
    const n = tones.reduce((a, t) => a + t.dropouts, 0)
    return n === 0 ? { status: 'pass', text: '' } : { status: n > 2 ? 'fail' : 'warn', text: `sound cut out ${n} ${n === 1 ? 'time' : 'times'} during steady tones.` }
  }, 'Steady tones stayed steady.', connection === 'bluetooth' ? 'Bluetooth itself can drop out. Repeat with a cable to tell the link from the speaker.' : 'Check the plug and cable. A loose internal connection is also possible.')

  add(combine('level', 'Loudness steps', each((r) => {
    const all = (r.level ?? []).filter((l) => l.reliable)
    if (!r.level) return null
    if (!all.length) return { status: 'unknown', text: 'too quiet to measure.' }
    const over = all.filter((l) => l.compressionDb > profile.compressionLimit)
    if (!over.length) return { status: 'pass', text: '' }
    if (over.length === all.length && all.length > 1) return { status: 'unknown', text: 'all tones were squashed equally, which points to the phone or a limiter, not a fault.' }
    return { status: 'warn', text: over.map((l) => `${l.f} Hz falls ${l.compressionDb.toFixed(0)} dB short when loud.`).join(' ') }
  }), 'Louder input gives louder sound, as it should.', 'Repeat at a lower volume. A driver that cannot keep up at moderate volume may be worn.'))

  add(combine('idle', 'Hum and hiss', each((r, side) => {
    if (!r.idle) return null
    // Judge hum against how loud this speaker was in the same position.
    const loud = r.tones?.find((t) => t.f === 1000)?.levelDb ?? (m.calibration[side] ? m.calibration[side].levelDb + NOISE_TO_TONE : -20)
    const rel = r.idle.humDb - loud
    if (r.idle.humAboveDb > 12 && rel > -40) {
      return { status: 'warn', text: `mains hum (${r.idle.mains} Hz) only ${n0(-rel)} dB below the test tone.` }
    }
    return { status: 'pass', text: '' }
  }), 'No noticeable hum while idle.', 'Fridges and lamps hum too. Put your ear near the speaker: if the hum comes from it, suspect the amplifier or its power supply.'))

  if (m.channels) {
    const { leftDb, rightDb, roomDb } = m.channels
    const d = leftDb - rightDb
    const quiet = Math.max(leftDb, rightDb) < roomDb + 8
    checks.push({
      id: 'channels', title: 'Left and right channels',
      ...(quiet ? { status: 'unknown' as const, summary: 'Too quiet to compare the channels.' }
        : d > 3 ? { status: 'pass' as const, summary: 'Each channel comes from its own speaker.' }
          : d < -3 ? { status: 'warn' as const, summary: 'Left and right are swapped, or the phone was at the wrong speaker.', advice: 'Swap the cables. This is a connection mistake, not a fault.' }
            : { status: 'warn' as const, summary: 'Both channels sound the same, so the sound may be mixed to mono.', advice: 'With mono sound, both speakers play in every test. Left and right results are then unreliable. Turn off Mono Audio on the phone and check the cable.' }),
    })
  }

  if (m.polarity) {
    const { leftDb, rightDb, differenceDb: d, roomDb } = m.polarity
    const quiet = Math.min(leftDb, rightDb) < roomDb + 6
    checks.push({
      id: 'polarity', title: 'Wiring phase',
      ...(quiet ? { status: 'unknown' as const, summary: 'Too little bass at the centre position to judge.' }
        : d > 3 ? { status: 'pass' as const, summary: 'Both speakers push in the same direction.' }
          : d < -3 ? { status: 'warn' as const, summary: 'The speakers work against each other, which cancels bass.', advice: 'Swap plus and minus on one speaker and repeat. If the cables were already correct, a driver was wired wrongly in a repair.' }
            : { status: 'unknown' as const, summary: 'No clear result. Hold the phone exactly midway, with the speakers close together.' }),
    })
  }

  if (m.music) {
    const usable = m.music.filter((b) => b.lo >= profile.bassBand[0] * 0.8 && (!callMode || b.hi < 4000))
    const score = mean(usable.map((b) => b.match))
    const weak = usable.filter((b) => b.match < 0.45)
    const name = (b: { lo: number }) => (b.lo < 250 ? 'bass' : b.lo < 2000 ? 'midrange' : 'treble')
    const status: Status = score < 0.5 ? 'fail' : weak.length || score < 0.65 ? 'warn' : 'pass'
    checks.push({
      id: 'music', title: 'Music match', status,
      summary: `The recording follows the original ${n0(score * 100)}%.${weak.length ? ` Weakest in the ${[...new Set(weak.map(name))].join(' and ')}.` : ''}`,
      advice: status === 'pass' ? undefined : 'Echoing rooms and background noise lower this score. Trust it only together with the other results.',
    })
  }

  for (const id of m.unheard) {
    const [side, test] = id.split('-')
    if (test === 'sweep') continue
    checks.push({
      id: `unheard-${id}`, title: 'Skipped test', status: 'unknown',
      summary: `${SIDE_NAME[side as Side] ?? 'Centre'}: the ${test} test sound was not heard, so it has no result.`,
    })
  }

  const missing = buildGroups(profile)
    .map(({ position, steps }) => ({ position, steps: steps.filter((s) => !m.ran.includes(s.id)) }))
    .filter((g) => g.steps.length)
  if (missing.length) {
    const core = missing.some((g) => g.steps.some((s) => s.test === 'sweep' || s.test === 'tones'))
    checks.push({
      id: core ? NOT_RUN_CORE : 'not-run', title: 'Tests not run', status: 'unknown',
      summary: missing.map(({ position: p, steps }) => `${p === 'center' ? 'Centre' : SIDE_NAME[p]}: ${steps.map((s) => s.title.toLowerCase()).join(', ')}.`).join(' '),
    })
  }

  for (const item of checklistFor(profile.id)) {
    const a = checklist[item.id]
    if (a) checks.push({ id: `look-${item.id}`, title: item.title, status: a === 'ok' ? 'pass' : item.serious ? 'fail' : 'warn', summary: a === 'ok' ? 'You checked this and found no problem.' : 'You marked a problem here.' })
  }

  return checks.sort((a, b) => RANK[a.status] - RANK[b.status])
}

/** The checks that decide whether the electronics and drivers are healthy. */
const NOT_RUN_CORE = 'not-run-core'
const CORE = ['sound', 'tweeter', 'distortion', 'crackle', 'buzz']

export function overall(checks: Check[]): { status: Status; headline: string } {
  const status = worst(checks.filter((c) => c.status === 'fail' || c.status === 'warn').map((c) => c.status))
  if (status === 'fail') return { status, headline: 'Faults found' }
  const known = CORE.every((id) => checks.some((c) => c.id === id && c.status !== 'unknown'))
    && !checks.some((c) => c.id === NOT_RUN_CORE)
  if (!known) return { status: 'unknown', headline: 'Not enough good data' }
  if (status === 'warn') return { status, headline: 'Some things to check' }
  return { status: 'pass', headline: 'No faults found' }
}

export function makeReport(
  m: Measurements, kind: SpeakerKind, connection: Connection, name: string, demo: boolean, checklist: Record<string, Answer>,
  /** Set to update an existing report after a test was repeated. */
  id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
): Report {
  const checks = evaluate(m, PROFILES[kind], connection, checklist)
  const round = (v: number) => Math.round(v * 10) / 10
  return {
    version: 1,
    id,
    name: name.trim() || PROFILES[kind].name,
    kind, connection, demo, date: new Date().toISOString(),
    ...overall(checks),
    checks,
    curves: (Object.entries(m.sides) as [Side, SideResult][]).flatMap(([side, r]) => {
      if (!r.sweep) return []
      // Centre on the midrange, since phone volume is arbitrary.
      const m0 = mid(r.sweep.curve)
      return [{
        side,
        curve: r.sweep.curve.map((p): [number, number] => [Math.round(p.f), round(p.db - m0)]),
        thd: r.sweep.thd.map((p): [number, number, boolean] => [Math.round(p.f), round(p.pct), p.reliable]),
      }]
    }),
  }
}

const MARK: Record<Status, string> = { fail: '✕', warn: '!', unknown: '?', pass: '✓' }

export function reportText(r: Report): string {
  return [
    `Speaker test: ${r.name}${r.demo ? ' (demo, simulated)' : ''}`,
    `${new Date(r.date).toLocaleString()} · ${PROFILES[r.kind].name} · ${r.connection === 'bluetooth' ? 'Bluetooth' : 'Cable'}`,
    `Result: ${r.headline}`,
    '',
    ...r.checks.map((c) => `${MARK[c.status]} ${c.title}: ${c.summary}`),
  ].join('\n')
}
