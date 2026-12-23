# How the results were checked

Three separate references, none of which uses this solver to produce the expected value:

1. **Algebra done by hand** (below), asserted in `test/*.test.js`.
2. **Bisection** for circuits with a diode, where no closed form exists.
3. **ngspice 42**, on fixed circuits and on randomly generated ones (`npm run spice`).

`node tools/verify.mjs` prints the hand value beside the solver's value.

## Hand derivations

### Voltage divider
10 V across 1 kΩ then 3 kΩ. The current is 10 / 4000 = 2.5 mA, so v(out) = 2.5 mA × 3 kΩ = **7.5 V**.

### Unbalanced Wheatstone bridge
10 V; R1 = 1 k (top to a), R2 = 2 k (a to ground), R3 = 3 k (top to b), R4 = 4 k (b to ground), R5 = 5 k (a to b).
Current balance at a and at b:

    (10 - a)/1k = a/2k + (a - b)/5k        →  17a -  2b =  100
    (10 - b)/3k + (a - b)/5k = b/4k        →  12a - 47b = -200

Solving: b = 184/31 = **5.9355 V**, a = 204/31 = **6.5806 V**.

### Current source and resistor
2 mA pushed into node a through 500 Ω to ground: v(a) = **1 V**.

### Two sources on one node (Millman)
12 V through 2 k and -5 V through 1 k into a node with 4 k to ground:
v = (12/2000 - 5/1000) / (1/2000 + 1/1000 + 1/4000) = **0.5714 V**.

### Diode
The diode current is Is·(e^(v/Vt) - 1), plus the 1 pS leak, with Is = 1e-14 A and Vt = kT/q = 25.865 mV at 27 °C.
Series with R from Vs, the answer is the v where (Vs - v)/R equals that current. The left side falls and the right side rises as v grows, so bisection finds the single crossing.
For 5 V and 1 kΩ: **v = 0.69289 V**.

### Inverting amplifier with finite gain A
The + input is grounded, so v(out) = -A·v(n). Current balance at n: (Vin - v(n))/R1 = (v(n) - v(out))/R2. Eliminating v(n):

    v(out) = -Vin·(R2/R1) / (1 + (1 + R2/R1)/A)

With Vin = 0.1 V, R2/R1 = 10, A = 100000: **-0.99989 V**. Driven with 2 V it would want -20 V, so it stops at the -15 V rail, and then v(n) = (2·10 + (-15)·1)/11 = **0.4545 V**.

### Transistor with base-resistor bias
12 V, RB = 1 MΩ, RC = 4.7 kΩ, β = 100, Is = 1e-14 A. In the active region Ib = (12 - Vbe)/RB and Vbe = Vt·ln(β·Ib/Is + 1); iterating gives Vbe about 0.66 V, Ib about 11.3 µA, Ic about 1.13 mA and a collector near 6.7 V. Small-signal gain from base to collector is -Ic·RC/Vt, about -206. The tests iterate the equation themselves rather than using these rounded figures.

### RC step
C·dv/dt = (Vs - v)/R with v(0) = 0 gives v = Vs·(1 - e^(-t/RC)). At t = RC with 5 V: **3.1606 V**.

### RL step
i = (V/R)·(1 - e^(-t·R/L)). With 10 V, 100 Ω, 0.1 H at t = 1 ms: **63.212 mA**.

### Series RLC step (capacitor voltage)
ω0 = 1/√(LC) = 10⁴ rad/s, α = R/2L. With L = 10 mH and C = 1 µF:

| R | Case | v(t) for a 1 V step |
|---|---|---|
| 20 Ω | α < ω0 | 1 - e^(-αt)·(cos ωd·t + (α/ωd)·sin ωd·t), ωd = √(ω0² - α²) |
| 200 Ω | α = ω0 | 1 - e^(-ω0 t)·(1 + ω0 t) |
| 1 kΩ | α > ω0 | 1 + (s2·e^(s1 t) - s1·e^(s2 t))/(s1 - s2), s = -α ± √(α² - ω0²) |

### Lossless LC tank
C = 1 µF charged to 1 V across L = 1 mH: v = cos(2πt/T), T = 2π√(LC). The test runs 50 periods, which catches both amplitude loss and frequency drift.

### RC low-pass in frequency
H(jω) = 1/(1 + jωRC). At ωRC = 1: |H| = 1/√2 (-3.01 dB) and the phase is -45°.

### Series RLC at resonance
The inductor and capacitor cancel, the current is V/R, and the capacitor voltage is (V/R)/(ω0 C) = Q·V with Q = √(L/C)/R. For R = 10 Ω: **Q = 10**, phase -90°.

### Unity-gain Sallen-Key low-pass
With R1 = R2 = R and C1 = 2·C2: f0 = 1/(2πR√(C1 C2)), Q = ½√(C1/C2) = 1/√2 (Butterworth), so |H| = 1/√(1 + (f/f0)⁴). For R = 10 k and C2 = 10 nF, f0 = 1125 Hz.

### Gain-bandwidth
An inverting amplifier with noise gain 11 and GBW = 1 MHz has its corner near 1 MHz / 11 = 90.9 kHz.

### Relaxation oscillator
With feedback fraction β = R2/(R1 + R2) = ½ the capacitor swings between ±β·Vsat, and each half period is RC·ln((1 + β)/(1 - β)). The period is 2RC·ln 3 = **2.197 ms** for RC = 1 ms.

### Laws that must always hold
- Kirchhoff's current law at every node of a mixed circuit with a diode.
- Energy from the source = energy burned in the resistor + energy stored in L and C.

## ngspice cross-check

`npm run spice` exports the same element list to a SPICE netlist, runs ngspice and compares. Fixed circuits cover diodes, op-amps, inductors, pulses, saturation and switching (a supply filter, an astable and a transistor driving an inductor from 100 V); random circuits cover combinations nobody would think to write down (seeded, so a failure can be repeated).

The longest run made on 23 December 2026 was `DC_CASES=2000 AC_CASES=600 TRAN_CASES=300 npm run spice`, with each random family run with and without transistors. All passed; the worst differences, relative to the signal's size, were:

| Analysis | Without transistors | With transistors |
|---|---|---|
| DC | 9.0e-5 | 4.1e-5 |
| AC | 1.8e-5 | 2.8e-5 |
| Transient | 8.1e-4 | 2.4e-3 |

An earlier version of that run failed on one transistor circuit (seed 7037, 1.9% off): the time step did not notice sharp bends on nodes without capacitors. It is fixed and covered by a test in `test/tran.test.js`.

The op-amp is exported to ngspice as a behavioural source built from the same equations, so this check confirms that the op-amp model is **solved** correctly. It does not show that the model is a good description of a real op-amp.

Between two computed points the plot draws a straight line, so a very sharp knee is slightly rounded or cornered. At a near-instantaneous edge the two simulators place the edge at slightly different times (within 1/200 of a period in the 100 V chopper test), so there a point-by-point difference can be most of the swing; that test compares edge times instead.

## Checking the checks
Two deliberate mistakes were put in, seen to fail, and removed: flipping the sign of ω in the AC solver failed 3 tests; changing the diode's ideality factor on one side only failed 4 ngspice comparisons.

A second review found further faults in the fixes themselves (placing parts on wires, several ideal op-amps in one drawing, stray capacitance against picofarad capacitors); each has a test that was seen to fail first.

Tests added for the faults found by the first review were checked the same way: reversing the capacitor current, removing the step-size control, removing the Euler restart after a corner, removing the phase unwrapping and removing a solver fallback each made a test fail.

## The published site

On 23 December 2026 the published copy was opened in an embedded Chromium browser. All 13 examples were run through all five analyses. The only refusals were the expected two: the oscillator has no source, so it has no frequency response or DC sweep. At 375 pixels wide the page did not scroll sideways and every drawing tool was on screen. The test workflow also passed on GitHub that day.

## Not checked
- No measurement on real hardware.
- Very large circuits.
- Browsers not based on Chromium, and a physical phone (touch was tested with Chrome's touch emulation).
