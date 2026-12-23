# Decisions

Each entry says what was chosen and why. Newest entries are at the bottom.

## Shape of the project

- **Plain JavaScript ES modules, no framework, no build step, no runtime dependencies.** The solver is the point of the project, so it has to be readable. The same solver files run in the browser and in Node tests.
- **Static site.** It can be served by GitHub Pages or by the small server in `tools/`.
- **The solver knows nothing about drawings.** `src/engine/` takes a list of elements and node names. `src/schematic/` turns a drawing into that list. `src/ui/` draws and handles input. Each layer is tested on its own.
- **Dense LU with partial pivoting.** Hand-drawn circuits have tens of unknowns. A sparse solver would add code and no visible speed.
- **GitHub repository `nguyenhoang041106/circuit-lab` was not reachable** (not found, or no access) on 23 December 2026, so everything was built in a local repository. It was created later that morning and `main` was pushed, merging GitHub's initial commit instead of overwriting it.

## Modelling

- **Current sign follows SPICE:** an element's current is positive from its first node to its second, through the element. A source that is delivering power therefore shows a negative current.
- **Constants match ngspice defaults:** 27 °C and a 1 pS conductance across each diode junction. This makes the two simulators comparable.
- **A 1 pS conductance from every node to ground.** A node with no DC path (between two capacitors) then has a defined voltage instead of stopping the solver. Its effect on ordinary circuits is below the displayed precision.
- **Op-amp model:** high finite gain, an optional single pole set by the gain-bandwidth product, then a hard clip at the two supply rails. The stored state is the clipped output, so it cannot wind up beyond the rails. There is no slew-rate limit, offset, bias current or output resistance.
- **Rejected op-amp model:** a `tanh` limit applied *before* the pole. It is smooth, but it caps the drive on the pole at the rail voltage, so the output of a comparator would move at about 1.5 V/ms instead of several V/µs. Caught while writing the transient solver, before release.
- **Rails that are not symmetric** put the zero-input output halfway between them.

## Drawing

- **Parts sit on an integer grid; wires are straight segments.** A pin or a wire end that touches the middle of another wire connects to it. Two wires that only cross do not.
- **A probe is a named point.** Probes with the same name join their nets, so long wires are optional.
- **Value entry is case sensitive: `M` is mega and `m` is milli.** SPICE ignores case and reads `M` as milli, which surprises people. The netlist export writes plain numbers, so nothing is ambiguous there.
- **Saved drawings and share links are treated as untrusted input** and every field is checked before use.

## Added after the core

- **Transistors (Ebers-Moll) were the first addition.** They are the most common part missing from the requested list, they exercise the Newton solver harder, and ngspice can check them exactly. No capacitances or Early effect: each adds parameters people rarely know.
- **One "Transistor" part with an NPN/PNP setting**, not two toolbar buttons, to keep the toolbar short on a phone.
- **The time step also watches node voltages** in circuits with diodes, transistors or op-amps. Capacitor and inductor error estimates miss a sharp knee on a node that stores nothing.
- **Without an AC amplitude, the frequency sweep drives a source with a waveform before a DC source**, so a supply is not mistaken for the signal.

## After an independent review

- **Moving, rotating and flipping keep connections.** The first version stretched wires along straight lines, which often ran them through other pins and shorted them without saying so. `src/schematic/route.js` now finds a route on the grid that avoids other nets (a shortest-path search with a penalty for turns and for crossing a symbol). If a part is put where a pin lands on another wire, the pins do connect, because that is what was drawn, and the editor says so.
- **A two-pin part dropped on a straight wire goes in series,** also across the joint of two wires in line. Before, the wire stayed underneath and shorted the part. If something else joins the wire between the pins (a branch, a probe, a ground), the wire stays, because removing it would cut that off; the editor says at once that the part is shorted.
- **A drawing opened from a link can be undone** back to the saved one, so a link never destroys work.
- **Unstable balance points are rejected** for op-amps with unlimited bandwidth, and Newton is retried from the supply rails, changing as few op-amps as will do. Re-seeding all of them at once, the first attempt at this, flipped latched comparators in unrelated parts of a drawing.
- **A trapezoidal step that rings is taken again with backward Euler.**
- **Stray capacitance only as a last resort:** 1 pF on every node, or a ten-thousandth of the smallest capacitor if that is less, raised tenfold up to 1 nF if a jump is still too quick, removed once the steps are large again. A fixed 1 pF put a 3% error into an oscillator built with 22 pF. Permanent parasitics would change the results of every ordinary circuit.
- **A zero start takes two very short instants,** short enough that no source has begun to move. A capacitor straight across a source charges as an impulse in the first one; the second gives the finite currents to plot at t = 0.
- **The current convergence test allows for rounding noise,** estimated from the node equations and capped at 1 µA. A looser fixed tolerance would have failed again at a higher voltage.
