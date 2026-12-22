// Runs a circuit through ngspice and reads back its raw file.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toSpice } from '../../src/engine/spice.js';

export function hasNgspice() {
  try { execFileSync('ngspice', ['-v'], { stdio: 'ignore' }); return true; } catch { return false; }
}

export function ngspice(elements, command, options = 'reltol=1e-6 vntol=1e-9 abstol=1e-13') {
  const deck = toSpice(elements);
  const dir = mkdtempSync(join(tmpdir(), 'cl-'));
  try {
    const raw = join(dir, 'out.raw');
    const text = ['circuit-lab cross-check', ...deck.lines,
      `.options ${options}`,
      '.control', 'set filetype=ascii', command, `write ${raw} all`, '.endc', '.end', ''].join('\n');
    writeFileSync(join(dir, 'deck.cir'), text);
    const log = execFileSync('ngspice', ['-b', 'deck.cir'], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    let content;
    try { content = readFileSync(raw, 'utf8'); } catch { throw new Error(`ngspice produced no data:\n${log}\n${text}`); }
    return { ...parseRaw(content), deck, text };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function parseRaw(content) {
  const [header, body] = content.split(/^Values:\s*$/m);
  const complex = /^Flags:.*complex/m.test(header);
  const count = Number(header.match(/^No\. Variables:\s*(\d+)/m)[1]);
  const points = Number(header.match(/^No\. Points:\s*(\d+)/m)[1]);
  const names = header.split(/^Variables:\s*$/m)[1].trim().split('\n').slice(0, count)
    .map((line) => line.trim().split(/\s+/)[1].toLowerCase());
  const tokens = body.trim().split(/\s+/);
  const data = Object.fromEntries(names.map((n) => [n, []]));
  let at = 0;
  for (let p = 0; p < points; p++) {
    at++; // the point number
    for (const name of names) {
      const token = tokens[at++];
      data[name].push(complex ? token.split(',').map(Number) : Number(token));
    }
  }
  return data;
}
