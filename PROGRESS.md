# Progress

| Milestone | State | What was checked |
|---|---|---|
| 1. DC solver: R, V, I, C and L at DC | done | hand-derived tests |
| 2. Diodes and op-amps | done | bisection reference, amplifier formulas |
| 3. Transient response | done | RC, RL, RLC closed forms, LC tank, oscillator period, energy balance |
| 4. Frequency response | done | RC, RLC resonance, Sallen-Key, gain-bandwidth; a deliberately flipped sign makes the tests fail |
| 5. ngspice cross-check | done | ngspice 42: fixed cases plus 2,000 DC, 600 AC and 300 transient random circuits; worst differences 9e-5, 2e-5 and 2e-3 |
| 6. Drawing to netlist | done | rotation, junctions, crossings, labels, hostile file input |
| 7. Editor and plots | next | |
| 8. Browser tests | | |
| 9. Independent review and docs | | |

`npm test`: 60 passing. `npm run spice` (needs ngspice): 15 passing.
