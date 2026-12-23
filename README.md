# Circuit Lab

A circuit simulator that runs in the browser, built from scratch on modified nodal analysis. Draw resistors, capacitors, inductors, sources, diodes, transistors and op-amps, then look at the DC operating point, the response over time and the frequency response.

**Try it:** https://nguyenhoang041106.github.io/circuit-lab/

![The bridge rectifier example](docs/images/bridge.png)

## Run it

    node tools/serve.mjs 8080        # then open http://127.0.0.1:8080/

No install or build step is needed to run it. It needs a local server (or GitHub Pages) because it uses JavaScript modules.

## Use it
- Pick an example, or press **New**.
- Choose a part and tap the drawing to place it. Keys: `R C L V I D Q O G P` for parts, `W` for wire, `S` for select, `R` rotates and `F` flips the selected part, `Del` removes it.
- Drag from a pin to draw a wire, or use the wire tool and tap point by point.
- Put a ground symbol somewhere. Add probes to name the signals you care about.
- Values accept `4.7k`, `100n`, `2u2`. `M` is mega and `m` is milli.
- Analyses: DC, Transient, Frequency, DC sweep, and Matrix (shows the equations).

## Test it

    npm test              # solver, netlist and editing tests
    npm install           # once, for the browser tests
    npm run spice         # compares with ngspice (must be installed)
    npm run e2e           # draws circuits in Google Chrome by mouse and touch

## Read more
- [How it works](docs/how-it-works.md), with likely interview questions
- [How the results were checked](docs/verification.md)
- [Decisions](docs/decisions.md)

## What it does not do
No MOSFETs or zener diodes, no transistor capacitances (so transistor stages have no high-frequency roll-off), no temperature or tolerance analysis, and an idealised op-amp (no slew rate, offset or output resistance). It is a learning tool, not a replacement for SPICE.
