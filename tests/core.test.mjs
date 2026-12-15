import test from 'node:test';
import assert from 'node:assert/strict';
import { makeScenario } from '../js/core/scenario.js';
import { Sim } from '../js/core/engine.js';
import { solveSheet, checkSheet, FIELDS } from '../js/core/killsheet.js';
import { capacity, annCapacity } from '../js/core/geometry.js';
import { runKill } from './autopilot.mjs';

const run = (sim, sec) => { for (let i = 0; i < sec / sim.dt; i++) sim.step(); };

function shutInWell(sim, gain = 8) {
  sim.cmd('hcr', false); sim.cmd('chokeIso', { id: 'A', open: true }); sim.cmd('choke', { id: 'A', set: 0 });
  for (let i = 0; i < 3600 / sim.dt && sim.last.pitGain < gain; i++) sim.step();
  sim.cmd('rotary', false); sim.cmd('pickUp'); sim.cmd('pump', { on: false });
  run(15);
  sim.cmd('bop', { el: 'upr', close: true }); run(10);
  sim.cmd('hcr', true);
}

test('capacity formulas', () => {
  assert.equal(capacity(4.276).toFixed(5), '0.01776');
  assert.equal(annCapacity(8.5, 5).toFixed(4), '0.0459');
});

test('kill sheet matches hand calculation', () => {
  const sc = makeScenario({ seed: 42 });
  const kick = { sidpp: 520, sicp: 780, gain: 15 };
  const { values: v } = solveSheet(sc, kick);
  const tvd = sc.well.td, omw = sc.mud.rho;
  assert.equal(v.kmw, Math.ceil((omw + 520 / (0.052 * tvd)) * 10 - 1e-9) / 10);
  assert.equal(v.icp, sc.scr[0].psi + 520);
  assert.equal(v.fcp, Math.round(sc.scr[0].psi * v.kmw / omw));
  const strVol = 0.01776 * 0; // placeholder to keep linter quiet
  assert.ok(v.stkBit > 1000 && v.stkBit < 2500, 'surface to bit strokes plausible');
  assert.ok(v.newMaasp < v.maasp, 'MAASP drops with kill mud');
  void strVol;
});

test('checker flags wrong entries and follow-through', () => {
  const sc = makeScenario({ seed: 42 });
  const kick = { sidpp: 520, sicp: 780, gain: 15 };
  const { values: v } = solveSheet(sc, kick);
  const entries = { ...v, strVol: v.strVol + 10 };
  entries.stkBit = Math.round(entries.strVol / sc.pumpOutput);
  const res = checkSheet(sc, kick, entries);
  assert.equal(res.dpVol.ok, true);
  assert.equal(res.strVol.ok, false);
  assert.equal(res.stkBit.ok, false);
  assert.equal(res.stkBit.followsOwn, true);
  assert.equal(Object.keys(res).length, FIELDS.length);
});

test('WBM shut-in stabilises at the true SIDPP, then rises with migration', () => {
  const sc = makeScenario({ seed: 1234, lineupCheck: false });
  const sim = new Sim(sc);
  shutInWell(sim);
  run(sim, 420);
  const expected = sc.pform - Math.round(0.052 * sc.mud.rho * sc.well.td);
  assert.ok(Math.abs(sim.last.spp - expected) < 12, `SIDPP ${sim.last.spp} vs ${expected}`);
  assert.ok(sim.last.cp > sim.last.spp, 'SICP above SIDPP for gas kick');
  const before = sim.last.cp;
  run(sim, 900);
  assert.ok(sim.last.cp > before + 5, 'pressure rises as gas migrates');
});

test('OBM: smaller pit gain and no migration rise', () => {
  const mk = (mud) => { const s = new Sim(makeScenario({ seed: 1234, lineupCheck: false, mudType: mud })); return s; };
  const w = mk('WBM'), o = mk('OBM');
  const tKick = w.s.kickStart + 240;
  run(w, tKick); run(o, tKick);
  assert.ok(o.last.pitGain < w.last.pitGain * 0.8, `OBM gain ${o.last.pitGain} vs WBM ${w.last.pitGain}`);
  shutInWell(o, 0); run(o, 600);
  const cp1 = o.last.cp; run(o, 900);
  assert.ok(Math.abs(o.last.cp - cp1) < 8, 'dissolved gas does not migrate');
});

test('float valve: SIDPP reads zero until float is bumped', () => {
  const sc = makeScenario({ seed: 1234, lineupCheck: false, floatValve: true });
  const sim = new Sim(sc);
  shutInWell(sim);
  run(sim, 420);
  assert.equal(Math.round(sim.last.spp), 0);
  const cpBefore = sim.last.cp;
  sim.cmd('pump', { on: true }); sim.cmd('pumpRate', { set: 3 });
  let opened = false;
  for (let i = 0; i < 120 / sim.dt; i++) { sim.step(); if (!sim.float.closed) { opened = true; break; } }
  assert.ok(opened, 'float opens');
  run(sim, 4);
  sim.cmd('pump', { on: false }); run(sim, 10);
  const over = sim.last.cp - cpBefore;
  const sidpp = sim.last.spp - over;
  const expected = sc.pform - Math.round(0.052 * sc.mud.rho * sc.well.td);
  assert.ok(Math.abs(sidpp - expected) < 25, `bumped SIDPP ${sidpp.toFixed(0)} vs ${expected}`);
});

test("Wait & Weight kill keeps BHP near formation pressure and kills the well", () => {
  const sc = makeScenario({ seed: 1234, lineupCheck: false, weightUpMin: 30 });
  const r = runKill(sc, { method: 'ww' });
  assert.ok(r.status.killed, 'well killed');
  // The scripted operator watches drill pipe pressure only (with its ~5 s delay), so it lags briefly when gas
  // reaches the choke. -120 psi bounds that transient; anything worse means the physics or the method broke.
  assert.ok(r.stats.minMargin > -120, `min margin ${r.stats.minMargin}`);
  assert.ok(r.sim.last.spp < 40 && r.sim.last.cp < 50, 'pressures bled to near zero');
});

test("Driller's Method kills the well", () => {
  const sc = makeScenario({ seed: 1234, lineupCheck: false, weightUpMin: 20 });
  const r = runKill(sc, { method: 'drillers' });
  assert.ok(r.status.killed, 'well killed');
  assert.ok(r.stats.minMargin > -100, `min margin ${r.stats.minMargin}`);
});

test('tripping: hole takes less than calculated fill when swabbing', () => {
  const sc = makeScenario({ seed: 555, mode: 'tripping', lineupCheck: false });
  const sim = new Sim(sc);
  run(sim, 900);
  const actualFill = -sim.last.tripTankDelta;
  assert.ok(sim.trip.expectedFill - actualFill > 3, `expected ${sim.trip.expectedFill} actual ${actualFill}`);
});

test('MAASP coaching triggers only with gas below the shoe', async () => {
  const { maaspCheck } = await import('../js/core/procedure.js');
  const base = { maasp: 1000, shoe: 5000, sealed: true };
  assert.equal(maaspCheck({ ...base, cp: 850, gasTop: 8000 }).show, false);          // 85 %: fine
  assert.deepEqual(maaspCheck({ ...base, cp: 920, gasTop: 8000 }).level, 1);           // 92 %: warn
  assert.equal(maaspCheck({ ...base, cp: 920, gasTop: 8000, shown: 1 }).show, false);  // already shown
  assert.equal(maaspCheck({ ...base, cp: 1010, gasTop: 8000, shown: 1 }).show, true);  // now above MAASP
  assert.equal(maaspCheck({ ...base, cp: 1200, gasTop: 4000 }).show, false);           // gas above shoe: no warning
  assert.equal(maaspCheck({ ...base, cp: 1200, gasTop: null }).show, false);           // no free gas
  assert.equal(maaspCheck({ ...base, cp: 950, gasTop: 8000, sealed: false }).show, false);
  assert.equal(maaspCheck({ ...base, cp: 700, gasTop: 8000 }).reset, true);            // below 80 %: re-arm
});

test('secondary influx coaching fires once and re-arms after a quiet spell', async () => {
  const { influxCheck } = await import('../js/core/procedure.js');
  let st;
  let r = influxCheck({ killing: false, sealed: true, qinf: 0.5, t: 0 });
  assert.equal(r.show, false, 'not before the kill starts');
  r = influxCheck({ killing: true, sealed: true, qinf: 0.02, t: 10 }); st = r.state; assert.equal(r.show, false);
  r = influxCheck({ killing: true, sealed: true, qinf: 0.2, t: 20, state: st }); st = r.state; assert.equal(r.show, true);
  r = influxCheck({ killing: true, sealed: true, qinf: 0.3, t: 25, state: st }); st = r.state; assert.equal(r.show, false, 'no repeat while feeding');
  r = influxCheck({ killing: true, sealed: true, qinf: 0, t: 30, state: st }); st = r.state;
  r = influxCheck({ killing: true, sealed: true, qinf: 0.1, t: 60, state: st }); st = r.state; assert.equal(r.show, false, 'small ripple below the alert level');
  r = influxCheck({ killing: true, sealed: true, qinf: 0.2, t: 100, state: st }); st = r.state; assert.equal(r.show, false, 'still within quiet window');
  r = influxCheck({ killing: true, sealed: true, qinf: 0, t: 110, state: st }); st = r.state;
  r = influxCheck({ killing: true, sealed: true, qinf: 0, t: 240, state: st }); st = r.state;
  r = influxCheck({ killing: true, sealed: true, qinf: 0.2, t: 250, state: st }); assert.equal(r.show, true, 're-armed after 2 min quiet');
});

test('gas entering after the kill starts is tracked as secondary influx', () => {
  const sc = makeScenario({ seed: 1234, lineupCheck: false });
  const sim = new Sim(sc);
  shutInWell(sim); run(sim, 300);
  const nsBefore = sim.ann.reduce((a, x) => a + (x.ns || 0), 0);
  assert.equal(nsBefore, 0, 'no secondary gas before the kill');
  // start the kill with the choke wide open: BHP drops and new gas enters
  sim.cmd('choke', { set: 100 }); sim.cmd('pump', { on: true }); sim.cmd('pumpRate', { set: 30 });
  run(sim, 600);
  const ns = sim.ann.reduce((a, x) => a + (x.ns || 0), 0);
  const n = sim.ann.reduce((a, x) => a + (x.k === 'G' ? x.n : 0), 0);
  assert.ok(sim.counters.influxAfterSeal > 0.5, 'new influx entered');
  assert.ok(ns > 0 && ns <= n + 1e-9, `secondary moles ${ns} within total ${n}`);
});

test('flow check: static well passes after 15 min, flowing well fails', async () => {
  const { flowCheckStep, FLOWCHECK_SEC } = await import('../js/core/procedure.js');
  const run = (flowAt) => { let s = null; for (let t = 0; t <= FLOWCHECK_SEC + 5; t += 1) { s = flowCheckStep({ ready: true, open: true, flow: flowAt(t), t, state: s }); if (s.result) return s; } return s; };
  assert.equal(run(() => 0).result, 'static');
  assert.equal(run((t) => (t > 100 ? 0.3 : 0)).result, 'flowing');
  assert.equal(run((t) => (t % 50 < 5 ? 0.3 : 0)).result, 'static', 'short blips are not a flow');
  assert.equal(flowCheckStep({ ready: true, open: false, flow: 0, t: 10, state: { t0: 0, flowSince: null, result: null } }), null, 'closing the well resets');
});

test("after a Driller's kill the open well is static (real flow check)", async () => {
  const { flowCheckStep } = await import('../js/core/procedure.js');
  const sc = makeScenario({ seed: 1234, lineupCheck: false, weightUpMin: 20 });
  const { sim } = runKill(sc, { method: 'drillers' });
  sim.cmd('choke', { set: 100 }); sim.cmd('bop', { el: 'upr', close: false });
  let s = null;
  for (let i = 0; i < 960 / sim.dt && !s?.result; i++) { sim.step(); s = flowCheckStep({ ready: true, open: true, flow: Math.max(0, sim.last.flowOut), t: sim.t, state: s }); }
  assert.equal(s?.result, 'static', `flow out ${sim.last.flowOut}`);
});

test("Driller's 2nd circulation: kill mud fills the whole annulus by one cycle (no smearing)", () => {
  // seed 4242 leaves many small secondary bubbles in the hole, which used to overflow the slice list
  const sc = makeScenario({ seed: 4242, lineupCheck: false });
  const r = runKill(sc, { method: 'drillers' });
  const kmw = r.sheet.values.kmw;
  const light = r.sim.ann.filter((x) => x.k === 'L' && x.rho < kmw - 0.05).reduce((a, x) => a + x.v, 0);
  assert.ok(light < 1, `${light.toFixed(1)} bbl of lighter mud still in the annulus after 1 cycle + 200 stk`);
});

test('1 cycle strokes = surface-to-bit + bottoms-up', () => {
  for (const seed of [1, 42, 77, 4242]) {
    const sc = makeScenario({ seed });
    const { values: v } = solveSheet(sc, { sidpp: 500, sicp: 700, gain: 10 });
    assert.equal(v.stkTotal, v.stkBit + v.stkBu, `seed ${seed}`);
  }
});

test('fully open choke: small loss at kill rate, unchanged trim below 85 %', () => {
  const sc = makeScenario({ seed: 1234, lineupCheck: false });
  const sim = new Sim(sc);
  const c = { pos: 100, factor: 1 };
  const loss = (q, rho, pos) => rho * (q / sim.chokeG({ ...c, pos })) ** 2;
  const full = loss(3.57, 12.1, 100);
  assert.ok(full > 8 && full < 25, `full-open loss ${full.toFixed(1)} psi`);
  assert.ok(Math.abs(sim.chokeG({ ...c, pos: 60 }) - 1.66 * 0.6 ** 1.5) < 1e-9, 'mid-range trim unchanged');
});

test('choke change: casing pressure answers first, drill pipe pressure after the gauge lag', () => {
  // circulate through the choke with the BOP closed and no kick
  const sc = makeScenario({ seed: 1234, lineupCheck: false });
  sc.kickStart = 1e9;
  const sim = new Sim(sc);
  sim.cmd('rotary', false); sim.cmd('pickUp');
  sim.cmd('chokeIso', { id: 'A', open: true }); sim.cmd('choke', { id: 'A', set: 30 });
  sim.cmd('bop', { el: 'upr', close: true }); run(sim, 10); sim.cmd('hcr', true);
  sim.cmd('pumpRate', { set: sc.scr[0].spm }); run(sim, 900);
  const cp0 = sim.last.cp, dp0 = sim.last.spp, lag = sim.dpLag();
  assert.ok(lag > 6 && lag < 15, `lag ${lag} s`);
  sim.cmd('choke', { set: 27 });
  run(sim, 3);
  assert.ok(sim.last.cp - cp0 >= 3, `CP up within 3 s (${(sim.last.cp - cp0).toFixed(1)})`);
  assert.ok(Math.abs(sim.last.spp - dp0) < 1, 'DP unchanged within 3 s');
  run(sim, lag + 10);
  assert.ok(sim.last.spp - dp0 >= 3, `DP follows after the lag (${(sim.last.spp - dp0).toFixed(1)})`);
});

test("after the 1st circulation, shut-in pressures return to the original SIDPP", () => {
  for (const [seed, mud] of [[1234, 'WBM'], [4242, 'OBM']]) {
    const sc = makeScenario({ seed, lineupCheck: false, mudType: mud });
    const { sim } = runKill(sc, { method: 'drillers', stopAfter: 'circ1' });
    run(sim, 300);
    const trueSidpp = sc.pform - 0.052 * sc.mud.rho * sc.well.td;
    assert.ok(Math.abs(sim.last.spp - trueSidpp) <= 20, `${seed} ${mud}: SIDPP ${sim.last.spp.toFixed(0)} vs ${trueSidpp.toFixed(0)}`);
    assert.ok(Math.abs(sim.last.cp - sim.last.spp) <= 20, `${seed} ${mud}: SICP ${sim.last.cp.toFixed(0)} vs SIDPP ${sim.last.spp.toFixed(0)}`);
  }
});

test('flow paddle reads 40-50 % at drilling rate; pit falls while gas is vented at the choke', () => {
  const sc = makeScenario({ seed: 1234, lineupCheck: false });
  const sim = new Sim(sc);
  run(sim, 60);
  assert.ok(sim.last.paddle >= 38 && sim.last.paddle <= 52, `paddle ${sim.last.paddle.toFixed(0)} %`);
  let venting = 0, pitStart = null, pitEnd = null;
  runKill(makeScenario({ seed: 1234, lineupCheck: false }), {
    method: 'drillers', stopAfter: 'circ1',
    onStep: (s) => { if (s.ann[s.ann.length - 1].k === 'G' || (s.last.alphaTop ?? 0) > 0.5) { venting++; pitStart ??= s.last.pitGain; pitEnd = s.last.pitGain; } },
  });
  assert.ok(venting > 0, 'gas reached the choke');
  assert.ok(pitEnd < pitStart - 10, `pit fell while venting: ${pitStart.toFixed(1)} -> ${pitEnd.toFixed(1)} bbl`);
});
