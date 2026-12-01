// Core game logic: state, navigation, objects, clues, time, presences, events, combos, profile, hints, finale.
// No DOM access here: the UI subscribes to events via game.on(...).
import { evalCond } from './lib/cond.js';
import { normalize, words } from './lib/text.js';
import { resolveAnswer } from './lib/catalog.js';
import { answerHash, workHash, keyBytesFor, sealMask, xor, unb64, decryptJSON, stemHash, sha256bytes, toHex } from './lib/crypto.js';

/** hash of a code for a combination lock: the pack stores only this, never the code */
export const codeHash = (salt, objId, values) => toHex(sha256bytes(new TextEncoder().encode(`${salt}|code|${objId}|${values.map(v => String(v).toUpperCase()).join('|')}`)));

export const SAVE_VERSION = 3;
export const PHASES = ['morning', 'day', 'evening', 'night'];
export const PHASE_LABEL = { morning: 'Утро', day: 'День', evening: 'Вечер', night: 'Ночь' };

export class Game {
  constructor(pack, catalog, saved = null) {
    this.p = pack; this.catalog = catalog;
    this.c = pack.case;
    this.nodes = Object.fromEntries(pack.locations.nodes.map(n => [n.id, n]));
    this.locs = Object.fromEntries(pack.locations.locations.map(l => [l.id, l]));
    this.objects = Object.fromEntries(pack.items.objects.map(o => [o.id, o]));
    this.docs = Object.fromEntries(pack.documents.documents.map(d => [d.id, d]));
    this.sounds = Object.fromEntries(pack.audio.sounds.map(s => [s.id, s]));
    this.clueDefs = Object.fromEntries([...pack.clues.clues, ...pack.clues.observations].map(c => [c.id, c]));
    this.slotDefs = Object.fromEntries(pack.profile.slots.map(s => [s.id, s]));
    this.invDefs = Object.fromEntries((pack.items.inventory || []).map(i => [i.id, i]));
    this.hsByNode = {};
    for (const h of pack.hotspots.hotspots) (this.hsByNode[h.node] ||= []).push(h);
    this.listeners = {};
    this.s = saved && saved.v === SAVE_VERSION && saved.caseId === this.c.id ? saved : this.fresh();
    this.s.log ||= [];   // 0.5: the journal (older saves start an empty one)
    this.s.read ||= {};  // 1.0: writings read from close up
    this.migrateBoard(); // 1.1: three-option questions instead of threads
    if (this.s.day == null) this.s.day = 0;   // 1.3: day count for the time-of-day cycle (old saves: day one, their own clock)
    this.s.slept ||= 0;
    this.DC = Game.dayCycle(this.c);
    this.realAcc = 0;
    this.lastDetector = 0;
  }

  fresh() {
    const slots = {};
    for (const s of this.p.profile.slots) slots[s.id] = { value: '', pins: [], locked: false };
    return {
      v: SAVE_VERSION, caseId: this.c.id, time: this.c.startTime, day: 0, slept: 0, node: this.c.startNode,
      visited: {}, flags: {}, clues: {}, order: [], objStates: {}, inspectN: {}, hsN: {}, actDone: {},
      heard: [], notes: [], slots, hyps: [], links: [], inv: [], usedUp: [], hand: null, open: {}, lit: {}, taken: {}, board: { pos: {}, answers: {}, tries: {}, wrong: 0, picks: {}, misses: {} }, usedMark: {},
      attempts: { used: 0, history: [], gate: null, easy: false },
      hints: { tier: {}, lastAt: {}, lastAny: 0, penalty: 0, shown: [] },
      stuck: { score: 0, lastClueMs: 0, exhaustedRun: 0, movesNoAction: 0, boardOpens: 0, linksAtBoard: 0 },
      presDone: {}, evDone: {}, playMs: 0, outcome: null, started: Date.now(), log: [], read: {}
    };
  }

  // ---------- journal: every pressed button, every heard line, every action, in game time ----------
  /** kind: btn | voice | act | go | find | item */
  log(kind, text, who = '') {
    if (!text) return;
    const L = this.s.log, last = L[L.length - 1];
    if (last && last.k === kind && last.x === text && last.t === this.s.time) return;   // a double tap is one entry
    L.push({ t: this.s.time, k: kind, x: String(text).slice(0, 300), ...(who ? { w: who } : {}) });
    if (L.length > 800) L.splice(0, L.length - 800);
    this.emit('log');
  }

  // ---------- events ----------
  on(ev, fn) { (this.listeners[ev] ||= []).push(fn); return this; }
  emit(ev, ...a) { (this.listeners[ev] || []).forEach(f => f(...a)); if (ev !== 'save') (this.listeners.change || []).forEach(f => f(ev)); }

  // ---------- helpers ----------
  node() { return this.nodes[this.s.node]; }
  location() { return this.node().location; }
  ctx() {
    return { flags: this.s.flags, clues: this.s.clues, visited: this.s.visited, node: this.s.node, location: this.location(),
      slots: this.slotStatus(), attemptsUsed: this.s.attempts.used, stuck: this.s.stuck.score, objStates: this.s.objStates, time: this.s.time,
      phase: this.phase(), day: this.s.day || 0 };
  }
  cond(c) { return evalCond(c, this.ctx()); }
  hasClue(id) { return !!this.s.clues[id]; }
  clueCount() { return this.s.order.filter(id => !id.startsWith('obs.')).length; }
  timeStr(t = this.s.time) { t = ((t % 1440) + 1440) % 1440; const h = Math.floor(t / 60), m = t % 60; return `${h}:${String(m).padStart(2, '0')}`; }
  lighting() {
    // the story's own light on the first day; from the first morning on, the light follows the phase of the day
    if ((this.s.day || 0) === 0 && this.s.time < 1440) { let mode = 'day'; for (const l of this.p.events.lighting) if (this.s.time >= l.fromMin) mode = l.mode; return mode; }
    return (this.DC.light || {})[this.phase()] || ({ morning: 'day', day: 'day', evening: 'dusk', night: 'night' })[this.phase()];
  }

  // ---------- 1.3: time of day (утро, день, вечер, ночь) ----------
  /** per level schedule from case.json dayCycle; a default one for packs without it */
  static dayCycle(c) {
    const d = (c && c.dayCycle) || {};
    const phases = (d.phases || [{ id: 'morning', from: 360 }, { id: 'day', from: 720 }, { id: 'evening', from: 1020 }, { id: 'night', from: 1320 }])
      .map(p => ({ label: PHASE_LABEL[p.id], ...p })).sort((a, b) => a.from - b.from);
    return { ...d, phases, wake: d.wake ?? (phases[0].from + 60), nightCap: d.nightCap ?? (1440 + phases[0].from - 30),
      sleepFrom: d.sleepFrom || ['day', 'evening', 'night'], sleep: d.sleep || null };
  }
  /** phase id for a clock time (minutes; values past 1440 are after midnight) */
  phase(t = this.s.time) {
    const P = (this.DC || Game.dayCycle(this.c)).phases, m = ((t % 1440) + 1440) % 1440;
    let cur = P[P.length - 1].id;          // before the first phase it is still the night
    for (const p of P) if (m >= p.from) cur = p.id;
    return cur;
  }
  phaseLabel(id = this.phase()) { const p = this.DC.phases.find(x => x.id === id); return (p && p.label) || PHASE_LABEL[id] || id; }
  /** a clue with phases is visible on its object only then; elsewhere (board, combos, tests) it is a clue like any other */
  clueNow(id) { const d = this.clueDefs[id]; return !d || !d.phases || d.phases.includes(this.phase()); }
  /** where the player can sleep in this level */
  sleepSpot() { return this.DC.sleep || null; }
  isSleepSpot(objId) { const sp = this.sleepSpot(); return !!(sp && (sp.obj === objId || (sp.objs || []).includes(objId))); }
  canSleep() {
    const sp = this.sleepSpot(); if (!sp || this.s.outcome) return { no: true, text: '' };
    if (!this.DC.sleepFrom.includes(this.phase())) return { no: true, early: true, text: sp.early || 'Вы недавно проснулись. Спать ещё рано.' };
    return { ok: true };
  }
  /** sleep until the next morning: the cycle starts again (time never runs back inside a day) */
  sleep() {
    const c = this.canSleep(); if (!c.ok) return c;
    const before = this.lighting(), from = this.phase();
    this.s.day = (this.s.day || 0) + 1; this.s.slept = (this.s.slept || 0) + 1;
    this.s.time = this.DC.wake; this.realAcc = 0;
    this.s.stuck.movesNoAction = 0; this.s.stuck.exhaustedRun = 0;
    this.log('act', 'Сон до утра');
    const sp = this.sleepSpot();
    const text = sp.text || 'Вы засыпаете. Утро приходит серым светом.';
    this.emit('time', this.s.time, false);
    this.emit('phase', this.phase(), from);
    if (this.lighting() !== before) this.emit('lighting', this.lighting());
    this.emit('sleep', { day: this.s.day, text });
    this.checkWorld(); this.emit('nav'); this.save();
    return { ok: true, day: this.s.day, text };
  }
  /** how a phase list reads in a hint: «утром или днём» */
  phaseWords(list) {
    const W = { morning: 'утром', day: 'днём', evening: 'вечером', night: 'ночью' };
    const ws = (list || []).map(x => W[x] || x);
    return ws.length <= 1 ? (ws[0] || '') : ws.slice(0, -1).join(', ') + ' или ' + ws[ws.length - 1];
  }
  /** the soonest phase in the list, counting forward from now (through a sleep if it is already past) */
  nextPhaseOf(list) {
    const order = this.DC.phases.map(p => p.id), i = order.indexOf(this.phase());
    for (let k = 1; k <= order.length; k++) { const id = order[(i + k) % order.length]; if (list.includes(id)) return { id, viaSleep: i + k >= order.length }; }
    return null;
  }

  // ---------- time ----------
  tick(realMs) {
    if (this.s.outcome) return;
    this.s.playMs += realMs;
    this.realAcc += realMs;
    const per = (this.c.realSecPerGameMin || 12) * 1000;
    if (this.realAcc >= per) { const n = Math.floor(this.realAcc / per); this.realAcc -= n * per; this.advance(n, true); }
    this.lastDetector += realMs;
    if (this.lastDetector >= (this.p.hints.detector.periodSec || 30) * 1000) { this.lastDetector = 0; this.runDetector(); }
  }
  advance(min, quiet = false) {
    const before = this.s.time, before18 = this.lighting();
    const ph0 = this.phase();
    // 1.3: the clock runs on past the story's evening into the night, but never past the night: only a sleep brings the morning
    const cap = this.c.dayCycle ? this.DC.nightCap : this.c.endTime;
    this.s.time = Math.min(cap, this.s.time + min);
    if (this.s.time !== before) {
      this.emit('time', this.s.time, quiet);
      if (this.phase() !== ph0) this.emit('phase', this.phase(), ph0);
      if (this.lighting() !== before18) this.emit('lighting', this.lighting());
      this.checkWorld();
    }
  }
  wait() { this.advance(this.c.timeCost.wait); this.save(); }

  // ---------- navigation ----------
  exitsHere() {
    return this.node().exits.map(e => {
      const ok = this.cond(e.cond);
      if (!ok && !e.lockedText) return null;
      return { ...e, locked: !ok };
    }).filter(Boolean);
  }
  go(to, opt = {}) {
    const from = this.node(), target = this.nodes[to];
    if (!target) throw new Error('no node ' + to);
    const exit = from.exits.find(e => e.to === to);
    if (exit && !this.cond(exit.cond) && !opt.force) return { locked: true, text: exit.lockedText || '' };
    const locChange = target.location !== from.location;
    this.s.node = to;
    const first = !this.s.visited[to];
    this.s.visited[to] = true;
    this.s.stuck.movesNoAction++;
    this.advance(locChange ? this.c.timeCost.location : this.c.timeCost.move);
    this.log('go', [this.locs[target.location].title, target.subtitle].filter(Boolean).join(', '));
    this.emit('node', target, { first, transition: exit && exit.transition });
    if (first && target.enterThought) this.emit('say', [{ text: target.enterThought, kind: 'thought' }]);
    this.checkWorld();
    this.save();
    return { ok: true };
  }

  // ---------- objects ----------
  objState(id) { const o = this.objects[id]; return this.s.objStates[id] || (o.states ? o.initial : null); }
  objView(id) {
    const o = this.objects[id]; const st = this.objState(id);
    const S = o.states && st ? o.states[st] : {};
    let text = S.text || o.text;
    for (const v of (o.variants || [])) if (this.cond(v.cond)) text = v.text;
    const actions = (S.actions || o.actions || []).map((a, i) => ({ ...a, i })).filter(a => this.cond(a.cond));
    return { id, title: o.title, text, view: S.view || o.view || null, actions, lupa: o.lupa || null, state: st,
      container: this.containerView(id), examine: S.examine || o.examine || null };
  }
  /** look at an object. opt.defer: its own clues are not taken yet (the player taps the picture: collect) */
  inspect(id, hsId, opt = {}) {
    const o = this.objects[id];
    this.log('act', 'Осмотр: ' + o.title.toLowerCase());
    const n = (this.s.inspectN[id] = (this.s.inspectN[id] || 0) + 1);
    if (hsId) this.s.hsN[hsId] = (this.s.hsN[hsId] || 0) + 1;
    if (n === 1) this.advance(this.c.timeCost.inspect);
    const st = this.objState(id);
    const S = o.states && st ? o.states[st] : {};
    const own = [...(o.clues || []), ...(S.clues || [])].filter(c => this.clueNow(c));
    const got = opt.defer ? [] : this.grant(own, { node: this.s.node });
    const view = this.objView(id);
    const cv = view.container;
    const exhausted = !got.length && !(opt.defer && own.some(c => !this.s.clues[c])) && !(cv && cv.contents.some(x => !x.taken)) && view.actions.every(a => this.s.actDone[`${id}:${st}:${a.i}`] || (!a.clues && !a.doc && !a.to && !a.puzzle && !a.go));
    if (exhausted) this.s.stuck.exhaustedRun++; else this.s.stuck.exhaustedRun = 0;
    this.s.stuck.movesNoAction = 0;
    this.save();
    return { ...view, got };
  }
  /** a writing on the picture (node.writings) read from close up: logged, and its clue (if any) goes to the board */
  readWriting(id) {
    let w = null; for (const n of Object.values(this.nodes)) for (const x of n.writings || []) if (x.id === id) w = x;
    if (!w) return { none: true };
    const first = !this.s.read[id]; this.s.read[id] = true;
    if (first) this.log('act', 'Прочитано: ' + w.text);
    const got = w.clue ? this.grant([w.clue], { node: this.s.node }) : [];
    if (first || got.length) { this.s.stuck.movesNoAction = 0; this.save(); }
    return { ok: true, text: w.text, got };
  }
  /** clues that lie in plain sight on the object and were not taken yet */
  pendingClues(id) {
    const o = this.objects[id]; if (!o) return [];
    const st = this.objState(id), S = o.states && st ? o.states[st] : {};
    return [...(o.clues || []), ...(S.clues || [])].filter(c => c && !this.s.clues[c] && this.clueDefs[c] && this.clueNow(c));
  }
  /** the player taps the thing itself: what lies in plain sight goes to the board */
  collect(id) {
    const got = this.grant(this.pendingClues(id), { node: this.s.node, obj: id });
    if (got.length) { this.s.stuck.movesNoAction = 0; this.save(); }
    return got;
  }
  /** Perform an action. Returns {text, got, doc, puzzle, go, view}. Puzzle actions return {puzzle} and must be completed via completePuzzle. */
  act(id, i, puzzleSolved = false) {
    const o = this.objects[id]; const st = this.objState(id);
    const S = o.states && st ? o.states[st] : {};
    const list = S.actions || o.actions || [];
    let a = list[i]; if (!a || !this.cond(a.cond)) return { text: '' };
    if (a.puzzle && !puzzleSolved) return { puzzle: this.p.items.puzzles[a.puzzle], puzzleId: a.puzzle };
    let v = null;
    for (const x of (a.variants || [])) if (this.cond(x.cond)) { v = x; break; }
    const eff = v ? { ...a, ...v } : a;
    this.s.actDone[`${id}:${st}:${i}`] = true;
    this.log('act', (eff.label ? eff.label + ': ' : 'Действие: ') + o.title.toLowerCase());
    if (eff.flag) this.s.flags[eff.flag] = true;
    if (eff.to) this.s.objStates[id] = eff.to;
    const got = this.grant(eff.clues || [], { node: this.s.node });
    if (eff.to) { const S2 = o.states[eff.to]; if (S2 && S2.clues) got.push(...this.grant(S2.clues, { node: this.s.node })); }
    this.s.stuck.movesNoAction = 0;
    if (eff.doc && !this.s.flags['read.' + eff.doc]) { this.s.flags['read.' + eff.doc] = true; this.advance(this.c.timeCost.read); }
    this.checkWorld();
    this.save();
    return { text: eff.text || '', got, doc: eff.doc || null, go: eff.go || null, sfx: eff.sfx || null, steps: eff.steps || 0, view: eff.view || null };
  }

  // ---------- clues ----------
  grant(ids, meta = {}) {
    const got = [];
    for (const id of ids) {
      if (!id || this.s.clues[id]) continue;
      if (!this.clueDefs[id]) { console.warn('unknown clue', id); continue; }
      this.s.clues[id] = { t: this.s.time, node: meta.node || this.s.node, ms: this.s.playMs };
      this.s.order.push(id);
      this.s.stuck.lastClueMs = this.s.playMs;
      this.s.stuck.score = 0;
      got.push(id);
      this.log('find', this.clueDefs[id].card.title);
      this.emit('clue', this.clueDefs[id]);
    }
    if (got.length && !meta.quietCombo) { this.autoCombos(); this.checkWorld(); }
    return got;
  }
  cardTitle(id) { const c = this.clueDefs[id]; if (c) return c.card.title; const n = this.s.notes.find(x => x.id === id); return n ? n.text : id; }
  cards() {
    return [...this.s.order.map(id => ({ id, ...this.clueDefs[id], found: this.s.clues[id] })),
            ...this.s.notes.map(n => ({ id: n.id, card: { title: n.text, type: n.kind === 'voice' ? 'voice' : 'note', who: n.who }, location: n.location, profileSlots: [], found: { t: n.t } }))];
  }
  addNote(text, docId) {
    const id = 'note.' + (this.s.notes.length + 1);
    this.s.notes.push({ id, text: text.slice(0, 240), doc: docId, t: this.s.time, location: this.location() });
    this.emit('note', id); this.save(); return id;
  }

  // ---------- echoes ----------
  tryEcho(hs, viaHold) {
    if (!hs.echo) return null;
    const n = this.s.hsN[hs.id] || 0;
    if (!viaHold && n < hs.echo.after) return null;
    const snd = this.sounds[hs.echo.audio];
    if (!snd) return null;
    if (this.s.flags['echo.' + snd.id]) return viaHold ? { already: true } : null;
    if (snd.cond && !this.cond(snd.cond)) return viaHold ? { silent: snd.silent || 'Здесь тихо.' } : null;
    this.s.flags['echo.' + snd.id] = true;
    const lines = snd.lines.map(t => ({ text: t, kind: 'echo', who: snd.who }));
    this.hear(lines, 'echo');
    this.emit('say', lines, { sfx: 'echo' });
    const got = this.grant([snd.clue]);
    this.save();
    return { lines, got };
  }
  hear(lines, kind) { for (const l of lines) if (l.text) { this.s.heard.push({ t: this.s.time, who: l.who || '', text: l.text, kind }); this.log('voice', l.text, l.who || ''); } }

  // ---------- world: presences, events ----------
  checkWorld() {
    if (this._inWorld) return; this._inWorld = true;
    try {
      for (const ev of this.p.events.events) {
        if (this.s.evDone[ev.id] || !this.cond(ev.when)) continue;
        this.s.evDone[ev.id] = true;
        for (const d of ev.do) {
          if (d.flag) this.s.flags[d.flag] = true;
          if (d.notice) this.emit('notice', d.notice);
        }
        this.emit('nav');
      }
      for (const p of this.p.presences.presences) {
        const doneKey = (p.doneFlag || p.id) + (p.daily ? '@' + (this.s.day || 0) : '');
        if (this.s.presDone[doneKey]) continue;
        if (p.when && !this.cond(p.when)) continue;
        if (p.at && p.at.node && !this.cond({ node: p.at.node })) continue;
        if (p.at && p.at.location && !this.cond({ location: p.at.location })) continue;
        this.s.presDone[doneKey] = true;
        const lines = p.sequence.map(x => ({ who: x.who || '', text: x.text || '', sfx: x.sfx || null, kind: 'presence' })).filter(x => x.text || x.sfx);
        this.hear(lines.filter(l => l.text), 'presence');
        this.emit('presence', p, lines);
        if (p.addsClue) this.grant([p.addsClue]);
      }
    } finally { this._inWorld = false; }
  }

  // ---------- deductions: the hero puts two and two together by himself (no board feedback) ----------
  autoCombos() {
    let made = true;
    while (made) {
      made = false;
      for (const cb of this.p.combos.combos) {
        if (this.s.clues[cb.output]) continue;
        const all = cb.inputs.all || [], any = cb.inputs.any || [];
        if (!all.every(x => this.s.clues[x])) continue;
        if (any.length && !any.some(x => this.s.clues[x])) continue;
        const got = this.grant([cb.output], { node: this.s.node, quietCombo: true });
        if (!got.length) continue;   // output refused (e.g. banned by the explorer): do not loop forever
        this.emit('deduction', this.clueDefs[cb.output]);
        made = true;
      }
    }
  }
  /** kept for tests and old saves: combining explicit cards */
  combine(ids) {
    const set = new Set(ids);
    for (const cb of this.p.combos.combos) {
      const all = cb.inputs.all || [], any = cb.inputs.any || [];
      if (!all.every(x => set.has(x)) || (any.length && !any.some(x => set.has(x)))) continue;
      if (![...set].every(x => all.includes(x) || any.includes(x))) continue;
      if (this.s.clues[cb.output]) return { already: true, id: cb.output, title: this.cardTitle(cb.output) };
      this.grant([cb.output]); this.save();
      return { ok: true, id: cb.output, title: this.cardTitle(cb.output), locked: [] };
    }
    return { none: true, text: this.p.combos.noMatch };
  }

  // ---------- pocket (inventory) ----------
  item(id) { return this.invDefs[id]; }
  hasItem(id) { return this.s.inv.includes(id); }
  takeItem(id) {
    if (this.hasItem(id) || this.s.usedUp.includes(id)) return false;
    this.s.inv.push(id); this.s.stuck.movesNoAction = 0; this.s.stuck.lastClueMs = this.s.playMs;
    this.log('item', 'Взято: ' + this.item(id).title.toLowerCase());
    this.emit('item', this.item(id)); this.save(); return true;
  }
  setHand(id) { this.s.hand = id && this.hasItem(id) ? id : null; this.emit('hand', this.s.hand); }
  combineItems(a, b) {
    const A = this.item(a), B = this.item(b);
    const rule = (A.combine || []).find(r => r.with === b) || (B.combine || []).find(r => r.with === a);
    if (!rule) return { nope: true, text: 'Эти вещи вместе ни к чему.' };
    for (const c of rule.consume || []) { this.s.inv = this.s.inv.filter(x => x !== c); this.s.usedUp.push(c); }
    if (this.s.hand && !this.hasItem(this.s.hand)) this.s.hand = null;
    this.takeItem(rule.makes);
    this.log('item', 'Соединено: ' + A.title.toLowerCase() + ' и ' + B.title.toLowerCase());
    const spent = this.sweep(a, b);
    this.s.hand = rule.makes; this.emit('hand', this.s.hand);
    this.save();
    return { ok: true, text: rule.text, made: rule.makes, spent };
  }

  // ---------- containers: drawers, pockets, dark corners ----------
  cDef(id) { const o = this.objects[id], st = this.objState(id), S = o.states && st ? o.states[st] : {}; return S.container || o.container || null; }
  cKey(id) { return `${id}:${this.objState(id) || '-'}`; }
  containerView(id) {
    const c = this.cDef(id); if (!c) return null;
    const k = this.cKey(id);
    const open = !!this.s.open[k] || (!c.lock && c.kind === 'shelf');
    const lit = !!this.s.lit[k];
    const code = c.code && !this.s.open[k] ? { mech: c.code.mech, rings: c.code.rings, text: c.code.text, jamText: c.code.jamText, jammed: (this.s.flags['jam.' + k] || 0) > this.s.time } : null;
    return { kind: c.kind, label: c.label || null, locked: (!!c.lock || !!c.code) && !this.s.open[k], lockText: (c.lock && c.lock.text) || (c.code && c.code.text), code,
      dark: c.kind === 'dark' && !lit, darkText: c.darkText, open: open && !(c.kind === 'dark' && !lit), text: c.text, empty: c.empty,
      contents: c.contents.map((x, i) => ({ ...x, i, taken: !!this.s.taken[`${k}:${i}`] || (x.type === 'item' && (this.hasItem(x.id) || this.s.usedUp.includes(x.id))) || (x.type === 'clue' && this.hasClue(x.id)) })) };
  }
  openContainer(id) {
    const c = this.cDef(id); if (!c) return { none: true };
    const k = this.cKey(id);
    if (c.lock && !this.s.open[k]) return { locked: true, text: c.lock.text, sfx: 'sfx.locked' };
    if (c.code && !this.s.open[k]) return { locked: true, code: true, text: c.code.text, sfx: 'sfx.locked' };
    if (c.kind === 'dark' && !this.s.lit[k]) {
      if (this.s.hand && this.item(this.s.hand).light) return this.useItem(this.s.hand, id);
      return { dark: true, text: c.darkText || 'Слишком темно.' };
    }
    const first = !this.s.open[k];
    if (first) this.log('act', 'Открыто: ' + this.objects[id].title.toLowerCase());
    this.s.open[k] = true; this.s.stuck.movesNoAction = 0; this.save();
    return { ok: true, first, text: c.text, sfx: { drawer: 'sfx.drawer', pocket: 'sfx.rustle', search: 'sfx.rustle', frame: 'sfx.creak', lid: 'sfx.lid', door: 'sfx.door' }[c.kind] || null };
  }
  useItem(itemId, objId) {
    const it = this.item(itemId), c = this.cDef(objId), k = this.cKey(objId);
    if (!it || !this.hasItem(itemId)) return { nope: true, text: 'Этого нет в кармане.' };
    const o = this.objects[objId];
    if (c && c.lock && c.lock.items.includes(itemId) && this.s.open[k]) {
      return { already: true, kind: 'open', text: (o && o.already) || 'Замок уже открыт.' };
    }
    if (c && c.lock && !this.s.open[k] && c.lock.items.includes(itemId)) {
      this.s.open[k] = true;
      this.log('item', 'Пущено в ход: ' + it.title.toLowerCase() + ' (' + o.title.toLowerCase() + ')');
      this.markUsed(itemId);
      const gone = this.sweep(itemId), spent = gone.includes(itemId); this.save();
      return { ok: true, opened: true, spent, gone, text: c.lock.open[itemId] || 'Открылось.', sfx: (c.lock.sfx && c.lock.sfx[itemId]) || (it.unlocks ? 'sfx.unlock' : 'sfx.creak') };
    }
    if (c && c.kind === 'dark' && it.light && this.s.lit[k]) {
      return { already: true, kind: 'lit', text: (o && o.already) || 'Вы уже осветили это.' };
    }
    if (c && c.kind === 'dark' && !this.s.lit[k]) {
      if (it.light) {
        this.s.lit[k] = true; this.s.open[k] = true;
        this.log('item', 'Пущено в ход: ' + it.title.toLowerCase() + ' (' + o.title.toLowerCase() + ')');
        this.markUsed(itemId);
        const gone = this.sweep(itemId), spent = gone.includes(itemId); this.save();
        return { ok: true, lit: true, spent, gone, text: c.text, sfx: 'sfx.match' };
      }
    }
    this.log('item', 'Не подошло: ' + it.title.toLowerCase() + ' (' + o.title.toLowerCase() + ')');
    // neutral answer whatever the reason: the game never explains which thing would work
    return { nope: true, text: 'Не подходит.', sfx: 'sfx.nope' };
  }
  /** data-driven: is this pocket thing still good for anything? (a lock it fits that is still shut, a dark place
   *  it can light, a thing it still makes together with another, writing on its back not read yet). keep:true never spends. */
  stillNeeded(itemId) {
    const it = this.item(itemId); if (!it) return false;
    if (it.keep) return true;
    for (const o of this.p.items.objects) {
      const defs = [['-', o.container], ...Object.entries(o.states || {}).map(([st, S]) => [st, S.container])].filter(x => x[1]);
      for (const [st, c] of defs) {
        const k = `${o.id}:${o.states ? st : '-'}`;
        if (c.lock && (c.lock.items || []).includes(itemId) && !this.s.open[k]) return true;
        if (c.kind === 'dark' && it.light && !this.s.lit[k]) return true;
      }
    }
    for (const x of Object.values(this.invDefs)) for (const r of x.combine || []) {
      if ((x.id === itemId || r.with === itemId) && !this.hasItem(r.makes) && !this.s.usedUp.includes(r.makes)) return true;
    }
    if (it.examine && it.examine.back && it.examine.back.clue && !this.s.clues[it.examine.back.clue]) return true;
    return false;
  }
  /** after a thing was put to use: everything in the pocket that is good for nothing any more goes (used ones first) */
  sweep(...first) {
    const out = [];
    for (const x of [...first, ...this.s.inv.filter(y => !first.includes(y))]) if (this.hasItem(x) && this.spend(x)) out.push(x);
    return out;
  }
  /** take a spent thing out of the pocket; returns true when it went */
  spend(itemId) {
    if (!this.hasItem(itemId) || this.stillNeeded(itemId)) return false;
    this.s.inv = this.s.inv.filter(x => x !== itemId);
    if (!this.s.usedUp.includes(itemId)) this.s.usedUp.push(itemId);
    if (this.s.hand === itemId) { this.s.hand = null; this.emit('hand', null); }
    this.log('item', 'Больше не нужно: ' + this.item(itemId).title.toLowerCase());
    this.emit('item', this.item(itemId));
    return true;
  }
  /** a combination lock (rings, dials, letters): right code opens it; wrong tries get one neutral answer,
   *  and after a few of them the mechanism jams for a while (no brute force, no hint which ring is wrong) */
  tryCode(objId, values) {
    const c = this.cDef(objId), k = this.cKey(objId);
    if (!c || !c.code) return { none: true };
    if (this.s.open[k]) return { already: true };
    const jamKey = 'jam.' + k, triesKey = 'tries.' + k, J = c.code.jam || { tries: 3, minutes: 20 };
    if ((this.s.flags[jamKey] || 0) > this.s.time) return { nope: true, jammed: true, text: c.code.jamText || 'Механизм заело. Надо выждать.', sfx: 'sfx.locked' };
    this.advance(1, true);
    if (codeHash(this.p.case.answerSalt, objId, values) === c.code.hash) {
      this.s.open[k] = true; this.s.flags[triesKey] = 0; this.s.flags['code.' + objId] = true; this.s.stuck.movesNoAction = 0;
      this.log('act', 'Замок с кольцами открыт: ' + this.objects[objId].title.toLowerCase()); this.save();
      this.emit('code', objId);
      return { ok: true, opened: true, text: c.code.openText || 'Щёлкнуло.', sfx: 'sfx.unlock' };
    }
    const n = (this.s.flags[triesKey] || 0) + 1;
    if (n >= J.tries) { this.s.flags[triesKey] = 0; this.s.flags[jamKey] = this.s.time + J.minutes; this.save(); return { nope: true, jammed: true, text: c.code.jamText || 'Механизм заело. Надо выждать.', sfx: 'sfx.locked' }; }
    this.s.flags[triesKey] = n; this.save();
    return { nope: true, text: 'Не поддаётся.', sfx: 'sfx.nope' };
  }
  /** clue chains (data only): which steps of each chain the player has reached */
  chainStatus() {
    return ((this.p.chains && this.p.chains.chains) || []).map(ch => {
      const steps = ch.steps.map(st => st.clue ? this.hasClue(st.clue) : st.opened ? !!this.s.flags['code.' + st.opened] : false);
      return { id: ch.id, steps, done: steps.every(Boolean), n: steps.filter(Boolean).length };
    });
  }
  takeContent(id, i) {
    const c = this.cDef(id), k = this.cKey(id), x = c && c.contents[i];
    if (!x) return { none: true };
    const v = this.containerView(id);
    if (!v.open) return { closed: true };
    if (v.contents[i].taken) return { already: true };
    this.s.taken[`${k}:${i}`] = true;
    let got = [];
    if (x.type === 'state') this.log('act', (x.label || 'Взято') + ': ' + this.objects[id].title.toLowerCase());
    if (x.type === 'item') this.takeItem(x.id);
    if (x.type === 'clue') got = this.grant([x.id], { node: this.s.node, obj: id });
    if (x.type === 'state') { this.s.objStates[id] = x.to; const S2 = this.objects[id].states[x.to]; if (S2.clues) got = this.grant(S2.clues, { node: this.s.node, obj: id }); }
    this.s.stuck.movesNoAction = 0;
    this.save();
    if (x.doc && !this.s.flags['read.' + x.doc]) { this.s.flags['read.' + x.doc] = true; this.advance(this.c.timeCost.read); }
    return { ok: true, type: x.type, id: x.id, got, text: x.found || '', doc: x.doc || null };
  }
  /** rotating an object or a pocket item: hidden writing on the back can be a clue */
  examineBack(spec) {
    const b = spec && spec.back; if (!b) return { got: [] };
    const got = b.clue ? this.grant([b.clue], { node: this.s.node }) : [];
    this.save();
    return { got, text: b.text };
  }

  // ---------- voices heard become board cards ----------
  saveVoice(line) {
    if (this.s.notes.some(n => n.text === line.text)) return null;
    const id = 'voice.' + (this.s.notes.length + 1);
    this.s.notes.push({ id, kind: 'voice', who: line.who || '', text: line.text, t: this.s.time, location: this.location() });
    this.emit('note', id); this.save(); return id;
  }

  // ---------- board (1.1): a chain of reasoning questions; each has three clue options and one fits ----------
  // The pack keeps only a salted hash of the right clue and the conclusion sealed with it; clue-to-clue threads are gone.
  boardQs() { return (this.p.profile.board && this.p.profile.board.questions) || []; }
  boardHash(qid, clueId) { return toHex(sha256bytes(new TextEncoder().encode(`${this.c.answerSalt}|board|${qid}|${clueId}`))); }
  unseal(q, clueId) {
    const b = unb64(q.seal), out = new Uint8Array(b.length), te = new TextEncoder();
    for (let i = 0, blk = 0; i < b.length; blk++) {
      const k = sha256bytes(te.encode(`${this.c.answerSalt}|bc|${q.id}|${clueId}|${blk}`));
      for (let j = 0; j < k.length && i < b.length; j++, i++) out[i] = b[i] ^ k[j];
    }
    return new TextDecoder().decode(out);
  }
  boardView() {
    const B = this.s.board;
    return this.boardQs().map(q => {
      const pick = (B.picks && B.picks[q.id]) || B.answers[q.id] || null;
      const ok = !!B.answers[q.id];
      const missed = !!(B.misses && B.misses[q.id]);
      return { id: q.id, step: q.step, slot: q.slot, prompt: q.prompt, lead: q.lead, seek: q.seek || q.lead,
        solved: ok, settled: !!pick, missed, answer: pick, tries: B.tries[q.id] || 0,
        conclusion: ok ? this.unseal(q, B.answers[q.id]) : (missed && q.miss ? (q.miss[pick] || null) : null),
        options: q.options.map(id => ({ id, found: !!this.s.clues[id], card: this.clueDefs[id] ? this.clueDefs[id].card : { title: id } })) };
    });
  }
  /** pin one of the three options: the pick is committed. A wrong clue locks the question too (no retries). */
  answerBoard(qid, clueId) {
    const q = this.boardQs().find(x => x.id === qid); if (!q || !q.options.includes(clueId)) return { none: true };
    const B = this.s.board;
    B.picks ||= {}; B.misses ||= {};
    if (B.picks[qid] || B.answers[qid]) return { already: true };
    if (!this.s.clues[clueId]) return { notFound: true };
    const title = this.clueDefs[clueId].card.title;
    if (this.boardHash(qid, clueId) === q.hash) {
      B.answers[qid] = clueId; B.picks[qid] = clueId; this.s.stuck.movesNoAction = 0; this._slotMemo = null;
      this.log('act', `Доска: ${q.prompt} ${title}`);
      this.save(); this.emit('board', qid);
      const acc = this.boardAccuracy();
      return { ok: true, conclusion: this.unseal(q, clueId), done: this.boardSettled(), allRight: acc.correct === acc.total && this.boardSettled(), accuracy: acc };
    }
    B.picks[qid] = clueId; B.misses[qid] = clueId;
    B.tries[qid] = (B.tries[qid] || 0) + 1; B.wrong = (B.wrong || 0) + 1;
    this._slotMemo = null;
    const why = (q.miss && q.miss[clueId]) || 'Эта улика о другом. Она не отвечает на вопрос.';
    this.log('act', `Доска: ${q.prompt} не сходится`);
    this.save(); this.emit('board', qid);
    return { ok: false, locked: true, text: why, done: this.boardSettled(), accuracy: this.boardAccuracy() };
  }
  /** old saves (0.2 to 1.0) kept threads; a thread from a question to its right clue becomes a solved question.
   *  Missing picks/misses default empty: historical wrong tries stay in `wrong` but do not lock unanswered questions. */
  migrateBoard() {
    const s = this.s;
    s.board ||= { pos: {} }; s.board.answers ||= {}; s.board.tries ||= {}; s.board.wrong ||= 0;
    s.board.picks ||= {}; s.board.misses ||= {}; s.usedMark ||= {};
    for (const [qid, cid] of Object.entries(s.board.answers)) {
      if (!s.board.picks[qid]) s.board.picks[qid] = cid;
    }
    if (!Array.isArray(s.links) || !s.links.length) { s.links = []; return; }
    for (const q of this.boardQs()) {
      const key = 'q:' + q.slot;
      for (const l of s.links) {
        const other = l.a === key ? l.b : l.b === key ? l.a : null;
        if (other && q.options.includes(other) && s.clues[other] && this.boardHash(q.id, other) === q.hash) {
          s.board.answers[q.id] = other; s.board.picks[q.id] = other;
        }
      }
    }
    s.board.legacyLinks = s.links.length; s.links = [];
  }
  evaluateBoard() {
    const qs = this.boardView(), acc = this.boardAccuracy();
    return { questions: qs, solved: acc.correct, total: acc.total, settled: acc.settled, wrong: acc.wrong, accuracy: acc };
  }
  boardSettled() {
    const B = this.s.board;
    return this.boardQs().every(q => (B.picks && B.picks[q.id]) || B.answers[q.id]);
  }
  boardAccuracy() {
    const total = this.boardQs().length;
    const correct = this.boardQs().filter(q => this.s.board.answers[q.id]).length;
    const settled = this.boardQs().filter(q => (this.s.board.picks && this.s.board.picks[q.id]) || this.s.board.answers[q.id]).length;
    const wrong = Object.keys(this.s.board.misses || {}).length || (this.s.board.wrong || 0);
    const pct = total ? Math.round(correct / total * 100) : 0;
    return { correct, total, settled, wrong, pct };
  }
  recordArchiveAccuracy() {
    const acc = this.boardAccuracy();
    if (typeof localStorage === 'undefined') return { overall: acc, cases: { [this.c.id]: acc } };
    const key = 'archive-of-shadows:accuracy';
    let st = { cases: {} };
    try { st = JSON.parse(localStorage.getItem(key) || '{"cases":{}}') || { cases: {} }; } catch (e) { st = { cases: {} }; }
    st.cases = st.cases || {};
    st.cases[this.c.id] = { correct: acc.correct, total: acc.total, pct: acc.pct, settled: acc.settled, wrong: acc.wrong };
    const cs = Object.values(st.cases);
    const correct = cs.reduce((s, x) => s + (x.correct || 0), 0);
    const total = cs.reduce((s, x) => s + (x.total || 0), 0);
    st.overall = { correct, total, pct: total ? Math.round(correct / total * 100) : 0 };
    try { localStorage.setItem(key, JSON.stringify(st)); } catch (e) { /* private mode */ }
    return st;
  }
  static archiveAccuracy() {
    if (typeof localStorage === 'undefined') return { cases: {}, overall: { correct: 0, total: 0, pct: 0 } };
    try { return JSON.parse(localStorage.getItem('archive-of-shadows:accuracy') || 'null') || { cases: {}, overall: { correct: 0, total: 0, pct: 0 } }; }
    catch (e) { return { cases: {}, overall: { correct: 0, total: 0, pct: 0 } }; }
  }
  /** a question counts as settled for score only when the right clue is pinned to it */
  slotStatus() {
    const key = JSON.stringify(this.s.board.answers);
    if (this._slotMemo && this._slotMemo.key === key) return this._slotMemo.v;
    const out = {};
    for (const def of this.p.profile.slots) out[def.id] = { locked: false };
    for (const q of this.boardQs()) if (this.s.board.answers[q.id]) out[q.slot] = { locked: true };
    this._slotMemo = { key, v: out };
    return out;
  }
  lockedSlots() { return this.boardQs().filter(q => this.s.board.answers[q.id]).length; }
  boardTotal() { return this.boardQs().length || this.p.profile.slots.length; }
    boardOpened() {
    const st = this.s.stuck, n = Object.keys(this.s.board.answers).length;
    if (n <= st.linksAtBoard) st.boardOpens++; else st.boardOpens = 0;
    st.linksAtBoard = n;
  }

  // ---------- hints ----------
  currentGoal() {
    for (const g of this.p.hints.goals) {
      if (g.availableWhen && !this.cond(g.availableWhen)) continue;
      if (this.cond(g.target)) continue;
      // a board slot already committed (right or wrong) no longer blocks this goal
      if (g.target && this._goalSlotSettled(g.target)) continue;
      return g;
    }
    return null;
  }
  _goalSlotSettled(target) {
    const slot = target && target.slotConfirmed;
    if (!slot) {
      if (target && target.any) return target.any.every(x => this._goalSlotSettled(x) || this.cond(x));
      return false;
    }
    const q = this.boardQs().find(x => x.slot === slot);
    if (!q) return false;
    const B = this.s.board;
    return !!(B.answers[q.id] || (B.picks && B.picks[q.id]) || (B.misses && B.misses[q.id]));
  }
  /** authored «where to look / what to search» for the current blocker; never names the right board option */
  currentSeek(g) {
    g = g || this.currentGoal();
    if (g && g.seek) return g.seek;
    // next unanswered board question whose right clue is not yet in hand: the question's seek
    for (const q of this.boardQs()) {
      if ((this.s.board.picks && this.s.board.picks[q.id]) || this.s.board.answers[q.id]) continue;
      const hasRight = q.options.some(id => this.s.clues[id] && this.boardHash(q.id, id) === q.hash);
      if (!hasRight && (q.seek || q.lead)) return q.seek || q.lead;
    }
    return g && (g.seek || this.hintText(g, 3)) || null;
  }
  // ---------- 1.3: «Подумать» points at the very thing still missing (derived from the level data) ----------
  /** where each clue can turn up: object (plain, in a container, by an action, by the lens, on the back), a writing,
   *  an echo, a presence, or a deduction from other clues */
  clueSources() {
    if (this._src) return this._src;
    const S = {}, add = (id, x) => { if (id) (S[id] ||= []).push(x); };
    const objNode = {};
    for (const h of this.p.hotspots.hotspots) {
      if (h.onClick.inspect && !objNode[h.onClick.inspect]) objNode[h.onClick.inspect] = h.node;
      if (h.echo && this.sounds[h.echo.audio]) add(this.sounds[h.echo.audio].clue, { kind: 'echo', node: h.node });
    }
    for (const o of this.p.items.objects) {
      const node = objNode[o.id]; if (!node) continue;
      const box = (C, state) => { if (!C) return; for (const x of C.contents || []) if (x.type === 'clue') add(x.id, { kind: 'box', obj: o.id, node, state }); };
      for (const c of o.clues || []) add(c, { kind: 'plain', obj: o.id, node });
      box(o.container, null);
      for (const a of o.actions || []) for (const c of a.clues || []) add(c, { kind: 'act', obj: o.id, node });
      for (const c of (o.lupa && o.lupa.clues) || []) add(c, { kind: 'lens', obj: o.id, node });
      if (o.examine && o.examine.back && o.examine.back.clue) add(o.examine.back.clue, { kind: 'back', obj: o.id, node });
      for (const [st, St] of Object.entries(o.states || {})) {
        for (const c of St.clues || []) add(c, { kind: 'plain', obj: o.id, node, state: st });
        box(St.container, st);
        for (const a of St.actions || []) for (const c of a.clues || []) add(c, { kind: 'act', obj: o.id, node, state: st });
      }
    }
    for (const n of Object.values(this.nodes)) for (const w of n.writings || []) if (w.clue) add(w.clue, { kind: 'writing', node: n.id });
    for (const pr of this.p.presences.presences) if (pr.addsClue) add(pr.addsClue, { kind: 'presence', loc: pr.at && pr.at.location, node: pr.at && pr.at.node });
    return (this._src = S);
  }
  /** clues still missing for a condition (a target of a hint goal): obs expand into the inputs of their deductions */
  missingFor(c, depth = 0, out = []) {
    if (!c || depth > 4) return out;
    if (Array.isArray(c)) { for (const x of c) this.missingFor(x, depth, out); return out; }
    if (c.all) { for (const x of c.all) this.missingFor(x, depth, out); return out; }
    if (c.any) { if (!c.any.some(x => this.cond(x))) for (const x of c.any) this.missingFor(x, depth, out); return out; }
    const id = c.clue || c.obs;
    if (id && !this.s.clues[id]) {
      if (this.clueSources()[id]) out.push(id);
      for (const cb of this.p.combos.combos) if (cb.output === id) {
        for (const x of cb.inputs.all || []) if (!this.s.clues[x]) this.missingFor({ clue: x }, depth + 1, out);
        const any = cb.inputs.any || [];
        if (any.length && !any.some(x => this.s.clues[x])) for (const x of any) this.missingFor({ clue: x }, depth + 1, out);
      }
    }
    if (c.slotConfirmed) {
      const q = this.boardQs().find(x => x.slot === c.slotConfirmed);
      if (q) for (const id2 of q.options) if (!this.s.clues[id2] && this.boardHash(q.id, id2) === q.hash) this.missingFor({ clue: id2 }, depth + 1, out);
    }
    if (c.flag) for (const ev of this.p.events.events) if ((ev.do || []).some(d => d.flag === c.flag)) this.missingFor(ev.when, depth + 1, out);
    if (c.cluesCount != null) for (const q of this.boardQs()) if (!(this.s.board.picks || {})[q.id] && !this.s.board.answers[q.id])
      for (const id2 of q.options) if (!this.s.clues[id2] && this.boardHash(q.id, id2) === q.hash) this.missingFor({ clue: id2 }, depth + 1, out);
    return [...new Set(out)];
  }
  /** nodes the player can walk to now; with phases ignored: nodes reachable at some time of day */
  reachNow(anyPhase = false) {
    const seen = new Set([this.s.node]), q = [this.s.node];
    const ok = e => { if (this.cond(e.cond)) return true; if (!anyPhase) return false; return PHASES.some(ph => evalCond(e.cond, { ...this.ctx(), phase: ph })); };
    while (q.length) { const n = q.shift(); for (const e of this.nodes[n].exits) if (!seen.has(e.to) && ok(e)) { seen.add(e.to); q.push(e.to); } }
    return seen;
  }
  placeName(node) {
    const n = this.nodes[node]; if (!n) return ''; const l = this.locs[n.location];
    const t = l && l.title, sub = n.subtitle && (!t || n.subtitle.toLowerCase() !== t.toLowerCase()) ? n.subtitle : '';
    return [t, sub].filter(Boolean).join(', ');
  }
  /** one concrete in-world pointer: where to look, at what, and what it needs (a tool, a code, light, a time of day, a sleep) */
  stuckPointer(g = this.currentGoal()) {
    if (!g) return null;
    const miss = this.missingFor(g.target);
    if (!miss.length) {
      if (this.phase() === 'night' && this.s.time >= this.DC.nightCap && this.sleepSpot()) return { text: `Ночь тянется, а дело стоит. Пора спать до утра: ${this.sleepSpot().label.toLowerCase()} (${this.placeName(this.sleepSpot().node)}).`, kind: 'sleep' };
      return null;
    }
    const now = this.reachNow(), later = this.reachNow(true), src = this.clueSources();
    let best = null, rank = 9;
    for (const id of miss) for (const x of src[id] || []) {
      const node = x.node || null;
      const r = node && now.has(node) ? 0 : node && later.has(node) ? 1 : x.loc ? 2 : 3;
      if (r < rank) { rank = r; best = { id, ...x }; }
    }
    if (!best || rank > 2) return null;
    const d = this.clueDefs[best.id] || {}, o = best.obj ? this.objects[best.obj] : null;
    const where = best.node ? this.placeName(best.node) : (this.locs[best.loc] && this.locs[best.loc].title) || '';
    let what = o ? o.title.toLowerCase() : '';
    if (what && where.toLowerCase().split(', ').includes(what)) what = '';
    const parts = [];
    const lead = { plain: 'Не хватает ещё одной находки. Посмотрите внимательнее', box: 'Не хватает ещё одной находки. Загляните внутрь', act: 'Не хватает ещё одной находки. Попробуйте что-то сделать', lens: 'Не хватает ещё одной находки. Рассмотрите вблизи, через «Осмотреть»', back: 'Не хватает ещё одной находки. Поверните и осмотрите со всех сторон', writing: 'Не хватает ещё одной находки. Прочитайте надпись на стене', echo: 'Не хватает ещё одной находки. Прислушайтесь, задержав палец на месте', presence: 'Не хватает ещё одной находки. Побудьте и послушайте' }[best.kind] || 'Не хватает ещё одной находки. Ищите';
    parts.push(`${lead}: ${where}${what ? ', ' + what : ''}.`);
    if (o) {
      const C = (best.state && o.states && o.states[best.state] && o.states[best.state].container) || o.container;
      const open = this.s.open[`${best.obj}:${best.state || this.objState(best.obj) || '-'}`];
      if (C && !open && best.kind === 'box') {
        if (C.code) parts.push('Там замок с секретом: код подскажут записи и клочки в других местах.');
        else if (C.lock) parts.push(C.lock.items.some(i => this.hasItem(i)) ? 'Заперто, но в кармане есть чем открыть.' : 'Заперто: нужна подходящая вещь, её ещё предстоит найти.');
        else if (C.kind === 'dark') parts.push('Там темно: понадобится свет.');
      }
    }
    if (d.phases && !d.phases.includes(this.phase())) {
      const nx = this.nextPhaseOf(d.phases);
      parts.push(`Это видно только ${this.phaseWords(d.phases)}.` + (nx && nx.viaSleep && this.sleepSpot() ? ` Сейчас ${this.phaseLabel().toLowerCase()}: поспите до утра (${this.placeName(this.sleepSpot().node)}).` : ' Подождите или вернитесь позже.'));
    } else if (rank === 1) {
      const phs = PHASES.filter(p => this.reachSet(p).has(best.node)), nx = phs.length && this.nextPhaseOf(phs);
      if (phs.length) parts.push(`Туда пускают ${this.phaseWords(phs)}` + (nx && nx.viaSleep && this.sleepSpot() ? `: сначала поспите до утра (${this.placeName(this.sleepSpot().node)}).` : '. Подождите.'));
    }
    return { text: parts.join(' '), clue: best.id, node: best.node || null, obj: best.obj || null, kind: best.kind, phases: d.phases || null };
  }
  reachSet(ph) {
    const seen = new Set([this.s.node]), q = [this.s.node], ctx = { ...this.ctx(), phase: ph };
    while (q.length) { const n = q.shift(); for (const e of this.nodes[n].exits) if (!seen.has(e.to) && evalCond(e.cond, ctx)) { seen.add(e.to); q.push(e.to); } }
    return seen;
  }
  runDetector() {
    if (this.settings?.strict || this.s.outcome) return;
    const d = this.p.hints.detector, st = this.s.stuck;
    let score = 0;
    // +2 for every full 6 minutes without a new clue (so a silent, idle player is helped after ~18 minutes)
    score += Math.floor((this.s.playMs - st.lastClueMs) / (d.noNewClueMin * 60000)) * d.noNewCluePts;
    if (st.exhaustedRun >= d.exhaustedRepeat) score += 1;
    if (st.movesNoAction >= d.circleMoves) score += 1;
    if (st.boardOpens >= d.boardOpensNoLinks) score += 1;
    score += (st.wrongPts || 0);
    st.score = score;
    if (score >= d.threshold && this.s.playMs - this.s.hints.lastAny > d.minGapSec * 1000) {
      this.nextHint(false);
      st.score = 0; st.wrongPts = 0; st.exhaustedRun = 0; st.movesNoAction = 0; st.boardOpens = 0;
      st.lastClueMs = this.s.playMs; // restart the 6-minute window
    }
  }
  /** fromButton: the "Подумать" button shows tiers 0-1 at once; later tiers obey the cooldown. */
  nextHint(fromButton) {
    if (this.settings?.strict) return { strict: true };
    const g = this.currentGoal();
    if (!g) return { none: true };
    const H = this.s.hints;
    const cur = H.tier[g.goal] ?? -1;
    const since = this.s.playMs - (H.lastAt[g.goal] || -1e12);
    let next = cur + 1;
    if (fromButton && cur >= 1 && since < g.cooldownSec * 1000) return { wait: true, goal: g.goal, tier: cur, text: this.hintText(g, cur), point: this.stuckPointer(g) };
    if (next > 4) return { max: true, text: this.hintText(g, 4), point: fromButton ? this.stuckPointer(g) : null };
    const out = [];
    if (fromButton && next === 0) { out.push(this.hintEntry(g, 0)); next = 1; }
    const seek = fromButton ? this.currentSeek(g) : null;
    if (seek && !out.some(e => e.text === seek) && next <= 1) out.push({ goal: g.goal, tier: 'seek', text: seek, world: null, seek: true });
    const pt = fromButton ? this.stuckPointer(g) : null;
    if (pt && pt.text) out.push({ goal: g.goal, tier: 'point', text: pt.text, world: null, point: pt });
    out.push(this.hintEntry(g, next));
    H.tier[g.goal] = next; H.lastAt[g.goal] = this.s.playMs; H.lastAny = this.s.playMs;
    const pen = { 2: this.p.finale.quality.selfReliance.tier2, 3: this.p.finale.quality.selfReliance.tier3, 4: this.p.finale.quality.selfReliance.tier4 }[next] || 0;
    H.penalty += pen;
    H.shown.push({ goal: g.goal, tier: next, t: this.s.time });
    for (const e of out) this.emit('hint', e);
    this.save();
    return { shown: out };
  }
  hintEntry(g, tier) { const step = g.ladder.find(x => x.tier === tier); return { goal: g.goal, tier, text: step.text || null, world: step.world || null }; }
  hintText(g, tier) { const st = g.ladder.find(x => x.tier === tier); return st && st.text; }


  markUsed(itemId) {
    if (!itemId) return;
    this.s.usedMark ||= {};
    if (this.hasItem(itemId)) this.s.usedMark[itemId] = true;
  }
  itemUsed(itemId) { return !!(this.s.usedMark && this.s.usedMark[itemId]); }

  /** default in-world lines when an interaction is already finished (objects may override with already / alreadyLater) */
  alreadyLine(kind, objId) {
    const o = this.objects[objId] || {};
    if (kind === 'later') {
      if (o.alreadyLater) return o.alreadyLater;
      const pl = this.phaseLeft(objId);
      if (pl && pl.text) return pl.text;
      if (pl && pl.phases) return `Сейчас здесь больше ничего не разглядеть. Загляните сюда ${this.phaseWords(pl.phases)}.`;
      return 'Сейчас здесь уже всё видно. Стоит заглянуть в другое время дня.';
    }
    if (o.already) return o.already;
    return ({
      clue: 'Здесь улика уже найдена.',
      lit: 'Вы уже осветили это.',
      open: 'Здесь уже открыто.',
      used: 'Это уже сделано.',
      taken: 'Это уже у вас.',
      echo: 'Это место уже отозвалось. Отзвук записан в журнал.',
      empty: 'Больше ничего нового здесь не видно.',
    })[kind] || 'Это уже сделано.';
  }
  /** clues or contents on this object that are gated by a condition that is not true now (another time or phase) */
  phaseLeft(objId) {
    const o = this.objects[objId]; if (!o) return null;
    const cur = this.s.objStates[objId] || o.state || null;
    const states = o.states || {};
    for (const [st, S] of Object.entries(states)) {
      if (st === cur) continue;
      if (S.when && this.cond(S.when)) continue; // would already be active
      const clues = S.clues || [];
      const contents = (S.container && S.container.contents) || [];
      const pendingClue = clues.some(id => !this.s.clues[id]);
      const pendingThing = contents.some(x => (x.type === 'clue' && !this.hasClue(x.id)) || (x.type === 'item' && !this.hasItem(x.id) && !this.s.usedUp.includes(x.id)));
      if (pendingClue || pendingThing) return { state: st, later: true };
    }
    // 1.3: clues that show on this object only in another phase of the day
    for (const id of [...(o.clues || []), ...((states[cur] || {}).clues || [])]) {
      const d = typeof id === 'string' && this.clueDefs[id];
      if (d && d.phases && !this.s.clues[id] && !d.phases.includes(this.phase())) return { later: true, clue: id, phases: d.phases, text: d.phaseText || null };
    }
    // time/event gated clues listed on the object with a when/cond that fails now
    for (const c of (o.clues || [])) {
      const def = typeof c === 'string' ? { id: c } : c;
      if (def.when && !this.cond(def.when) && def.id && !this.s.clues[def.id]) return { later: true, clue: def.id };
    }
    return null;
  }
  objectExhausted(objId) {
    const v = this.objView(objId), c = this.containerView(objId);
    if (this.pendingClues(objId).length) return false;
    if (c && (c.locked || (c.kind === 'dark' && !c.open && !this.s.lit[this.cKey(objId)]))) return false;
    if (c && c.contents && c.contents.some(x => !x.taken)) return false;
    if (v.actions && v.actions.some(a => !this.s.actDone[`${objId}:${v.state}:${a.i}`] && (a.clues || a.doc || a.to || a.puzzle || a.go))) return false;
    if (v.lupa && !this.s.flags['lupa.' + objId]) return false;
    if (v.examine && v.examine.back && v.examine.back.clue && !this.s.clues[v.examine.back.clue]) return false;
    return true;
  }
  doneKind(objId) {
    const k = this.cKey(objId), c = this.cDef(objId);
    if (c && c.kind === 'dark' && this.s.lit[k]) return 'lit';
    if (c && (c.lock || c.code) && this.s.open[k]) return 'open';
    if (this.pendingClues(objId).length === 0 && (this.objects[objId].clues || []).length) return 'clue';
    return 'empty';
  }
  /** if the interaction is finished, a short in-world line; null if there is still something to do */
  alreadyDone(objId) {
    if (!objId || !this.objects[objId]) return null;
    if (this.isSleepSpot(objId)) return null;   // a bed is never «done»: one can always lie down there
    if (!this.objectExhausted(objId)) return null;
    const later = this.phaseLeft(objId);
    // first tap still opens when there is something to do now. A clue that only shows in another
    // phase is announced at once (when to come back), without a false "the thing is here" look.
    if (!(this.s.inspectN && this.s.inspectN[objId]) && !later) return null;
    const kind = later ? 'later' : this.doneKind(objId);
    return { done: true, kind, later: !!later, text: this.alreadyLine(kind, objId), review: this._canReview(objId) };
  }
  _canReview(objId) {
    const o = this.objects[objId] || {}, v = this.objView(objId);
    return !!(o.doc || v.examine || (v.container && v.container.kind && this.s.open[this.cKey(objId)]));
  }

  // ---------- finale ----------
  groupsFound() {
    const g = new Set(); for (const id of this.s.order) { const c = this.clueDefs[id]; if (c && c.group) g.add(c.group); } return g;
  }
  canAnswer() {
    const F = this.p.finale;
    if (this.s.outcome) return { ok: false, reason: 'closed' };
    const n = this.clueCount(), groups = this.groupsFound();
    const missing = F.requiredGroups.filter(x => !groups.has(x));
    if (n < F.minCluesBeforeAnswer || missing.length) return { ok: false, reason: 'gate', n, need: F.minCluesBeforeAnswer, missing: missing.map(m => F.groupLabels[m]) };
    const gate = this.s.attempts.gate;
    if (gate) {
      const newClues = n - gate.clues, newSlots = this.lockedSlots() - gate.slots;
      if (newClues < F.retryGate.newClues && newSlots < F.retryGate.newProfileSlots) return { ok: false, reason: 'retry', newClues, needClues: F.retryGate.newClues };
    }
    return { ok: true, left: this.attemptsMax() - this.s.attempts.used };
  }
  attemptsMax() { return this.s.attempts.easy ? this.p.finale.easyMode.attempts : this.p.finale.attempts; }
  resolve(workText, heroText) { return resolveAnswer(this.catalog, workText, heroText, this.p.finale.fuzzy); }
  async submit(workId, heroId) {
    const can = this.canAnswer(); if (!can.ok) return { error: can };
    const salt = this.c.answerSalt;
    const ok = ('sha256:' + await answerHash(salt, workId, heroId)) === this.c.answerHash;
    const workOk = ('sha256:' + await workHash(salt, workId)) === this.c.workHash;
    const A = this.s.attempts;
    A.used++; A.history.push({ workId, heroId, ok, workOk, t: this.s.time });
    if (ok) {
      this.s.outcome = { kind: 'solved', attempt: A.used, workId, heroId, at: this.s.time };
      this.s.outcome.accuracy = this.boardAccuracy();
      this.recordArchiveAccuracy();
      this.save(); this.emit('outcome', this.s.outcome);
      return { ok: true };
    }
    A.gate = { clues: this.clueCount(), slots: this.lockedSlots() };
    this.s.stuck.wrongPts = (this.s.stuck.wrongPts || 0) + (this.p.hints.detector.wrongAttemptPts || 2);
    if (A.used >= this.attemptsMax()) { this.close(); return { ok: false, closed: true }; }
    this.save();
    return { ok: false, left: this.attemptsMax() - A.used };
  }
  close() {
    const half = this.s.attempts.history.some(h => h.workOk);
    this.s.outcome = { kind: half ? 'half' : 'unsolved', attempt: null, at: this.s.time };
    this.s.outcome.accuracy = this.boardAccuracy();
    this.recordArchiveAccuracy();
    this.save(); this.emit('outcome', this.s.outcome);
  }
  giveUp() { this.close(); }
  async debrief() {
    const o = this.s.outcome; if (!o) throw new Error('no outcome');
    const salt = this.c.answerSalt;
    const raw = o.kind === 'solved' ? await keyBytesFor(salt, o.workId, o.heroId) : xor(unb64(this.p.finale.seal), await sealMask(salt));
    return decryptJSON(this.p.debriefText, raw);
  }
  quality() {
    const Q = this.p.finale.quality;
    const keySeen = new Set(); let other = 0;
    for (const id of this.s.order) {
      const c = this.clueDefs[id]; if (!c || id.startsWith('obs.')) continue;
      if (c.key) keySeen.add(c.keyGroup || id); else other++;
    }
    const keyPts = Math.min(Q.keyCount, keySeen.size) * Q.keyClue;
    const otherPts = Math.min(Q.otherMax, other * Q.otherClue);
    const slotsN = this.lockedSlots(), slotsTotal = this.boardTotal();
    const acc = this.boardAccuracy();
    const wrong = acc.wrong;
    // board logic: points follow the share of questions answered with the right clue (accuracy); a committed miss also costs
    const profilePts = Math.max(0, Math.round((Q.profileMax * (slotsTotal ? acc.correct / slotsTotal : 0) - Math.floor(wrong / 2)) * 10) / 10);
    const o = this.s.outcome;
    const attPts = o && o.kind === 'solved' ? (Q.attempts[o.attempt - 1] ?? 0) : 0;
    const selfPts = Math.max(0, Q.selfReliance.start + this.s.hints.penalty);
    const total = Math.round(keyPts + otherPts + profilePts + attPts + selfPts);
    const rank = this.p.finale.ranks.find(([min]) => total >= min)[1];
    return { keyPts, keyN: keySeen.size, keyCount: Q.keyCount, otherPts, otherN: other, profilePts, slotsN, slotsTotal, boardWrong: wrong, accuracy: acc, attPts, selfPts, total, rank };
  }

  // ---------- save ----------
  save() { this.emit('save', this.s); }
}
