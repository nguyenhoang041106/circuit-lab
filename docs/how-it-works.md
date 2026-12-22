# How Circuit Lab works

## The idea in one paragraph
A circuit is turned into a list of equations of the form **A x = z**. The unknowns x are the voltage at every node, plus the current through the few parts that fix a voltage. Each part adds its own few numbers into A and z. The computer solves the system, and everything else (curves over time, frequency plots) is that same solve repeated.

## From drawing to list of parts
You draw on a grid. Pins that touch the same wire are the same electrical point, called a **node**. `src/schematic/netlist.js` groups touching points and names each group. Ground is always node `0`, the 0 V reference. The result is a plain list such as:

    V1: between n1 and 0, 10 V
    R1: between n1 and out, 1000 ohm
    R2: between out and 0, 3000 ohm

## Modified nodal analysis
**Nodal analysis**: at every node, the currents leaving must add to zero (Kirchhoff's current law). For a resistor the current is (va - vb)/R, so it adds 1/R into four places of the matrix. This is called a **stamp**:

              column a   column b
    row a      +1/R       -1/R
    row b      -1/R       +1/R

**The "modified" part**: a voltage source has no formula for its current; it has whatever current the rest of the circuit needs. So its current becomes an extra unknown, and an extra row says va - vb = V. Inductors and op-amp outputs get the same treatment.

The divider above gives three equations for v(n1), v(out) and the source current. The **Matrix** tab shows them for whatever you have drawn.

The system is solved by **Gaussian elimination with partial pivoting**: before clearing each column, the row with the largest entry is moved up, which avoids dividing by zero or by something tiny (`src/engine/linalg.js`).

## Diodes, transistors and op-amps: Newton's method
A diode's current grows exponentially with voltage, so there is no single matrix. Instead:

1. Guess the diode voltage.
2. Replace the diode by the straight line that touches its curve there (a resistor plus a current source).
3. Solve.
4. Use the new voltage as the next guess. Repeat until it stops moving.

A raw Newton step can overshoot badly: on an exponential, a guess of 5 V means a current of about 10⁷⁰ A. So the step on a junction is **limited** to climb logarithmically (the same rule SPICE uses). If it still fails, the solver starts from an easier circuit and walks back to the real one: extra leak conductance (**gmin stepping**), sources turned up from zero (**source stepping**), or op-amp gain raised gradually (**gain stepping**).

## The transistor model
The Ebers-Moll model: two diode-like junctions (base-emitter and base-collector) whose currents also appear at the third terminal, scaled by the current gains. With the base-emitter junction forward and base-collector reverse you get Ic = β·Ib (active); with both forward, the collector voltage collapses (saturation); with both reverse, nothing flows (cutoff). A PNP is the same with every voltage and current negated. There are no junction capacitances and no Early effect.

## Time: transient analysis
A capacitor obeys i = C·dv/dt. Over a small step h the derivative is approximated, which turns the capacitor into a resistor plus a current source that remembers the last step. An inductor is handled the same way. So each time step is just another solve.

Two approximations are used:
- **Backward Euler** uses the slope at the new point only (it is an implicit method). It is very stable but damps oscillations.
- **Trapezoidal** averages the slope at both ends. It is far more accurate, but can ring after a sharp edge.

So the solver takes two Euler steps after the start, after any corner of a source and after a switching event makes a step ring, then switches to trapezoidal. The **step size adapts**: it estimates the error from the last few points, shortens the step where the curve bends and lengthens it where the curve is straight. It also lands exactly on each corner of a pulse, and shortens the step where any node voltage turns sharply (a clipping transistor has no capacitor on its collector to reveal that).

## Instant jumps
An astable multivibrator or a comparator with feedback does not move smoothly from one state to the other: with ideal parts it jumps, and no time step is short enough to follow it. When shortening the step stops helping, the solver puts a very small capacitance on every node until the jump is over: 1 pF, or less when the circuit has capacitors small enough for that to show, and more if the jump is still too quick. Real circuits have such stray capacitance, which is why they can make the jump. An op-amp with unlimited bandwidth is also restarted from a supply rail if Newton lands on a balance point that no real circuit would stay at. Only the op-amps that need it are restarted, so one that is latched elsewhere keeps its state.

## Frequency: AC analysis
First find the DC operating point. Replace each diode by its slope there, its "small-signal resistance" Vt/I. Then, for a sine of angular frequency ω, a capacitor has admittance jωC and an inductor impedance jωL. Solve the same matrix once per frequency with complex numbers. The size of the answer is the gain and its angle is the phase.

## The op-amp model
Output = gain × (V+ - V-), delayed by one low-pass pole set by the gain-bandwidth product, then clipped at the supply rails. There is no slew-rate limit, input offset, bias current or output resistance.

## Where things live

| Folder | Job |
|---|---|
| `src/engine/` | the solver; knows nothing about drawings or the browser |
| `src/schematic/` | parts, wires, netlist extraction, examples, value parsing |
| `src/analysis/` | runs an analysis on a drawing and shapes the results |
| `src/ui/` | drawing surface, forms, plots |
| `test/` | unit, ngspice and browser tests |

## Limits worth knowing
- Parts are ideal: no tolerance, temperature drift, parasitics or breakdown. There are no MOSFETs or zener diodes, and transistors have no capacitances.
- The matrix is dense, so the time per solve grows with the cube of the circuit size. That is fine for hand-drawn circuits and wrong for thousands of nodes.
- Very fast edges with very long runs are refused after 200,000 points.
- Extreme values lose accuracy. Every node has a 1 pS leak to ground, which shows in resistances above about 1 GΩ, and vanishingly small resistances are lost to rounding.
- A perfectly symmetric circuit, such as a two-transistor latch or a square-and-triangle-wave generator, can sit still at its balance point for ever. A real one is pushed off it by noise and offsets. Give a capacitor a small initial voltage to start it.
- A pin placed directly on another wire connects to it. The editor says so when a move changes which pins are connected.
- After many moves the automatic wiring can be untidy, for example running across a symbol. The connections stay right; redraw the wire if it reads badly.

## Likely interview questions

**Why modified nodal analysis rather than plain nodal analysis or mesh analysis?**
Plain nodal analysis has no direct way to write an ideal voltage source; its two nodes have to be merged into a "supernode" by special handling. Mesh analysis needs the loops found first and assumes a planar circuit. MNA works for any topology and each part fills in the matrix independently.

**What makes the matrix singular?**
A loop made only of voltage-fixing parts (two sources in parallel), a node with no path to ground, or no ground at all. The first is detected and reported by name; the second is handled by a 1 pS leak to ground with a warning; the third is refused.

**Why does Newton's method fail on diodes, and how do you fix it?**
The exponential makes a linear step overshoot enormously. Limit the junction voltage step, and if needed use gmin, source or gain stepping.

**Why trapezoidal and not backward Euler everywhere?**
Euler loses energy: an ideal LC circuit would die away on screen. Trapezoidal keeps the amplitude. Euler is still used just after sharp edges and switching events, where trapezoidal can ring.

**How is the time step chosen?**
From the estimated local truncation error, using divided differences of the last few capacitor voltages, inductor currents and op-amp pole states. Circuits with diodes, transistors or op-amps also check that no node voltage has left its straight-line prediction by too much. A step with too much error is thrown away and retried smaller.

**How do you know the answers are right?**
Hand-derived closed forms, bisection for the diode, Kirchhoff and energy checks, and comparison with ngspice on thousands of random circuits. See `verification.md`. The ngspice comparison shows the equations are solved correctly, not that the part models match real parts.

**Describe a hard bug in this project.**
Random testing against ngspice found a transistor circuit that was 1.9% off, although with a tiny time step it agreed. The step size was chosen from capacitors and inductors only, so a node that bent sharply through a transistor was sampled too coarsely. The fix also watches how far each node voltage strays from a straight-line prediction.

**How did switching circuits break the solver?**
At 100 V with picosecond steps, a capacitor becomes an enormous conductance and the source current is the small difference of large numbers. Rounding noise alone was larger than the convergence tolerance, so Newton appeared never to converge. The test for branch currents now allows for the rounding that the matrix itself implies, up to 1 µA.

**What other bugs did testing find?**
The first op-amp model limited the signal before the pole. It was smooth, but it made a comparator move at about 1.5 V/ms instead of several volts per microsecond. Another: an LC circuit drifted slightly more than the test allowed, fixed by tightening the step-size tolerance.

**What would you add next?**
MOSFETs, zener diodes and transistor capacitances, a sparse solver for large circuits, and slew rate on the op-amp.

**Can you stamp a new part on a whiteboard?**
Practise with a resistor and a capacitor: the resistor is the four ±1/R entries above; the capacitor over one backward-Euler step is a conductance C/h in the same four places, plus a current source (C/h)·v_previous pushing into node a.
