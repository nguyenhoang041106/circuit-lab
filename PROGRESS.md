# Progress

| Milestone | State | What was checked |
|---|---|---|
| 1. DC solver: R, V, I, C and L at DC | done | hand-derived tests |
| 2. Diodes and op-amps | done | bisection reference, amplifier formulas |
| 3. Transient response | done | RC, RL, RLC closed forms, LC tank, oscillator period, energy balance |
| 4. Frequency response | done | RC, RLC resonance, Sallen-Key, gain-bandwidth; a deliberately flipped sign makes the tests fail |
| 5. ngspice cross-check | next | |
| 6. Drawing to netlist | | |
| 7. Editor and plots | | |
| 8. Browser tests | | |
| 9. Independent review and docs | | |

`npm test` at this point: 46 passing.
