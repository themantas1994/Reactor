// Plant sound, all synthesised in WebAudio. Silent (and harmless) where AudioContext is missing.
// Continuous voices are built once in unlock(); update() only moves gains and pitches.

const num = (x, d = 0) => (Number.isFinite(x) ? x : d);
const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
const BANKS = ['SA', 'SB', 'CA', 'CB', 'CC', 'CD'];

export class Audio {
  constructor() {
    this.ac = null;
    this.volume = 0.6;
    this._muted = false;
    this.srClicks = true;
    this._last = null; // previous plant values, for edge detection
    this._acc = 0;
    this._pop = 0;
  }

  get muted() { return this._muted; }
  set muted(m) { this._muted = !!m; this._master(); }
  setVolume(v) { this.volume = clamp(num(v, this.volume)); this._master(); }
  _master() { if (this.ac) this.master.gain.setTargetAtTime(this._muted ? 0 : this.volume, this.ac.currentTime, 0.03); }

  /** Call from a user gesture: creates (or resumes) the context. */
  unlock() {
    try {
      if (!this.ac) {
        const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
        if (!AC) return false;
        this.ac = new AC();
        this._build();
      }
      if (this.ac.state === 'suspended') this.ac.resume()?.catch?.(() => {});
      return true;
    } catch {
      this.ac = null;
      return false;
    }
  }
  resume() { return this.unlock(); }

  _build() {
    const ac = this.ac;
    this.master = ac.createGain();
    this.master.gain.value = this._muted ? 0 : this.volume;
    const comp = ac.createDynamicsCompressor();
    this.master.connect(comp).connect(ac.destination);
    // two seconds of white noise shared by every noise voice
    this.noise = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    this.v = {
      vent: this._noiseVoice('lowpass', 240, 0.4),
      ventHum: this._toneVoice([60, 120], 'sine'),
      turb: this._toneVoice([30, 60, 91], 'sawtooth', 900),
      turbAir: this._noiseVoice('bandpass', 800, 2),
      rcp1: this._toneVoice([46, 93], 'triangle', 300),
      rcp2: this._toneVoice([47.3, 95], 'triangle', 300),
      steam: this._noiseVoice('bandpass', 1900, 0.6),
      dg: this._toneVoice([15, 30, 45], 'square', 260),
      dgNoise: this._noiseVoice('lowpass', 500, 1),
      horn: this._toneVoice([466, 470], 'square', 2200),
      chime: this._toneVoice([880], 'sine'),
      klaxon: this._toneVoice([311, 370], 'sawtooth', 1500),
    };
  }

  _toneVoice(freqs, type, cutoff) {
    const ac = this.ac, gain = ac.createGain();
    gain.gain.value = 0;
    let input = gain;
    if (cutoff) { input = ac.createBiquadFilter(); input.type = 'lowpass'; input.frequency.value = cutoff; input.connect(gain); }
    const osc = freqs.map((f) => { const o = ac.createOscillator(); o.type = type; o.frequency.value = f; o.connect(input); o.start(); return o; });
    gain.connect(this.master);
    return { gain, osc, base: freqs };
  }
  _noiseVoice(type, freq, q) {
    const ac = this.ac, src = ac.createBufferSource(), filter = ac.createBiquadFilter(), gain = ac.createGain();
    src.buffer = this.noise; src.loop = true;
    filter.type = type; filter.frequency.value = freq; filter.Q.value = q;
    gain.gain.value = 0;
    src.connect(filter).connect(gain).connect(this.master);
    src.start(0, Math.random());
    return { gain, filter };
  }

  _set(name, level, pitch) {
    const v = this.v[name], now = this.ac.currentTime;
    v.gain.gain.setTargetAtTime(level, now, 0.08);
    if (pitch !== undefined && v.osc) v.osc.forEach((o, i) => o.frequency.setTargetAtTime(Math.max(1, (v.base[i] / v.base[0]) * pitch), now, 0.15));
    else if (pitch !== undefined) v.filter.frequency.setTargetAtTime(Math.max(20, pitch), now, 0.15);
  }

  /** update(sim, dtReal); the arguments are also accepted the other way round. */
  update(sim, dtReal) {
    if (typeof sim === 'number') [sim, dtReal] = [dtReal, sim];
    if (!this.ac || !sim?.tags) return;
    const t = sim.tags, ac = this.ac, dt = clamp(num(dtReal, 0.016), 0, 0.25);
    const g = (k) => num(t[k]);

    this._set('vent', sim.dark ? 0.03 : 0.1);
    this._set('ventHum', sim.dark ? 0 : 0.012);

    const rpm = g('turb.rpm'), spin = clamp(rpm / 1500);
    this._set('turb', rpm > 3 ? 0.012 + 0.035 * spin : 0, Math.max(4, rpm / 60));
    this._set('turbAir', 0.05 * spin * spin, 200 + rpm * 0.7);

    for (const k of [1, 2]) {
      const f = clamp(Math.max(Math.abs(g(`loop${k}.flow`)), Math.abs(g(`loop${k + 2}.flow`))) / 5800); // one voice for two pumps
      // natural circulation is silent: only a running pump rumbles
      const on = t[`RCP${k}.st`] === undefined ? f > 0.2 : t[`RCP${k}.st`] === 1 || t[`RCP${k + 2}.st`] === 1;
      this._set('rcp' + k, on ? 0.05 + 0.07 * f : 0, 20 + 28 * f + (k - 1) * 0.8);
    }

    const porv = (t['PORV1.st'] === 1 && t['PBLK1.st'] !== 0) || (t['PORV2.st'] === 1 && t['PBLK2.st'] !== 0);
    const relief = Math.max(porv ? 0.6 : 0, ...[1, 2, 3, 4].map((k) => g(`ARV${k}.out`) / 100), g('dump.pos') / 140,
      clamp(([1, 2, 3, 4].reduce((a, k) => a + g('j.MSSV' + k), 0) + g('j.PSV')) / 100));
    this._set('steam', 0.22 * clamp(relief), 1200 + 1400 * clamp(relief));

    const dgRpm = Math.max(g('dga.rpm'), g('dgb.rpm')), dg = clamp(dgRpm / 900);
    const chug = 0.75 + 0.25 * Math.sin(ac.currentTime * 47);
    this._set('dg', dgRpm > 30 ? 0.09 * dg * chug : 0, Math.max(3, dgRpm / 60));
    this._set('dgNoise', 0.06 * dg * chug, 250 + 400 * dg);

    // annunciator horn (new alarm) and reset chime (cleared alarm)
    let fresh = 0, cleared = 0;
    for (const id in sim.alarms) { const s = sim.alarms[id]; if (s === 1) fresh++; else if (s === 3) cleared++; }
    const horn = fresh > 0 && t['alm.horn'] !== 0;
    this._set('horn', horn && ac.currentTime % 0.5 < 0.32 ? 0.07 : 0);
    const chimePhase = ac.currentTime % 2.5;
    this._set('chime', !horn && cleared && chimePhase < 0.5 ? 0.06 * (1 - chimePhase / 0.5) : 0);

    const trip = g('rps.trip') === 1;
    const rods = BANKS.map((b) => g('bank.' + b));
    const bks = Object.keys(t).filter((k) => /^(BK_\w+|gen)\.(st|bk)$/.test(k)).map((k) => t[k]).join();
    const last = this._last;
    if (last) {
      if (trip && !last.trip) this._klaxonUntil = ac.currentTime + 4;
      if (bks !== last.bks) this.click('breaker');
      let moved = 0;
      for (let i = 0; i < rods.length; i++) moved += Math.abs(rods[i] - last.rods[i]);
      this._acc = Math.min(3, this._acc + moved);
      if (this._acc >= 1 && !trip && ac.currentTime - num(this._stepAt) > 0.09) { this.click('rod'); this._stepAt = ac.currentTime; this._acc -= 1; }
      if (trip) this._acc = 0;
    }
    this._last = { trip, rods, bks };
    const k = ac.currentTime < num(this._klaxonUntil);
    this._set('klaxon', k ? 0.11 : 0, k ? 311 + 110 * (ac.currentTime % 0.6 < 0.3 ? 1 : 0) : undefined);

    // source-range audio count rate: Poisson clicks at cps/10, capped at 30 per second
    const cps = g('nis.sr');
    if (this.srClicks && cps > 0) {
      const rate = Math.min(30, cps / 10);
      // draw the arrival times inside the coming frame so the clicks do not bunch on frame edges
      let at = -Math.log(1 - Math.random()) / rate;
      for (let n = 0; at < dt && n < 8; n++) { this._burst(at, 0.004, 3200, 4, 0.22); at += -Math.log(1 - Math.random()) / rate; }
    }
  }

  // one-shot filtered noise; nodes are collected after they stop
  _burst(delay, dur, freq, q, level) {
    const ac = this.ac, at = ac.currentTime + delay;
    const src = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    src.buffer = this.noise;
    f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    g.gain.setValueAtTime(level, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(at, Math.random() * 1.5);
    src.stop(at + dur + 0.01);
  }
  _thud(freq, dur, level) {
    const ac = this.ac, at = ac.currentTime, o = ac.createOscillator(), g = ac.createGain();
    o.frequency.setValueAtTime(freq, at);
    o.frequency.exponentialRampToValueAtTime(freq / 2, at + dur);
    g.gain.setValueAtTime(level, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(g).connect(this.master);
    o.start(at); o.stop(at + dur + 0.01);
  }

  /** kind: 'switch' | 'button' | 'knob' | 'breaker' | 'rod' */
  click(kind) {
    if (!this.ac || this._muted) return;
    try {
      if (kind === 'breaker') { this._thud(110, 0.18, 0.5); this._burst(0, 0.07, 700, 1, 0.5); }
      else if (kind === 'rod') { this._thud(190, 0.05, 0.18); this._burst(0, 0.02, 1400, 3, 0.25); }
      else if (kind === 'knob') this._burst(0, 0.012, 2600, 6, 0.3);
      else if (kind === 'button') { this._burst(0, 0.02, 1500, 2, 0.45); this._burst(0.06, 0.012, 2200, 3, 0.2); }
      else { this._burst(0, 0.03, 1100, 2, 0.6); this._thud(240, 0.04, 0.15); }
    } catch { /* a sound is never worth an exception */ }
  }
}
