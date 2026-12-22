# Decisions

Each entry says what was chosen and why. Newest entries are at the bottom.

## Shape of the project

- **Plain JavaScript ES modules, no framework, no build step, no runtime dependencies.** The solver is the point of the project, so it has to be readable. The same solver files run in the browser and in Node tests.
- **Static site.** It can be served by GitHub Pages or by the small server in `tools/`.
- **The solver knows nothing about drawings.** `src/engine/` takes a list of elements and node names. `src/schematic/` turns a drawing into that list. `src/ui/` draws and handles input. Each layer is tested on its own.
- **Dense LU with partial pivoting.** Hand-drawn circuits have tens of unknowns. A sparse solver would add code and no visible speed.
- **GitHub repository `nguyenhoang041106/circuit-lab` was not reachable** (not found, or no access) on 23 December 2026, so everything is built in a local repository. Nothing was pushed.

## Modelling

- **Current sign follows SPICE:** an element's current is positive from its first node to its second, through the element. A source that is delivering power therefore shows a negative current.
- **Constants match ngspice defaults:** 27 °C and a 1 pS conductance across each diode junction. This makes the two simulators comparable.
- **A 1 pS conductance from every node to ground.** A node with no DC path (between two capacitors) then has a defined voltage instead of stopping the solver. Its effect on ordinary circuits is below the displayed precision.
- **Op-amp model:** high finite gain, a smooth `tanh` limit at the two supply rails, and an optional single pole set by the gain-bandwidth product. The limit is applied before the pole, so the internal state cannot wind up beyond the rails. There is no slew-rate limit, offset, bias current or output resistance.
- **Rails that are not symmetric** put the zero-input output halfway between them.
