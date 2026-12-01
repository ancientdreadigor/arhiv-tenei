// Audio manager. Real recordings (free licences, see CREDITS.md) are listed in audio/manifest.json and loaded lazily;
// anything without a clean recording is synthesised with Web Audio. Voiced lines (offline TTS, built by tools/voices.mjs)
// live in cases/<id>/assets/voices and are matched to subtitles by speaker and text.
export class AudioManager {
  constructor() {
    this.ctx = null; this.enabled = true; this.voices = true; this.vol = 0.8; this.amb = null;
    this.lib = {}; this.buf = {}; this.loading = {}; this.voiceMap = {}; this.voiceBase = ''; this.cur = null;
    fetch('audio/manifest.json').then(r => r.ok ? r.json() : { sounds: {} }).then(m => { this.lib = m.sounds || {}; this.libBase = 'audio/'; }).catch(() => {});
  }
  /** a case was opened: remember where its voices are and warm up the sounds it uses */
  setPack(base, audioJson) {
    this.voiceBase = `${base}/assets/voices/`; this.voiceMap = {};
    fetch(this.voiceBase + 'manifest.json').then(r => r.ok ? r.json() : {}).then(m => { this.voiceMap = m.lines || {}; }).catch(() => {});
    this.want = [...(audioJson && audioJson.sfx || []), ...(audioJson && audioJson.ambience || [])];
    if (this.ctx) this.warm();
  }
  warm() { for (const id of this.want || []) if (this.lib[id]) this.load(this.libBase + this.lib[id].file); }
  load(url) {
    if (this.buf[url] || this.loading[url] || !this.ctx) return this.loading[url] || Promise.resolve(this.buf[url]);
    this.loading[url] = fetch(url).then(r => { if (!r.ok) throw new Error(url); return r.arrayBuffer(); })
      .then(a => new Promise((res, rej) => this.ctx.decodeAudioData(a, res, rej)))
      .then(b => { this.buf[url] = b; return b; }).catch(() => null);
    return this.loading[url];
  }
  /** play a decoded recording; returns false when it is not ready yet (the caller falls back to synthesis) */
  playFile(id, { loop = false, dest, gain } = {}) {
    const e = this.lib[id]; if (!e) return false;
    const url = this.libBase + e.file, b = this.buf[url];
    if (!b) { this.load(url); return false; }
    const src = this.ctx.createBufferSource(); src.buffer = b; src.loop = loop;
    const g = this.ctx.createGain(); g.gain.value = gain ?? e.gain ?? 0.8;
    src.connect(g); g.connect(dest || this.master);
    const off = loop ? Math.random() * Math.max(0, b.duration - 1) : 0;
    src.start(this.t, off);
    if (!loop && e.max) src.stop(this.t + e.max);
    return { src, g };
  }
  /** a voiced line for a subtitle; resolves to its length in ms (0 when there is no recording or voices are off) */
  voice(line) {
    // 1.0: one voice at a time. The same line already sounding is not started again (no doubling); any other
    // line stops the one before it. this.voicesPlayed counts real starts (tests read it).
    const key = line ? (line.who || '') + '|' + line.text : '';
    if (this.cur && this.curKey === key && this.ctx && this.ctx.currentTime < this.curEnd) return Math.round((this.curEnd - this.ctx.currentTime) * 1000);
    this.stopVoice();
    if (!this.ctx || !this.enabled || !this.voices || !line || !line.text) return 0;
    const f = this.voiceMap[key]; if (!f) return 0;
    const url = this.voiceBase + f.f, b = this.buf[url];
    if (!b) { this.load(url); return 0; }
    const src = this.ctx.createBufferSource(); src.buffer = b;
    const g = this.ctx.createGain(); g.gain.value = 1; src.connect(g); g.connect(this.master); src.start();
    this.cur = src; this.curKey = key; this.curEnd = this.ctx.currentTime + b.duration;
    this.duck(true); clearTimeout(this.duckT); this.duckT = setTimeout(() => this.duck(this.speaking()), b.duration * 1000 + 60);
    this.voicesPlayed = (this.voicesPlayed || 0) + 1;
    src.onended = () => { if (this.cur === src) { this.cur = null; this.curKey = ''; } };
    return Math.round(b.duration * 1000);
  }
  /** fetch the recordings of the lines about to be shown, so they are ready in time */
  prefetchVoices(lines) { if (!this.ctx || !this.voices) return; for (const l of lines || []) { const f = this.voiceMap[(l.who || '') + '|' + l.text]; if (f) this.load(this.voiceBase + f.f); } }
  stopVoice() { if (this.cur) { try { this.cur.stop(); } catch (e) {} this.cur = null; this.curKey = ''; } this.duck(false); }
  speaking() { return !!(this.cur && this.ctx && this.ctx.currentTime < this.curEnd); }
  /** interface sounds at about a third of their level while a voice speaks */
  duck(on) { if (this.fxBus) this.fxBus.gain.setTargetAtTime(on ? 0.3 : 1, this.ctx.currentTime, 0.05); }
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain(); this.master.gain.value = this.enabled ? this.vol : 0; this.master.connect(this.ctx.destination);
      // 1.1: interface sounds go through their own bus, ducked while a voice speaks so they never cover it
      this.fxBus = this.ctx.createGain(); this.fxBus.gain.value = 1; this.fxBus.connect(this.master);
      const len = this.ctx.sampleRate * 2; this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0); let b = 0;
      for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; b = (b + 0.02 * w) / 1.02; d[i] = w * 0.5 + b * 3; }
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    this.warm();
    if (this.wantMusic) { const m = this.wantMusic; this.wantMusic = null; this.music(m); }
  }
  setEnabled(on) { this.enabled = on; if (this.master) this.master.gain.setTargetAtTime(on ? this.vol : 0, this.ctx.currentTime, 0.1); }
  get t() { return this.ctx.currentTime; }
  nz(dur, { type = 'lowpass', f = 800, q = 1, g = 0.3, a = 0.005, r = 0.1, at = 0, dest } = {}) {
    const src = this.ctx.createBufferSource(); src.buffer = this.noise; src.loop = true;
    const fl = this.ctx.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
    const gn = this.ctx.createGain(); const t0 = this.t + at;
    gn.gain.setValueAtTime(0, t0); gn.gain.linearRampToValueAtTime(g, t0 + a); gn.gain.setValueAtTime(g, t0 + Math.max(a, dur - r)); gn.gain.linearRampToValueAtTime(0, t0 + dur);
    src.connect(fl); fl.connect(gn); gn.connect(dest || this._dest || this.master); src.start(t0, Math.random()); src.stop(t0 + dur + 0.05);
    return { src, fl, gn };
  }
  tone(freq, dur, { type = 'sine', g = 0.2, a = 0.005, at = 0, decay = true, dest } = {}) {
    const o = this.ctx.createOscillator(); o.type = type; o.frequency.value = freq;
    const gn = this.ctx.createGain(); const t0 = this.t + at;
    gn.gain.setValueAtTime(0, t0); gn.gain.linearRampToValueAtTime(g, t0 + a);
    if (decay) gn.gain.exponentialRampToValueAtTime(0.0001, t0 + dur); else gn.gain.setValueAtTime(g, t0 + dur - 0.05);
    o.connect(gn); gn.connect(dest || this._dest || this.master); o.start(t0); o.stop(t0 + dur + 0.05);
  }
  sfx(name) {
    if (!this.ctx || !this.enabled) return;
    if (this.playFile(name, { dest: this.fxBus })) return;
    this._dest = this.fxBus;
    try { this.synth(name); } finally { this._dest = null; }
  }
  /** synthesised sounds; 1.1 ones are levelled to the same peak (about -18 dBFS through the master) */
  synth(name) {
    switch (name) {
      case 'sfx.level': {   // a level opens: a soft swell, a page turning, one low bell
        const n = this.nz(1.4, { type: 'bandpass', f: 400, q: 0.9, g: 0.07, a: 0.6, r: 0.7 }); n.fl.frequency.setValueAtTime(300, this.t); n.fl.frequency.exponentialRampToValueAtTime(2200, this.t + 1.2);
        [196, 294, 392].forEach((f, i) => this.tone(f, 2.2, { type: 'sine', g: 0.045 / (i + 1), a: 0.4, at: 0.5 }));
        this.nz(0.3, { type: 'highpass', f: 2600, g: 0.06, a: 0.03, r: 0.2, at: 0.9 }); break;
      }
      case 'sfx.solve': this.nz(0.06, { f: 420, g: 0.22 }); this.tone(659, 0.22, { type: 'triangle', g: 0.06, at: 0.05 }); this.tone(988, 0.36, { type: 'sine', g: 0.05, at: 0.13 }); break;
      case 'sfx.chain': [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.5, { type: 'sine', g: 0.05, at: i * 0.11 })); this.tone(262, 1.2, { type: 'triangle', g: 0.03, a: 0.2, at: 0.3 }); break;
      case 'sfx.pickup': this.nz(0.22, { type: 'bandpass', f: 1600, q: 1.2, g: 0.05, a: 0.03, r: 0.15 }); this.tone(660, 0.12, { type: 'triangle', g: 0.06 }); this.tone(990, 0.16, { type: 'triangle', g: 0.045, at: 0.07 }); break;
      case 'sfx.box': this.synth('sfx.creak'); this.nz(0.1, { f: 260, g: 0.3, at: 0.5 }); this.tone(150, 0.14, { g: 0.08, at: 0.5 }); break;
      case 'sfx.move': { const n = this.nz(0.42, { type: 'bandpass', f: 500, q: 1.2, g: 0.05, a: 0.15, r: 0.22 }); n.fl.frequency.setValueAtTime(380, this.t); n.fl.frequency.exponentialRampToValueAtTime(1200, this.t + 0.38); this.nz(0.08, { f: 220, g: 0.12, at: 0.3 }); break; }
      case 'sfx.fab': this.nz(0.12, { type: 'bandpass', f: 1400, q: 2, g: 0.05, a: 0.02, r: 0.08 }); this.tone(520, 0.08, { type: 'triangle', g: 0.03, at: 0.02 }); break;
      case 'sfx.knock': for (let i = 0; i < 3; i++) { this.nz(0.08, { f: 300, g: 0.6, at: i * 0.28, r: 0.06 }); this.tone(110, 0.12, { g: 0.35, at: i * 0.28 }); } break;
      case 'sfx.steps': for (let i = 0; i < 8; i++) { this.nz(0.09, { f: 220 + Math.random() * 60, g: 0.35 * (1 - i / 10), at: i * 0.42, r: 0.07 }); } break;
      case 'sfx.tinbell': [2350, 3170, 4420, 5230].forEach((f, k) => { this.tone(f * (1 + Math.random() * 0.01), 0.45, { type: k ? 'sine' : 'square', g: 0.06 / (k + 1) }); this.tone(f * 1.01, 0.4, { g: 0.03, at: 0.18 }); }); break;
      case 'sfx.drawer': this.nz(0.5, { type: 'bandpass', f: 900, q: 3, g: 0.25, a: 0.05, r: 0.2 }); this.nz(0.12, { f: 200, g: 0.4, at: 0.48 }); break;
      case 'sfx.paper': this.nz(0.35, { type: 'highpass', f: 2500, g: 0.12, a: 0.03, r: 0.2 }); break;
      case 'sfx.mouse': for (let i = 0; i < 5; i++) this.nz(0.04, { type: 'highpass', f: 4000, g: 0.08, at: i * 0.12 + Math.random() * 0.05 }); break;
      case 'sfx.billiard': this.tone(1900, 0.06, { g: 0.2 }); this.tone(2600, 0.04, { g: 0.08 }); break;
      case 'sfx.breath': this.nz(1.6, { f: 500, g: 0.12, a: 0.7, r: 0.8 }); this.nz(1.6, { f: 450, g: 0.1, a: 0.7, r: 0.8, at: 1.9 }); break;
      case 'sfx.bell': for (let i = 0; i < 3; i++) [196, 392 * 1.19, 587, 784 * 1.05].forEach((f, k) => this.tone(f, 4.5, { g: 0.12 / (k + 1), at: i * 2.2 })); break;
      case 'sfx.organ': {
        const mel = [392, 440, 494, 523, 494, 440, 392, 330, 349, 392, 440, 392, 349, 330, 294, 330];
        mel.forEach((f, i) => { this.tone(f, 0.42, { type: 'square', g: 0.035, at: i * 0.45, decay: false }); this.tone(f / 2, 0.42, { type: 'triangle', g: 0.03, at: i * 0.45, decay: false }); });
        break;
      }
      case 'sfx.rustle': for (let i = 0; i < 4; i++) this.nz(0.18, { type: 'bandpass', f: 1800 + Math.random() * 1500, q: 1.2, g: 0.12, at: i * 0.12, r: 0.1 }); break;
      case 'sfx.locked': for (let i = 0; i < 3; i++) { this.tone(900 + i * 40, 0.05, { type: 'square', g: 0.05, at: i * 0.09 }); this.nz(0.05, { type: 'bandpass', f: 2500, g: 0.15, at: i * 0.09 }); } break;
      case 'sfx.unlock': this.tone(1400, 0.05, { type: 'square', g: 0.06 }); this.nz(0.06, { type: 'bandpass', f: 3000, g: 0.2, at: 0.08 }); this.tone(700, 0.08, { type: 'triangle', g: 0.08, at: 0.1 }); break;
      case 'sfx.creak': { const o = this.ctx.createOscillator(), gn = this.ctx.createGain(); o.type = 'sawtooth'; o.frequency.setValueAtTime(180, this.t); o.frequency.linearRampToValueAtTime(320, this.t + 0.5);
        gn.gain.setValueAtTime(0.0001, this.t); gn.gain.linearRampToValueAtTime(0.04, this.t + 0.05); gn.gain.linearRampToValueAtTime(0, this.t + 0.55); o.connect(gn); gn.connect(this._dest || this.master); o.start(); o.stop(this.t + 0.6); break; }
      case 'sfx.match': this.nz(0.12, { type: 'highpass', f: 2500, g: 0.3 }); this.nz(0.6, { type: 'bandpass', f: 600, q: 0.8, g: 0.12, at: 0.1, a: 0.05, r: 0.4 }); break;
      case 'sfx.pickup': this.tone(660, 0.12, { type: 'triangle', g: 0.07 }); this.tone(990, 0.16, { type: 'triangle', g: 0.05, at: 0.07 }); break;
      // 1.3: falling asleep (a slow breath under a low hum) and the morning (a soft rising chord, a bird)
      case 'sfx.sleep': this.nz(1.4, { f: 420, g: 0.1, a: 0.6, r: 0.7 }); this.tone(110, 1.8, { type: 'sine', g: 0.05, a: 0.5 }); this.tone(165, 1.6, { type: 'sine', g: 0.03, a: 0.6, at: 0.3 }); break;
      case 'sfx.dawn': [392, 494, 587, 784].forEach((f, i) => this.tone(f, 0.9, { type: 'sine', g: 0.045, a: 0.12, at: i * 0.16 })); this.tone(2600, 0.08, { type: 'sine', g: 0.02, at: 0.9 }); this.tone(3100, 0.06, { type: 'sine', g: 0.018, at: 1.02 }); break;
      case 'sfx.clue': this.tone(523, 0.18, { type: 'sine', g: 0.06 }); this.tone(784, 0.3, { type: 'sine', g: 0.05, at: 0.1 }); break;
      case 'sfx.nope': this.tone(140, 0.15, { type: 'sine', g: 0.15 }); this.nz(0.08, { f: 300, g: 0.2 }); break;
      case 'sfx.tap': this.nz(0.04, { type: 'bandpass', f: 1200, q: 2, g: 0.08 }); break;
      case 'sfx.pin': this.tone(1800, 0.04, { type: 'square', g: 0.03 }); this.nz(0.05, { f: 500, g: 0.15 }); break;
      case 'echo': this.nz(4, { type: 'bandpass', f: 1400, q: 0.7, g: 0.05, a: 1, r: 1.5 }); break;
      case 'sfx.snow': for (let i = 0; i < 6; i++) { this.nz(0.16, { type: 'bandpass', f: 1800 + Math.random() * 900, q: 1.5, g: 0.16, at: i * 0.48, r: 0.1 }); this.nz(0.1, { f: 300, g: 0.12, at: i * 0.48 + 0.03 }); } break;
      case 'sfx.wind': this.nz(4, { type: 'bandpass', f: 500, q: 3, g: 0.12, a: 1.5, r: 2 }); break;
      case 'sfx.bells': for (let i = 0; i < 10; i++) [2600, 3900, 5200].forEach((f, k) => this.tone(f * (1 + Math.random() * 0.02), 0.25, { g: 0.03 / (k + 1), at: i * 0.13 + Math.random() * 0.04 })); break;
      case 'sfx.court': [262, 330, 392, 523, 392, 330].forEach((f, i) => this.tone(f, 0.5, { type: 'triangle', g: 0.03, at: i * 0.5 })); break;
      case 'sfx.door': case 'sfx.lid': this.synth('sfx.creak'); break;
      case 'sfx.fire': this.nz(1.2, { f: 400, g: 0.1, a: 0.3, r: 0.6 }); for (let i = 0; i < 6; i++) this.nz(0.03, { type: 'highpass', f: 3000, g: 0.15, at: Math.random() * 1.2 }); break;
      case 'sfx.coin': this.tone(3200, 0.2, { g: 0.04 }); this.tone(4100, 0.25, { g: 0.03, at: 0.05 }); break;
      case 'sfx.select': this.tone(880, 0.09, { type: 'triangle', g: 0.05 }); this.tone(1320, 0.12, { type: 'sine', g: 0.03, at: 0.04 }); this.nz(0.05, { type: 'bandpass', f: 2200, g: 0.05 }); break;
      case 'sfx.deselect': this.tone(1100, 0.07, { type: 'triangle', g: 0.04 }); this.tone(740, 0.1, { type: 'sine', g: 0.03, at: 0.05 }); break;
      case 'sfx.bag.open': this.nz(0.32, { type: 'bandpass', f: 700, q: 1.4, g: 0.16, a: 0.04, r: 0.18 }); this.nz(0.2, { type: 'highpass', f: 2800, g: 0.05, at: 0.12 }); this.tone(170, 0.12, { g: 0.08, at: 0.02 }); break;
      case 'sfx.bag.close': this.nz(0.24, { type: 'bandpass', f: 520, q: 1.4, g: 0.15, a: 0.02, r: 0.15 }); this.tone(130, 0.14, { g: 0.1, at: 0.16 }); break;
      case 'sfx.whoosh': { const n = this.nz(0.5, { type: 'bandpass', f: 600, q: 1.5, g: 0.09, a: 0.2, r: 0.25 }); n.fl.frequency.setValueAtTime(500, this.t); n.fl.frequency.exponentialRampToValueAtTime(2600, this.t + 0.45); break; }
      case 'sfx.land': this.tone(587, 0.14, { type: 'triangle', g: 0.05 }); this.tone(880, 0.22, { type: 'sine', g: 0.045, at: 0.06 }); this.tone(1175, 0.3, { type: 'sine', g: 0.025, at: 0.12 }); break;
      case 'sfx.combine': this.nz(0.2, { type: 'bandpass', f: 1500, g: 0.08 }); [523, 659, 784].forEach((f, i) => this.tone(f, 0.35, { type: 'sine', g: 0.04, at: 0.15 + i * 0.07 })); break;
      case 'sfx.usefail': this.nz(0.09, { f: 260, g: 0.22 }); this.tone(110, 0.18, { g: 0.1, at: 0.02 }); break;
      case 'sfx.dial': this.nz(0.025, { type: 'bandpass', f: 3200, q: 4, g: 0.18 }); this.tone(2100, 0.03, { type: 'square', g: 0.015 }); break;
      case 'sfx.flint': for (let i = 0; i < 3; i++) { this.nz(0.05, { type: 'highpass', f: 3500, g: 0.25, at: i * 0.22 }); this.tone(4200 + Math.random() * 800, 0.06, { g: 0.02, at: i * 0.22 }); } break;
      case 'sfx.flame': this.nz(1.4, { f: 380, g: 0.07, a: 0.4, r: 0.7 }); break;
      case 'sfx.scrape': { const n = this.nz(0.7, { type: 'bandpass', f: 400, q: 3, g: 0.18, a: 0.05, r: 0.2 }); n.fl.frequency.linearRampToValueAtTime(900, this.t + 0.6); break; }
      case 'sfx.pry': this.nz(0.35, { type: 'bandpass', f: 1300, q: 5, g: 0.16, a: 0.2, r: 0.05 }); this.nz(0.08, { f: 300, g: 0.45, at: 0.36 }); this.tone(90, 0.15, { g: 0.18, at: 0.36 }); break;
      case 'sfx.shot': this.nz(0.35, { f: 1800, g: 0.5, a: 0.002, r: 0.3 }); this.tone(70, 0.3, { g: 0.3 }); this.nz(0.6, { f: 700, g: 0.12, at: 0.42, r: 0.5 }); this.nz(0.6, { f: 500, g: 0.05, at: 0.9, r: 0.5 }); break;   // 1.3: a pistol shot and its echo in the gorge
      default: break;
    }
  }
  /** quiet background music per location, separate volume; procedural recordings in audio/music (no lyrics) */
  setMusicVol(v) { this.musicVol = v; if (this.mus) this.mus.g.gain.setTargetAtTime(v * 0.6, this.t, 0.3); }
  music(name) {
    if (!this.ctx) { this.wantMusic = name; return; }
    if (this.musName === name) return;
    this.musName = name;
    const old = this.mus; this.mus = null;
    if (old) { old.g.gain.setTargetAtTime(0, this.t, 1.2); setTimeout(() => { try { old.src.stop(); } catch (e) {} }, 5000); }
    if (!name) return;
    const url = `audio/music/${name}.mp3`;
    this.load(url).then(b => {
      if (!b || this.musName !== name) return;
      const src = this.ctx.createBufferSource(); src.buffer = b; src.loop = true;
      const g = this.ctx.createGain(); g.gain.value = 0; src.connect(g); g.connect(this.master);
      src.start(this.t, Math.random() * Math.max(0, b.duration - 5));
      g.gain.setTargetAtTime((this.musicVol ?? 0.3) * 0.6, this.t, 2);
      this.mus = { src, g };
    });
  }
  ambience(name) {
    if (!this.ctx) return;
    if (this.ambName === name) return;
    this.ambName = name;
    if (this.amb) { const old = this.amb; old.g.gain.setTargetAtTime(0, this.t, 0.4); setTimeout(() => old.nodes.forEach(n => { try { n.stop(); } catch (e) {} }), 2500); clearInterval(old.iv); }
    if (!name) { this.amb = null; return; }
    const e = this.lib[name];
    if (e && this.buf[this.libBase + e.file]) {
      const g = this.ctx.createGain(); g.gain.value = 0; g.connect(this.master);
      const p = this.playFile(name, { loop: true, dest: g, gain: 1 });
      g.gain.setTargetAtTime(e.gain ?? 0.3, this.t, 0.8);
      const iv = setInterval(() => { if (this.enabled) this.ambExtra(name); }, 2600);
      this.amb = { g, nodes: [p.src], iv };
      return;
    }
    if (e) this.load(this.libBase + e.file).then(() => { if (this.ambName === name) { this.ambName = null; this.ambience(name); } });
    const cfg = { 'amb.room': [180, 0.05, 'lowpass'], 'amb.stairs': [120, 0.07, 'lowpass'], 'amb.yard': [500, 0.05, 'lowpass'], 'amb.street': [700, 0.08, 'lowpass'],
      'amb.square': [1100, 0.07, 'bandpass'], 'amb.canal': [350, 0.08, 'lowpass'], 'amb.tavern': [800, 0.09, 'bandpass'],
      'amb.hut': [160, 0.05, 'lowpass'], 'amb.forge': [1800, 0.02, 'highpass'], 'amb.snow': [420, 0.05, 'lowpass'], 'amb.church': [140, 0.04, 'lowpass'], 'amb.wind': [520, 0.08, 'bandpass'], 'amb.palace': [900, 0.04, 'bandpass'],
      'amb.salon': [260, 0.04, 'lowpass'], 'amb.rail': [240, 0.09, 'lowpass'], 'amb.race': [1000, 0.07, 'bandpass'], 'amb.theatre': [600, 0.05, 'bandpass'],
      'amb.night': [380, 0.04, 'lowpass'], 'amb.flat': [200, 0.045, 'lowpass'], 'amb.clinic': [120, 0.035, 'lowpass'],
      'amb.spring': [900, 0.05, 'bandpass'], 'amb.grotto': [150, 0.05, 'lowpass'], 'amb.ball': [240, 0.04, 'lowpass'], 'amb.gorge': [1400, 0.07, 'bandpass'], 'amb.fort': [450, 0.07, 'bandpass'] }[name] || [300, 0.04, 'lowpass'];
    const g = this.ctx.createGain(); g.gain.value = 0; g.connect(this.master);
    const src = this.ctx.createBufferSource(); src.buffer = this.noise; src.loop = true;
    const fl = this.ctx.createBiquadFilter(); fl.type = cfg[2]; fl.frequency.value = cfg[0]; fl.Q.value = 0.6;
    src.connect(fl); fl.connect(g); src.start();
    g.gain.setTargetAtTime(cfg[1], this.t, 0.8);
    const iv = setInterval(() => { if (this.enabled) this.ambExtra(name); }, 2600);
    this.amb = { g, nodes: [src], iv };
  }
  /** occasional details on top of the bed: a fly in the room, wheels, a dog far away */
  ambExtra(name) {
    {
      const r = Math.random();
      if (name === 'amb.street' && r < 0.25) this.nz(2.5, { f: 160, g: 0.08, a: 0.8, r: 1.2 });          // wheels on cobbles
      if (name === 'amb.room' && r < 0.15) this.tone(220 + Math.random() * 40, 0.9, { type: 'sawtooth', g: 0.004 }); // a fly
      if (name === 'amb.tavern' && r < 0.4) this.sfx('sfx.billiard');
      if (name === 'amb.square' && r < 0.3) this.nz(1.2, { type: 'bandpass', f: 600 + Math.random() * 500, q: 2, g: 0.05, a: 0.3, r: 0.6 });
      if (name === 'amb.canal' && r < 0.3) this.nz(1.8, { f: 260, g: 0.05, a: 0.8, r: 0.9 });
      if ((name === 'amb.snow' || name === 'amb.street') && r < 0.12) this.sfx('sfx.wind');
      if (name === 'amb.forge' && r < 0.5) for (let k = 0; k < 3; k++) this.nz(0.02, { type: 'highpass', f: 2500, g: 0.05, at: Math.random() * 1.5 });   // coals crackle (no roar)
      if (name === 'amb.salon' && r < 0.5) this.tone(1800, 0.03, { type: 'triangle', g: 0.006 });                     // a mantel clock ticks
      if (name === 'amb.rail' && r < 0.45) for (let k = 0; k < 4; k++) this.nz(0.06, { f: 220, g: 0.07, at: k * (k % 2 ? 0.18 : 0.42) });   // wheels on rail joints
      if (name === 'amb.rail' && r > 0.96) this.tone(740, 1.4, { type: 'square', g: 0.006 });                        // a far whistle
      if ((name === 'amb.race' || name === 'amb.theatre') && r < 0.35) this.nz(1.6, { type: 'bandpass', f: 500 + Math.random() * 400, q: 1.5, g: 0.04, a: 0.5, r: 0.8 });   // a murmur of the crowd
      if (name === 'amb.night' && r < 0.4) for (let k = 0; k < 3; k++) this.tone(4200, 0.05, { type: 'sine', g: 0.004, at: k * 0.12 });   // crickets
      if (name === 'amb.flat' && r < 0.12) this.tone(110, 1.2, { type: 'sine', g: 0.01 });                            // a pipe hums somewhere
      if (name === 'amb.clinic' && r < 0.2) this.tone(60, 2.2, { type: 'sine', g: 0.012 });                           // a lamp hums
      if (name === 'amb.hut' && r < 0.2) this.nz(0.03, { type: 'highpass', f: 3000, g: 0.08, at: Math.random() });
    }
  }
}
