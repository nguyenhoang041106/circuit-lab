/** A problem with the circuit that the person drawing it can fix. */
export class SimulationError extends Error {
  constructor(message, elements = []) {
    super(message);
    this.name = 'SimulationError';
    this.elements = elements;
  }
}
