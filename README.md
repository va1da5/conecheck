# 🔊 ConeCheck

> **Disclaimer**: This was mostly made with Claude Code.

A phone web app for checking second-hand speakers. It plays test sounds through the speaker, records them with the phone's microphone and compares the two. Works offline once loaded. Recordings never leave the phone.

## What it checks

| Test                         | Finds                                                                                                                  |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Frequency sweep              | Worn or dead tweeter, silent driver, weak bass, distortion, left/right mismatch                                        |
| Crackle hunt                 | Crackles, rubbing voice coil, rattles, cut-outs. Suspicious results are played twice, so a single cough is not counted |
| Loudness steps               | Drivers or amplifiers that cannot keep up                                                                              |
| Idle noise                   | Mains hum                                                                                                              |
| Left and right, wiring phase | Swapped channels, mono sound, reversed wiring                                                                          |
| Music match                  | How closely a recording follows the original over time                                                                 |
| Look and touch               | Torn surrounds, dented domes, noisy knobs, burnt smell and more                                                        |

## Put it on your phone

Browsers only allow microphone use over HTTPS, so the app needs a host.

1. `pnpm install && pnpm build`
2. Upload the `dist` folder to any static host, such as Netlify Drop, Cloudflare Pages or GitHub Pages.
3. Open the address on the phone and add it to the home screen.
4. Open it once from the home screen while online. After that it works without internet.

### Cloudflare Pages

Either upload from this computer:

1. `pnpm dlx wrangler@4 login`
2. `pnpm pages:deploy`. The first run offers to create the project.

Or push the code to GitHub or GitLab and connect the repository in the Cloudflare dashboard, with build command `pnpm build` and output directory `dist`.

The project name is in `wrangler.jsonc`, the Node version in `.node-version`, and the security headers in `public/_headers`.

## At the seller's place

- Prefer a cable. Bluetooth can limit treble and drop out.
- Some phones, iPhones above all, may move sound to their own loudspeaker when the microphone starts. The app asks about this. If it cannot be fixed, use two phones: one plays, the other records.
- Do not change the volume or distance between the left and right speaker.

## Running tests

- Tests are listed by phone position. Run a whole position in a row, or tap one test to run or repeat it.
- The result page has “Run or repeat a test”, which updates the same report. This works until you close the result.
- Every time the phone moves, a level check measures the room and compares the level with the first speaker. If the second speaker stays quieter at the same distance, continue: the difference goes in the report.
- If you change the volume, tap “I changed the volume” so levels are measured afresh.

### Two phones

The phones have no link except the sound. Each test starts with a chirp and four beeps that name it, and ends with a falling chirp, so the recording phone knows what it hears and when to stop. Choose the same speaker type on both, tap Start on the recording phone, then play “all tests” for that position on the other. Both phones need the same version of the app.

## Limits

A phone microphone is not calibrated. Differences between two speakers, crackles and dead drivers are reliable signs. Exact frequency response is not. The pass and fail limits, in `src/engine/verdict.ts`, were tuned on simulated speakers, so try the app on a speaker you know is good first.

## Development

- `pnpm dev` runs it on localhost, where the microphone is allowed.
- `pnpm test` checks detection against simulated faulty speakers. `pnpm lint` and `pnpm build` check the code.
- `src/dsp` signal generation, cues and analysis, `src/audio` playback and recording, `src/engine` test steps, calibration and verdicts, `src/ui` screens.
