// Background rig sounds, synthesised with Web Audio (no audio files, works offline).
// - choke: flow noise through the choke; mud gives a low hiss, gas a louder, sharper hiss
// - choke actuator: a short motor whine while the choke is moving
// - pump: a soft knock per stroke
// Off by default; the choice is remembered on this device.

const KEY = 'wcsim.sound';

export function soundPref() {
  try { return localStorage.getItem(KEY) === 'on'; } catch { return false; }
}
function savePref(on) {
  try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* ignore */ }
}

export function createSound() {
  let ctx = null, on = false, nodes = null;
  let lastPos = null, motorUntil = 0, pumpPhase = 0, lastT = 0;

  function build() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    const master = ctx.createGain(); master.gain.value = 0.6; master.connect(ctx.destination);
    // 2 s of white noise, looped
    const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const noise = (freq, q) => {
      const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
      const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
      const g = ctx.createGain(); g.gain.value = 0;
      src.connect(f); f.connect(g); g.connect(master); src.start();
      return { f, g };
    };
    const mud = noise(420, 0.7);
    const gas = noise(2600, 0.9);
    // choke actuator motor
    const osc = ctx.createOscillator(); osc.type = 'sawtooth'; osc.frequency.value = 140;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 600;
    const mg = ctx.createGain(); mg.gain.value = 0;
    osc.connect(lp); lp.connect(mg); mg.connect(master); osc.start();
    nodes = { master, mud, gas, motor: { osc, g: mg } };
    return true;
  }

  function knock(vol) {
    const t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(70, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.12);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    o.connect(g); g.connect(nodes.master); o.start(t); o.stop(t + 0.2);
  }

  const ramp = (param, v) => param.setTargetAtTime(v, ctx.currentTime, 0.08);

  return {
    get on() { return on; },
    /** Turn on or off. Call from a click so the browser allows audio. */
    set(v) {
      on = !!v; savePref(on);
      if (on && !ctx && !build()) { on = false; return false; }
      if (ctx) { if (on) ctx.resume(); else ctx.suspend(); }
      return on;
    },
    /**
     * Called every UI frame.
     * s = { flowing, liquidBpm, gasFrac, dp, chokePos, spm, rate, paused }
     */
    update(s) {
      if (!on || !ctx || !nodes) return;
      const now = performance.now();
      const dtReal = lastT ? Math.min(0.25, (now - lastT) / 1000) : 0; lastT = now;
      if (s.paused) { ramp(nodes.mud.g.gain, 0); ramp(nodes.gas.g.gain, 0); ramp(nodes.motor.g.gain, 0); return; }
      // choke flow noise: louder with flow and with pressure drop across the choke
      const intensity = s.flowing ? Math.min(1, Math.sqrt(Math.max(0, s.dp) / 900) * Math.min(1, (s.liquidBpm + 6 * s.gasFrac) / 5)) : 0;
      const gasFrac = Math.max(0, Math.min(1, s.gasFrac));
      ramp(nodes.mud.g.gain, 0.35 * intensity * (1 - gasFrac));
      ramp(nodes.gas.g.gain, 0.5 * intensity * Math.max(gasFrac, 0.05 * intensity));
      ramp(nodes.mud.f.frequency, 300 + 500 * intensity);
      ramp(nodes.gas.f.frequency, 2000 + 1800 * gasFrac);
      // actuator: whine while the choke position is changing
      if (lastPos !== null && Math.abs(s.chokePos - lastPos) > 0.01) motorUntil = now + 150;
      lastPos = s.chokePos;
      ramp(nodes.motor.g.gain, now < motorUntil ? 0.06 : 0);
      ramp(nodes.motor.osc.frequency, 120 + 0.6 * s.chokePos);
      // pump: one soft knock per stroke (real time, so it does not machine-gun at high sim speed)
      if (s.spm > 1) {
        pumpPhase += dtReal * (s.spm / 60) * Math.min(s.rate, 1);
        if (pumpPhase >= 1) { pumpPhase %= 1; knock(0.12); }
      }
    },
    close() { try { ctx?.close(); } catch { /* ignore */ } ctx = null; nodes = null; },
  };
}
