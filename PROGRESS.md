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
| 8. Browser tests | done | drawing by mouse and touch, all examples, files, share link, netlist, editing warnings |
| 9. Docs | done | README, how-it-works, verification, decisions |
| 10. Transistors (NPN, PNP) | done | hand-derived tests, ngspice including random networks |
| 11. Independent review | done | first pass found silent shorts when editing and failures on switching circuits; each fixed with a test |
| 12. Second independent review | done | found faults in those fixes (parts placed on wires, several ideal op-amps, small capacitors, Undo); each fixed with a test |

`npm test`: 142 passing. `npm run spice` (needs ngspice): 26 passing. `npm run e2e` (needs Chrome): 32 passing.

## Known and left as they are
- Very large and vanishingly small resistances lose accuracy (see the limits in `docs/how-it-works.md`).
- After many moves the automatic wiring can cross a symbol; connections stay correct.
- The changes made after the second review have been tested but not reviewed again.
- The test workflow passed on GitHub on 23 December 2026 (unit, ngspice and browser tests). The site is published at https://nguyenhoang041106.github.io/circuit-lab/ by the Pages workflow, which is run by hand.

## Next ideas
MOSFETs, zener diodes, transistor capacitances, a sparse solver, op-amp slew rate.
