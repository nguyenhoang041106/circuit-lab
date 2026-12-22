# Progress

| Milestone | State | What was checked |
|---|---|---|
| 1. DC solver: R, V, I, C and L at DC | done | hand-derived tests |
| 2. Diodes and op-amps | done | bisection reference, amplifier formulas |
| 3. Transient response | done | RC, RL, RLC closed forms, LC tank, oscillator period, energy balance |
| 4. Frequency response | done | RC, RLC resonance, Sallen-Key, gain-bandwidth; a deliberately flipped sign makes the tests fail |
| 5. ngspice cross-check | done | ngspice 42: fixed cases plus 2,000 DC, 600 AC and 300 transient random circuits; worst differences 9e-5, 2e-5 and 2e-3 |
| 6. Drawing to netlist | done | rotation, junctions, crossings, labels, hostile file input |
| 7. Editor and plots | done | looked at in Chrome at 1440 and 390 px, light and dark |
| 8. Browser tests | done | 21 checks: drawing by mouse and touch, all examples, files, share link, netlist |
| 9. Docs | done | README, how-it-works, verification, decisions |
| 10. Transistors (NPN, PNP) | done | hand-derived tests, ngspice including random networks |
| 11. Independent review | next | |

`npm test`: 100 passing. `npm run spice` (needs ngspice): 22 passing. `npm run e2e` (needs Chrome): 23 passing.
The GitHub workflows in `.github/` have never run, because nothing has been pushed.
