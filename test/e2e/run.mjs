/**
 * Browser checks: draws circuits by mouse and touch in a real Chrome and compares the
 * numbers on screen with values worked out by hand (see docs/verification.md).
 *
 *   npm run e2e                 needs Google Chrome, or set CHROME_PATH
 *   SHOTS=dir npm run e2e       also saves screenshots
 */
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import { serve } from '../../tools/serve.mjs';

const server = await serve(0);
const base = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
const scratch = mkdtempSync(join(tmpdir(), 'circuit-lab-e2e-'));
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

let failed = 0;
let passed = 0;

async function check(name, options, body) {
  const context = await browser.newContext({ acceptDownloads: true, permissions: ['clipboard-read', 'clipboard-write'], ...options });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.setDefaultTimeout(8000);
  try {
    await page.goto(base);
    await page.waitForFunction(() => window.circuitLab);
    await body(page, context);
    assert.deepEqual(errors, [], 'errors in the browser console');
    passed++;
    console.log(`ok    ${name}`);
  } catch (error) {
    failed++;
    console.log(`FAIL  ${name}\n      ${error.message.split('\n').join('\n      ')}`);
  }
  await context.close();
}

/** Screen position of a grid point on the drawing. */
const at = async (page, point) => {
  const [x, y] = await page.evaluate((p) => window.circuitLab.editor.toClient(p), point);
  return { x, y };
};
const click = async (page, point) => { const p = await at(page, point); await page.mouse.click(p.x, p.y); };
const drag = async (page, from, to) => {
  const a = await at(page, from), b = await at(page, to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 6 });
  await page.mouse.up();
};
const tool = (page, id) => page.click(`#tools button[data-tool="${id}"]`);
const run = async (page, mode) => { await page.click(`#tab-${mode}`); await page.click('#run'); };
const resultsText = (page) => page.locator('#results').innerText();
const setProp = async (page, key, value) => { await page.fill(`#prop-${key}`, value); await page.press(`#prop-${key}`, 'Enter'); };
const elements = (page) => page.evaluate(() => window.circuitLab.extract().elements.map((e) => `${e.name}:${e.nodes.join(',')}`).sort());

/** The plotted numbers, taken from the CSV download. */
async function csv(page) {
  await page.click('#results details summary');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#results details button')]);
  const [head, ...rows] = readFileSync(await download.path(), 'utf8').trim().split('\n').map((line) => line.split(','));
  return Object.fromEntries(head.map((title, i) => [title, rows.map((r) => Number(r[i]))]));
}

const interpolate = (xs, ys, x) => {
  const i = xs.findIndex((v) => v >= x);
  return i <= 0 ? ys[0] : ys[i - 1] + ((ys[i] - ys[i - 1]) * (x - xs[i - 1])) / (xs[i] - xs[i - 1]);
};

const desktop = { viewport: { width: 1440, height: 900 } };
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };

/** A 10 V source across 1k and 3k, drawn entirely with the mouse. */
async function drawDivider(page) {
  await page.click('#new');
  await tool(page, 'V'); await click(page, [2, 4]);
  await setProp(page, 'dc', '10');
  await tool(page, 'R'); await click(page, [7, 0]);
  await tool(page, 'R'); await click(page, [12, 4]);
  await page.keyboard.press('r');
  await setProp(page, 'value', '3k');
  await tool(page, 'wire'); await click(page, [2, 2]); await click(page, [2, 0]); await click(page, [5, 0]);
  await tool(page, 'select');
  await drag(page, [9, 0], [12, 2]);
  await drag(page, [2, 6], [12, 6]);
  await tool(page, 'GND'); await click(page, [7, 6]);
  await tool(page, 'P'); await click(page, [12, 2]);
}

await check('draw a divider by mouse and read 7.5 V', desktop, async (page) => {
  await drawDivider(page);
  assert.deepEqual(await elements(page), ['R1:n1,out', 'R2:out,0', 'V1:n1,0']);
  await run(page, 'dc');
  const text = await resultsText(page);
  assert.match(text, /out\s+7\.5 V/);
  assert.match(text, /R1\s+2\.5 mA/);
  if (shots) await page.screenshot({ path: join(shots, 'drawn-divider.png') });
});

await check('editing a value updates the result; undo and redo step back and forth', desktop, async (page) => {
  await drawDivider(page);
  await run(page, 'dc');
  await click(page, [12, 4]);
  await setProp(page, 'value', '1k');
  await page.waitForFunction(() => /out\s+5 V/.test(document.querySelector('#results').innerText));
  await page.click('#undo');
  await page.waitForFunction(() => /out\s+7\.5 V/.test(document.querySelector('#results').innerText));
  await page.click('#redo');
  await page.waitForFunction(() => /out\s+5 V/.test(document.querySelector('#results').innerText));
});

await check('a bad value is refused and the drawing keeps the old one', desktop, async (page) => {
  await drawDivider(page);
  await click(page, [12, 4]);
  await setProp(page, 'value', 'lots');
  assert.equal(await page.getAttribute('#prop-value', 'aria-invalid'), 'true');
  const value = await page.evaluate(() => window.circuitLab.editor.schematic.parts.find((p) => p.name === 'R2').props.value);
  assert.equal(value, '3k');
});

await check('Tab moves on to the next property after a change', desktop, async (page) => {
  await page.selectOption('#examples', 'rc-step');
  await click(page, [10, 4]); // C1
  await page.fill('#prop-value', '2u');
  await page.press('#prop-value', 'Tab');
  await page.waitForTimeout(100);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'prop-ic');
  await page.keyboard.type('1');
  await page.keyboard.press('Tab');
  const props = await page.evaluate(() => window.circuitLab.editor.schematic.parts.find((p) => p.name === 'C1').props);
  assert.equal(props.value, '2u');
  assert.equal(props.ic, '1');
});

await check('a value typed and left by clicking another part goes to the right part', desktop, async (page) => {
  await drawDivider(page);
  await click(page, [12, 4]);
  await page.fill('#prop-value', '9k');
  await click(page, [7, 0]); // R1, without pressing Enter
  const values = await page.evaluate(() => window.circuitLab.editor.schematic.parts.filter((p) => p.type === 'R').map((p) => `${p.name}=${p.props.value}`));
  assert.deepEqual(values.sort(), ['R1=1k', 'R2=9k']);
});

await check('dragging a part keeps its wires; delete removes it', desktop, async (page) => {
  await drawDivider(page);
  const before = await elements(page);
  await drag(page, [7, 0], [7, -2]);
  assert.deepEqual(await elements(page), before);
  await click(page, [7, -2]);
  await page.keyboard.press('Delete');
  assert.deepEqual((await elements(page)).map((e) => e.split(':')[0]), ['R2', 'V1']);
});

await check('an impossible circuit gets a plain explanation, not a result', desktop, async (page) => {
  await page.click('#new');
  await tool(page, 'V'); await click(page, [4, 4]);
  await run(page, 'dc');
  assert.match(await page.locator('#message').innerText(), /ground/i);
  assert.equal(await page.getAttribute('#message', 'class'), 'error');
});

await check('every example runs without an error', desktop, async (page) => {
  const ids = await page.locator('#examples option').evaluateAll((all) => all.map((o) => o.value).filter(Boolean));
  assert.ok(ids.length >= 12, `only ${ids.length} examples`);
  for (const id of ids) {
    await page.selectOption('#examples', id);
    assert.notEqual(await page.getAttribute('#message', 'class'), 'error', `${id}: ${await page.locator('#message').innerText()}`);
    assert.doesNotMatch(await resultsText(page), /No result|Run an analysis/, id);
    if (shots) await page.screenshot({ path: join(shots, `desktop-${id}.png`) });
  }
});

await check('Wheatstone bridge matches the two node equations', desktop, async (page) => {
  await page.selectOption('#examples', 'wheatstone');
  const text = await resultsText(page);
  // 17a - 2b = 100 and 12a - 47b = -200 give a = 6.5806, b = 5.9355.
  assert.match(text, /a\s+6\.581 V/);
  assert.match(text, /b\s+5\.935 V/);
});

await check('RC step response follows 5(1 - e^(-t/RC))', desktop, async (page) => {
  await page.selectOption('#examples', 'rc-step');
  const data = await csv(page);
  const t = data['Time (s)'], v = data['v(out) (V)'];
  for (const time of [0.5e-3, 1e-3, 2e-3]) {
    const expected = 5 * (1 - Math.exp(-time / 1e-3));
    assert.ok(Math.abs(interpolate(t, v, time) - expected) < 2e-3, `at ${time} s: ${interpolate(t, v, time)} expected ${expected}`);
  }
});

await check('RC filter is 3 dB down and 45 degrees late at 159 Hz', desktop, async (page) => {
  await page.selectOption('#examples', 'rc-lowpass');
  assert.match(await resultsText(page), /−3 dB from the peak at 159 Hz/);
  const data = await csv(page);
  const f = data['Frequency (Hz)'];
  const corner = 1 / (2 * Math.PI * 1e-3);
  const gain = interpolate(f, data['v(out) (dB)'], corner);
  const phase = interpolate(f, data['v(out) (°)'], corner);
  assert.ok(Math.abs(gain + 3.0103) < 0.02, `gain ${gain}`);
  assert.ok(Math.abs(phase + 45) < 0.3, `phase ${phase}`);
});

await check('typing a new stop time and pressing Run changes the time axis', desktop, async (page) => {
  await page.selectOption('#examples', 'rc-step');
  await page.fill('#set-tstop', '2m');
  await page.click('#run');
  const t = (await csv(page))['Time (s)'];
  assert.ok(Math.abs(t.at(-1) - 2e-3) < 1e-9, `last time ${t.at(-1)}`);
});

await check('DC sweep and the matrix view', desktop, async (page) => {
  await page.selectOption('#examples', 'divider');
  await run(page, 'sweep');
  assert.match(await resultsText(page), /201 points from -5 V to 5 V/);
  await page.click('#tab-matrix');
  await page.click('#run');
  const text = await resultsText(page);
  assert.match(text, /i\(V1\)/);
  assert.match(text, /v\(out\) = 7\.5/);
  if (shots) await page.screenshot({ path: join(shots, 'matrix.png') });
});

await check('a shared link and a saved file both reopen the same circuit', desktop, async (page, context) => {
  await drawDivider(page);
  const wanted = await elements(page);
  await page.click('#share');
  await page.waitForFunction(() => /Link copied/.test(document.querySelector('#message').textContent));
  const link = await page.evaluate(() => navigator.clipboard.readText());
  assert.ok(link.startsWith(`${base}#c=`), link.slice(0, 60));
  const other = await context.newPage();
  await other.goto(link);
  await other.waitForFunction(() => window.circuitLab);
  assert.deepEqual(await elements(other), wanted);
  assert.equal(new URL(other.url()).hash, '');

  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save')]);
  const saved = join(scratch, 'circuit.json');
  await download.saveAs(saved);
  await page.click('#new');
  assert.deepEqual(await elements(page).catch(() => []), []);
  await page.setInputFiles('#file', saved);
  await page.waitForFunction(() => /Opened/.test(document.querySelector('#message').textContent));
  assert.deepEqual(await elements(page), wanted);
});

await check('the drawing survives a reload', desktop, async (page) => {
  await drawDivider(page);
  const wanted = await elements(page);
  await page.reload();
  await page.waitForFunction(() => window.circuitLab);
  assert.deepEqual(await elements(page), wanted);
});

await check('a damaged or hostile file is refused and nothing changes', desktop, async (page) => {
  await drawDivider(page);
  const wanted = await elements(page);
  const files = {
    'broken.json': '{"parts": [',
    'markup.json': JSON.stringify({ parts: [{ type: 'R', name: '<img src=x onerror=alert(1)>', x: 0, y: 0, rot: 0, props: {} }], wires: [] }),
    'huge.json': JSON.stringify({ parts: [{ type: 'R', name: 'R1', x: 1e12, y: 0, rot: 0, props: {} }], wires: [] }),
    'unknown.json': JSON.stringify({ parts: [{ type: 'constructor', name: 'R1', x: 0, y: 0, rot: 0, props: {} }], wires: [] }),
  };
  for (const [name, content] of Object.entries(files)) {
    const path = join(scratch, name);
    writeFileSync(path, content);
    await page.evaluate(() => { document.querySelector('#message').textContent = ''; });
    await page.setInputFiles('#file', path);
    await page.waitForFunction(() => document.querySelector('#message').textContent !== '');
    assert.match(await page.locator('#message').innerText(), /Could not open/, name);
    assert.deepEqual(await elements(page), wanted, name);
  }
});

await check('the SPICE netlist download runs in ngspice', desktop, async (page) => {
  await drawDivider(page);
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#export')]);
  const netlist = readFileSync(await download.path(), 'utf8');
  assert.match(netlist, /^r1 /m);
  let installed = true;
  try { execFileSync('ngspice', ['--version'], { stdio: 'ignore' }); } catch { installed = false; }
  if (!installed) return console.log('      (ngspice not installed: netlist not run)');
  const file = join(scratch, 'export.cir');
  writeFileSync(file, netlist.replace('.end', '.control\nop\nprint all\n.endc\n.end'));
  const out = execFileSync('ngspice', ['-b', file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  assert.match(out, /= 7\.500000e\+00/);
  return undefined;
});

await check('place a transistor by mouse and switch it to PNP', desktop, async (page) => {
  await page.click('#new');
  await tool(page, 'Q'); await click(page, [8, 6]);
  await page.selectOption('#prop-polarity', 'pnp');
  await setProp(page, 'bf', '250');
  const part = await page.evaluate(() => window.circuitLab.extract().elements[0]);
  assert.equal(part.type, 'Q');
  assert.equal(part.polarity, 'pnp');
  assert.equal(part.bf, 250);
  assert.match(await page.locator('#canvas').innerText().catch(() => page.locator('#canvas').textContent()), /PNP/);
});

await check('transistor amplifier: bias point on screen and a gain of about 100', desktop, async (page) => {
  await page.selectOption('#examples', 'common-emitter');
  const data = await csv(page);
  const out = data['v(out) (V)'], t = data['Time (s)'];
  const late = out.filter((_, k) => t[k] > 2e-3);
  const swing = (Math.max(...late) - Math.min(...late)) / 2;
  assert.ok(swing > 0.4 && swing < 0.75, `5 mV in gave ${swing} V out`);
  if (shots) await page.screenshot({ path: join(shots, 'common-emitter.png') });
  await run(page, 'dc');
  assert.match(await resultsText(page), /Q1\s+1\.\d+ mA/);
});

// ---------------------------------------------------------------- phone

/** Sends real touch events, including two fingers at once. */
async function touch(page) {
  const cdp = await page.context().newCDPSession(page);
  return (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((p, id) => ({ x: p.x, y: p.y, id })) });
}

const tap = async (page, point) => { const p = await at(page, point); await page.touchscreen.tap(p.x, p.y); };

await check('phone: no sideways scrolling in any analysis', phone, async (page) => {
  for (const id of ['rc-lowpass', 'bridge', 'wheatstone', 'oscillator']) {
    await page.selectOption('#examples', id);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390, id);
    if (shots) await page.screenshot({ path: join(shots, `phone-${id}.png`), fullPage: true });
  }
  await page.click('#tab-matrix');
  await page.click('#run');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390, 'matrix');
});

await check('phone: every drawing tool is on screen without scrolling the toolbar', phone, async (page) => {
  const off = await page.$$eval('#tools button', (buttons) => buttons.filter((b) => {
    const box = b.getBoundingClientRect();
    return box.left < 0 || box.right > window.innerWidth + 0.5 || b.scrollWidth > b.clientWidth;
  }).map((b) => b.dataset.tool));
  assert.deepEqual(off, []);
});

await check('phone: build a circuit with taps and finger drags', phone, async (page) => {
  await page.click('#new');
  const place = async (id, point) => { await page.tap(`#tools button[data-tool="${id}"]`); await page.locator('#stage').scrollIntoViewIfNeeded(); await tap(page, point); };
  await page.evaluate(() => { const e = window.circuitLab.editor; e.view = { x: -2, y: -5, scale: 22 }; e.render(); });
  await place('V', [2, 4]);
  await place('R', [8, 0]);
  await page.tap('#tools button[data-tool="wire"]');
  await page.locator('#stage').scrollIntoViewIfNeeded();
  for (const point of [[2, 2], [2, 0], [6, 0]]) await tap(page, point);
  for (const point of [[10, 0], [12, 0], [12, 6], [2, 6]]) await tap(page, point);
  await page.tap('#tools button[data-tool="select"]');
  await place('GND', [6, 6]);
  assert.deepEqual(await elements(page), ['R1:n1,0', 'V1:n1,0']);

  // A finger drag moves the resistor.
  await page.locator('#stage').scrollIntoViewIfNeeded();
  const send = await touch(page);
  const from = await at(page, [8, 0]), to = await at(page, [8, -2]);
  await send('touchStart', [from]);
  for (let k = 1; k <= 6; k++) await send('touchMove', [{ x: from.x, y: from.y + ((to.y - from.y) * k) / 6 }]);
  await send('touchEnd', []);
  assert.equal(await page.evaluate(() => window.circuitLab.editor.schematic.parts.find((p) => p.name === 'R1').y), -2);
  assert.deepEqual(await elements(page), ['R1:n1,0', 'V1:n1,0']);

  await page.tap('#tab-dc');
  await page.tap('#run');
  assert.match(await resultsText(page), /R1\s+5 mA/);
});

await check('phone: two fingers zoom without moving a part', phone, async (page) => {
  await page.locator('#stage').scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => ({ scale: window.circuitLab.editor.view.scale, parts: JSON.stringify(window.circuitLab.editor.schematic.parts) }));
  const middle = await at(page, [6, 0]); // starts on R1
  const send = await touch(page);
  const pair = (gap) => [{ x: middle.x - gap, y: middle.y }, { x: middle.x + gap, y: middle.y + 60 }];
  await send('touchStart', pair(20));
  for (let gap = 30; gap <= 80; gap += 10) await send('touchMove', pair(gap));
  await send('touchEnd', []);
  const after = await page.evaluate(() => ({ scale: window.circuitLab.editor.view.scale, parts: JSON.stringify(window.circuitLab.editor.schematic.parts) }));
  assert.ok(after.scale > before.scale * 1.3, `scale ${before.scale} -> ${after.scale}`);
  assert.equal(after.parts, before.parts);
});

await check('dark mode draws the schematic and plots', { ...desktop, colorScheme: 'dark' }, async (page) => {
  await page.selectOption('#examples', 'bridge');
  assert.notEqual(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(255, 255, 255)');
  if (shots) await page.screenshot({ path: join(shots, 'dark-bridge.png') });
});

await check('R rotates a wired resistor without shorting it, four times round', desktop, async (page) => {
  await page.selectOption('#examples', 'divider');
  await click(page, [5, 0]);
  for (let turn = 1; turn <= 4; turn++) {
    await page.keyboard.press('r');
    await page.waitForTimeout(400);
    assert.match(await resultsText(page), /out\s+7\.5 V/, `after ${turn} turns`);
  }
});

await check('arrow keys can carry a part across others and back without joining anything', desktop, async (page) => {
  await page.selectOption('#examples', 'divider');
  const before = await elements(page);
  await click(page, [5, 0]);
  await page.focus('#canvas');
  // Far enough to pass over the pins and wires to its right.
  for (let k = 0; k < 12; k++) await page.keyboard.press('ArrowRight');
  for (let k = 0; k < 12; k++) await page.keyboard.press('ArrowLeft');
  assert.deepEqual(await elements(page), before);
});

await check('a part that cannot go in series says at once that it is shorted', desktop, async (page) => {
  await drawDivider(page);
  await tool(page, 'R'); await click(page, [8, 6]); // the ground symbol sits between its pins
  assert.match(await page.locator('#hint').innerText(), /shorted/);
});

await check('a move that joins pins says so', desktop, async (page) => {
  await page.selectOption('#examples', 'divider');
  await click(page, [5, 0]);
  await page.focus('#canvas');
  for (let k = 0; k < 7; k++) await page.keyboard.press('ArrowRight');
  assert.match(await page.locator('#hint').innerText(), /changed which pins are connected/);
});

await check('undo during a run of moves neither hides a short nor keeps it', desktop, async (page) => {
  await page.selectOption('#examples', 'divider');
  const before = await elements(page);
  await click(page, [5, 0]);
  await page.focus('#canvas');
  for (let k = 0; k < 8; k++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Control+z'); // back to the step that joins pins
  assert.notDeepEqual(await elements(page), before);
  assert.match(await page.locator('#hint').innerText(), /changed which pins are connected/);
  // Undo clears the selection, and R1 now lies over other wiring, so select it directly.
  await page.evaluate(() => { const { editor } = window.circuitLab; editor.select({ kind: 'part', index: editor.schematic.parts.findIndex((p) => p.name === 'R1') }); });
  await page.focus('#canvas');
  for (let k = 0; k < 3; k++) await page.keyboard.press('ArrowRight');
  assert.deepEqual(await elements(page), before);
});

await check('a resistor placed on a wire goes into the circuit in series', desktop, async (page) => {
  await drawDivider(page);
  await tool(page, 'R'); await click(page, [5, 6]); // across the bottom wire
  await run(page, 'dc');
  assert.match(await resultsText(page), /out\s+6 V/);
  assert.doesNotMatch(await page.locator('#message').innerText(), /shorted/);
});

await check('opening a shared link keeps the previous drawing one Undo away', desktop, async (page) => {
  await page.selectOption('#examples', 'divider');
  const link = await page.evaluate(() => `${location.origin}${location.pathname}#c=${btoa(JSON.stringify({ parts: [], wires: [] }))}`);
  await page.selectOption('#examples', 'bridge');
  const mine = await elements(page).catch(() => []);
  await page.goto('about:blank');
  await page.goto(link);
  await page.waitForFunction(() => window.circuitLab && window.circuitLab.editor.schematic.parts.length === 0);
  await page.click('#undo');
  assert.deepEqual(await elements(page), mine);
});

await check('a bad link says so and leaves the saved drawing alone', desktop, async (page) => {
  await page.selectOption('#examples', 'bridge');
  const mine = await elements(page);
  await page.goto('about:blank');
  await page.goto(`${base}#c=garbage`);
  await page.waitForFunction(() => window.circuitLab);
  assert.match(await page.locator('#message').innerText(), /link could not be read/);
  assert.deepEqual(await elements(page), mine);
});

await browser.close();
server.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
