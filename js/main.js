// Boot: load the case pack, wire Game <-> UI, autosave, tick loop.
import { Game } from './game.js';
import { SceneView } from './scene.js';
import { AudioManager } from './audio.js';
import { $, el, initSheet, openSheet, closeSheet, sheetOpen, toast, Subs, fly, shake, ripple, pulse } from './ui/common.js';
import { openInspect, doUse, render as renderInspect, queueFlight, queueReveal, feedbackGot, FOUND_CLUE, FOUND_ITEM, interact, tapPicture } from './ui/inspect.js';
import { openJournal } from './ui/journal.js';
import { openPocket, closePocket, draw as drawPocket, pocketOpen, select as selectItem } from './ui/pocket.js';
import { buildClueSources, cropStyle, symbol } from './ui/art.js';
import { openReader } from './ui/reader.js';
import { openBoard } from './ui/board.js';
import { openMenu, howtoContent, settingsContent } from './ui/menu.js';
import { openDebrief } from './ui/debrief.js';

// The engine is case-agnostic: every case lives in cases/<id>/ and keeps its own save.
// Save keys are archive-of-shadows:<case>:save, so saves from v0.2 (case-01) still load.
let CASE = 'case-01', BASE = `cases/${CASE}`, SAVE_KEY = `archive-of-shadows:${CASE}:save`;
const SET_KEY = 'archive-of-shadows:settings', LAST_KEY = 'archive-of-shadows:lastCase';
const saveKeyOf = id => `archive-of-shadows:${id}:save`;
function setCase(id) { CASE = id; BASE = `cases/${id}`; SAVE_KEY = saveKeyOf(id); }

// a request that cannot hang for ever: it gives up after a while and is asked again (a phone network drops requests quietly)
const getJSON = async (u, tries = 3) => {
  let err;
  for (let i = 0; i < tries; i++) {
    const ac = window.AbortController ? new AbortController() : null, t = setTimeout(() => ac && ac.abort(), 12000 + i * 6000);
    try { const r = await fetch(u, ac ? { signal: ac.signal } : undefined); if (!r.ok) throw new Error(u + ': ' + r.status); return await r.json(); }
    catch (e) { err = e; await new Promise(r => setTimeout(r, 400 * (i + 1))); }
    finally { clearTimeout(t); }
  }
  throw err;
};

async function loadPack() {
  const c = await getJSON(`${BASE}/case.json`);
  const pack = { case: c };
  await Promise.all(c.files.map(async f => { pack[f] = await getJSON(`${BASE}/${f}.json`); }));
  const [catalog, manifest, items, enc] = await Promise.all([getJSON('catalog/works.json'), getJSON(`${BASE}/assets/scene/manifest.json`), getJSON(`${BASE}/assets/items/manifest.json`), fetch(`${BASE}/${c.debrief}`).then(r => r.text())]);
  pack.debriefText = enc.trim();
  return { pack, catalog, manifest, items };
}

const app = window.__app = {
  settings: Object.assign({ sound: true, voices: true, strict: false, clean: false, oldSpelling: true, largeText: false, musicVol: 0.25 }, JSON.parse(localStorage.getItem(SET_KEY) || '{}')),
  saveSettings() { localStorage.setItem(SET_KEY, JSON.stringify(this.settings)); },
  applySettings() {
    document.body.classList.toggle('large', !!this.settings.largeText);
    $('#viewport').classList.toggle('clean', !!this.settings.clean);
    document.body.classList.toggle('calm', !!this.settings.reduceMotion);
    if (this.game) this.game.settings = this.settings;
  },
  handled: new Set(),
  sceneUrl(asset, small) {
    if (!small) return this.scene.assetUrl(asset);
    const m = data.manifest.assets[asset.split('/').pop()];
    return `${BASE}/assets/scene/${m.files['800'] || m.files['1280']}`;
  },
  itemUrl(name, thumb) { const m = data.items[name]; return m ? `${BASE}/assets/items/${thumb ? m.thumb : m.file}` : ''; },
  /** transparent cut-out of a thing (for the bag, the 3D close-up, the process animations); falls back to the photo */
  cutUrl(name) { const m = data.items[name]; return m && m.cut ? `${BASE}/assets/items/${m.cut}` : ''; },
  fxUrl(name) { return `${BASE}/assets/fx/${name}.webp`; },
  /** small picture of a clue for toasts and flying: a crop of the scene drawn on a canvas, or a symbol */
  thumbUrl(id) {
    const s = this.clueSrc && this.clueSrc[id];
    if (s && s.kind === 'item') return this.itemUrl(s.img, true);
    if (s && s.kind === 'crop') {
      const url = this.sceneUrl(this.game.nodes[s.node].asset, true);
      const im = imgCache[url] || (imgCache[url] = Object.assign(new Image(), { src: url }));
      if (im.complete && im.naturalWidth) {
        const cv = document.createElement('canvas'); cv.width = 96; cv.height = 72;
        const [x, y, w, h] = s.xywh, W = im.naturalWidth, H = im.naturalHeight;
        const cw = Math.min(W, Math.max(w * W * 1.3, h * H * 1.3 * 4 / 3, W * 0.12)), ch = cw * 3 / 4;
        const cx = Math.min(W - cw, Math.max(0, (x + w / 2) * W - cw / 2)), cy = Math.min(H - ch, Math.max(0, (y + h / 2) * H - ch / 2));
        cv.getContext('2d').drawImage(im, cx, cy, cw, ch, 0, 0, 96, 72);
        try { return cv.toDataURL('image/jpeg', 0.8); } catch (e) { /* tainted canvas: fall through */ }
      }
    }
    const sym = (s && s.sym) || (id.startsWith('voice.') ? 'voice' : 'paper');
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(symbol(sym).replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" style="color:#d9c9a8" '));
  },
  updateCounts() {
    const g = this.game; if (!g) return;
    const pc = $('#pocket-count'), bc = $('#board-count');
    pc.textContent = g.s.inv.length ? String(g.s.inv.length) : '';
    bc.textContent = g.cards().length ? String(g.cards().length) : '';
    const fc = $('#fab-count'); if (fc) fc.textContent = '';
  },
  openPocket(opt) { openPocket(this, opt); },
  /** 1.0: «Осмотреть» is a zoom-in mode (a magnifier): the scene comes closer and small writings get sharp;
   *  on a close-up the same mode is the magnifying glass. It stays on until pressed again or the place changes. */
  verb: null,
  setVerb(v, quiet = false) {
    this.verb = v && this.verb !== v ? v : null;
    const b = $('#btn-look'); b.classList.toggle('on', this.verb === 'look'); b.setAttribute('aria-pressed', this.verb === 'look' ? 'true' : 'false');
    document.body.dataset.verb = this.verb || '';
    if (this.scene && !sheetOpen()) this.scene.lookMode(this.verb === 'look');
    if (!quiet && this.audio) this.audio.sfx(this.verb ? 'sfx.select' : 'sfx.deselect');
  },
  takeVerb() { return this.verb; },
  /** the level's own look, from the case data (case.json theme block) */
  theme: null,
};
const imgCache = {};

let data, saveTimer = null, lastTick = 0, loopOn = false;

function persist(s) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { try { localStorage.setItem(SAVE_KEY, JSON.stringify(s)); } catch (e) { /* storage full or private mode */ } }, 400);
}

function startGame(saved) {
  closeSheet();
  app.audio.unlock(); app.audio.setEnabled(app.settings.sound);
  const g = app.game = window.__game = new Game(data.pack, data.catalog, saved);
  g.settings = app.settings;
  app.clueSrc = buildClueSources(g);
  app.itemManifest = data.items;
  applyTheme(data.pack.case.theme);
  app.audio.setMusicVol(app.settings.musicVol ?? 0.25);
  app.handled = new Set();
  app.subs.clear();
  closePocket();
  wire(g);
  const assets = { manifest: data.manifest, base: `${BASE}/assets/scene` };
  if (!app.scene) app.scene = new SceneView(g, assets, { onTap, onHold, onDwell, onArrow });
  else { app.scene.g = g; app.scene.assets = assets; }
  app.audio.setPack(BASE, data.pack.audio);
  $('#start').classList.add('hidden'); $('#game').classList.remove('hidden');
  // 1.1: the room comes out of the dark when a level is entered
  const gm = $('#game'); gm.classList.remove('enter'); void gm.offsetWidth; gm.classList.add('enter'); clearTimeout(gm._et); gm._et = setTimeout(() => gm.classList.remove('enter'), 1000);
  app.audio.sfx('sfx.move');
  if (app.fabOpen) app.fabOpen(false);
  app.applySettings();
  const n = g.node();
  g.s.visited[n.id] = true;
  app.scene.setLighting(g.lighting());
  app.scene.show(n, true);
  hud(); arrows(); handChip(); app.updateCounts(); app.audio.ambience(n.ambience); app.audio.music(musicFor(n.ambience));
  if (!saved) {
    const touch = matchMedia('(pointer: coarse)').matches;
    app.subs.push([{ text: 'Слепок открыт. Хозяина нет. Осмотритесь.', kind: 'thought' },
      { text: touch ? 'Проведите пальцем, чтобы осмотреться. Нажмите на вещь, чтобы рассмотреть. Стрелки в кадре подводят ближе. Задержите палец, чтобы прислушаться.'
                    : 'Перетаскивайте кадр мышью. Щелчок по вещи, чтобы рассмотреть. Стрелки в кадре подводят ближе. Долгое нажатие, чтобы прислушаться.', kind: 'world' }]);
    if (n.enterThought) app.subs.push([{ text: n.enterThought, kind: 'thought' }]);
  }
  g.checkWorld();
  if (g.s.outcome) setTimeout(() => openDebrief(app), 300);
  if (!loopOn) { loopOn = true; lastTick = performance.now(); requestAnimationFrame(loop); }
}

function loop(now) {
  const dt = Math.min(1000, now - lastTick); lastTick = now;
  if (app.game && !$('#game').classList.contains('hidden') && !document.hidden) app.game.tick(dt);
  requestAnimationFrame(loop);
}

function wire(g) {
  g.on('log', () => app._journalRedraw && app._journalRedraw());
  g.on('save', persist);
  g.on('time', () => clock());
  // 1.3: a new phase of the day: the tint changes, the clock face turns, a short line in the world
  g.on('phase', (ph, from) => {
    clock(true);
    if (from && ph !== from && !app.sleeping) app.subs.push([{ text: PHASE_LINE[ph] || '', kind: 'world' }]);
    arrows(false);
  });
  g.on('sleep', e => sleepFx(e));
  g.on('lighting', m => app.scene.setLighting(m));
  g.on('say', (lines, o) => { if (o && o.sfx) app.audio.sfx(o.sfx); app.subs.push(lines); });
  // every new clue: a picture flies to the board, a short caption, a sound (unless the opened view already did it)
  g.on('clue', c => {
    app.updateCounts(); app.redrawBoard && app.redrawBoard();
    setTimeout(() => {
      if (app.handled.has(c.id)) return;
      app.handled.add(c.id);
      app.audio.sfx('sfx.clue');
      feedbackGot(app, [c.id], null, app.lastHs);
    }, 0);
  });
  g.on('deduction', c => app.subs.push([{ text: c.card.title + '.', kind: 'thought', who: 'Мысль' }]));
  g.on('item', () => { app.updateCounts(); drawPocket(app); });
  g.on('hand', () => { handChip(); drawPocket(app); });
  g.on('note', () => { app.updateCounts(); app.redrawBoard && app.redrawBoard(); });
  g.on('notice', t => { toast(t, 5000); app.audio.sfx('sfx.paper'); });
  g.on('nav', () => arrows(false));
  g.on('presence', (p, lines) => {
    app.subs.push(lines);
    const dur = lines.reduce((s, l) => s + app.subs.dur(l), 0);
    app.scene.presenceVisual(p, Math.max(4000, dur));
  });
  g.on('hint', h => {
    if (h.world && (!h.world.node || h.world.node === g.s.node)) app.subs.push([{ text: h.world.text, kind: 'world' }]);
    if (h.text) app.subs.push([{ text: h.text, kind: 'thought', who: 'Мысль' }]);
  });
}

/** quiet music per kind of place, different for each level (procedural, no lyrics); names come from the theme */
function musicFor(amb) {
  const t = app.theme || themeOf('petersburg'), m = t.music || {};
  const inside = (m.insideAmb || ['amb.room', 'amb.stairs', 'amb.tavern', 'amb.hut', 'amb.forge', 'amb.church', 'amb.palace']).includes(amb);
  return inside ? m.inside : m.outside;
}

// ---------- per-level look (data-driven): case.json "theme" is a block; a bare string is an older pack ----------
const LEGACY_THEMES = {
  petersburg: { id: 'petersburg', pocket: 'Сумка', board: 'Доска', journal: 'Журнал', transition: 'ink', music: { inside: 'pb-room', outside: 'pb-street' } },
  winter: { id: 'winter', pocket: 'Торба', board: 'Доска', journal: 'Журнал', transition: 'snow', music: { inside: 'wn-hut', outside: 'wn-night' } },
};
function themeOf(t) { return typeof t === 'object' && t ? t : (LEGACY_THEMES[t] || LEGACY_THEMES.petersburg); }
function applyTheme(t) {
  const th = app.theme = themeOf(t);
  document.body.dataset.theme = th.id;
  const root = document.body.style;
  for (const k of [...root]) if (k.startsWith('--th-')) root.removeProperty(k);
  for (const [k, v] of Object.entries(th.vars || {})) root.setProperty(k.startsWith('--') ? k : '--th-' + k, v);
  const lab = { 'btn-pocket': th.pocket || 'Сумка', 'btn-board': th.board || 'Доска', 'btn-journal': th.journal || 'Журнал', 'btn-think': th.think || 'Подумать', 'btn-look': th.look || 'Осмотреть' };
  for (const [id, l] of Object.entries(lab)) { const b = $('#' + id); if (!b) continue; b.querySelector('.lbl').textContent = l; b.setAttribute('aria-label', l); }
}
app.applyTheme = applyTheme;

function handChip() {
  const g = app.game, box = $('#hand');
  box.innerHTML = '';
  const it = g.s.hand && g.item(g.s.hand);
  box.classList.toggle('hidden', !it);
  document.body.classList.toggle('has-hand', !!it);
  $('#viewport').classList.toggle('holding', !!it);
  $('#viewport').classList.toggle('holding-lit', !!(it && it.lit));
  app.cursorItem && app.cursorItem(it ? (app.cutUrl(it.img) || app.itemUrl(it.img, true)) : null);
  if (!it) return;
  box.append(el('span', { class: 'ticon', style: { backgroundImage: `url(${app.cutUrl(it.img) || app.itemUrl(it.img, true)})` } }), el('span', {}, 'В руке: ' + it.title.toLowerCase()),
    el('button', { type: 'button', class: 'hand-x', 'aria-label': 'Положить', onclick: () => g.setHand(null) }, '×'));
}

function hud() {
  const g = app.game, n = g.node();
  for (const [id, txt] of [['#loc-name', g.locs[n.location].title], ['#node-sub', n.subtitle || '']]) {
    const e = $(id); if (e.textContent !== txt) { e.textContent = txt; e.classList.remove('swap'); void e.offsetWidth; e.classList.add('swap'); }
  }
  clock();
}
/** 1.3: the small themed clock in the HUD: the face of the phase (sun low, sun, dusk, moon), its name, the time */
const PHASE_LINE = { morning: '(светает, начинается утро)', day: '(наступает день)', evening: '(смеркается, наступает вечер)', night: '(темнеет, наступает ночь)' };
function clock(turn = false) {
  const g = app.game, c = $('#clock'); if (!c || !g) return;
  const ph = g.phase(), lbl = g.phaseLabel(ph), t = g.timeStr();
  document.body.dataset.phase = ph;
  if (c.dataset.ph !== ph || !c.querySelector('.ck-t')) {
    c.innerHTML = '';
    c.append(el('i', { class: 'ck-ico ph-' + ph, 'aria-hidden': 'true' }), el('span', { class: 'ck-ph' }, lbl), el('span', { class: 'ck-t' }, t));
    c.dataset.ph = ph;
    if (turn) { c.classList.remove('turn'); void c.offsetWidth; c.classList.add('turn'); }
  } else c.querySelector('.ck-t').textContent = t;
  c.setAttribute('aria-label', `${lbl}, ${t}` + ((g.s.day || 0) ? `, день ${g.s.day + 1}` : ''));
  c.title = c.getAttribute('aria-label');
}
/** 1.3: sleeping until the morning: the screen goes dark, a moon sets and a sun rises, a soft breath and a dawn chord */
function sleepFx(e) {
  const calm = document.body.classList.contains('calm') || matchMedia('(prefers-reduced-motion: reduce)').matches;
  app.sleeping = true;
  app.audio.sfx('sfx.sleep');
  let v = document.getElementById('sleep-veil');
  if (!v) { v = el('div', { id: 'sleep-veil', 'aria-hidden': 'true' }, el('i', { class: 'sv-moon' }), el('i', { class: 'sv-sun' }), el('p', { class: 'sv-text' })); document.body.append(v); }
  v.querySelector('.sv-text').textContent = e.text || '';
  v.classList.remove('on', 'dawn'); void v.offsetWidth; v.classList.add('on');
  const t1 = calm ? 300 : 1700, t2 = calm ? 700 : 3300;
  setTimeout(() => { v.classList.add('dawn'); app.audio.sfx('sfx.dawn'); }, t1);
  setTimeout(() => { v.classList.remove('on', 'dawn'); app.sleeping = false; app.scene.setLighting(app.game.lighting()); clock(true); arrows(false);
    app.subs.push([{ text: `Утро. День ${app.game.s.day + 1}.`, kind: 'world' }]); }, t2);
}
app.sleepFx = sleepFx;

let labelsTimer = null;
function arrows(showLabels = true) {
  app.scene.renderArrows(app.game.exitsHere());
  if (showLabels) {
    // arrows show their names for a moment after arriving, then only on hover
    $('#game').classList.add('show-labels'); clearTimeout(labelsTimer);
    labelsTimer = setTimeout(() => $('#game').classList.remove('show-labels'), 2600);
  }
}
function onArrow(to, node) {
  const g = app.game;
  const e = g.exitsHere().find(x => x.to === to); if (!e) return;
  if (e.locked) { app.audio.sfx('sfx.locked'); shake(node); app.subs.push([{ text: e.lockedText, kind: 'thought' }]); return; }
  app.audio.sfx('sfx.tap');
  let how = null;
  if (node) {
    node.classList.add('go'); arrowRipple(node);
    const a = e.arrow || {}, r = node.getBoundingClientRect(), sc = app.scene, vr = sc.vp.getBoundingClientRect();
    const u = Math.min(1, Math.max(0, (r.left + r.width / 2 - vr.left - sc.tx) / (sc.iw * sc.s))), v = Math.min(1, Math.max(0, (r.top + r.height / 2 - vr.top - sc.ty) / (sc.ih * sc.s)));
    how = { at: [u, v], dir: a.edge === 'left' ? -1 : a.edge === 'right' ? 1 : 0, kind: a.edge || 'spot' };
  }
  goto(to, how);
}
function arrowRipple(node) {
  const d = document.createElement('i'); d.className = 'arr-ripple'; node.append(d); setTimeout(() => d.remove(), 700);
}

async function goto(to, how = null) {
  const g = app.game;
  const from = g.node();
  const exit = from.exits.find(x => x.to === to);
  if (exit && exit.transition && exit.transition.type === 'steps' && g.cond(exit.cond)) {
    if (app.stepping) return;
    app.stepping = true; try { await stepsOverlay(exit.transition); } finally { app.stepping = false; }
  }
  // 1.3: lines waiting from the old place are dropped on a change of location, but not the ones the new place has just
  // queued (a presence heard on arrival fires inside g.go and must still be spoken)
  const waiting = new Set(app.subs.q);
  const r = g.go(to);
  if (r.locked) { app.subs.push([{ text: r.text, kind: 'thought' }]); return; }
  const n = g.node();
  if (app.verb) app.setVerb(null, true);
  if (n.location !== from.location) transition();
  hud();
  // the new place's arrows are live at once: the picture may take its time on a slow network, the taps never wait for it
  arrows(true);
  app.audio.ambience(n.ambience); app.audio.music(musicFor(n.ambience));
  if (n.location !== from.location) { app.audio.sfx('sfx.steps'); app.subs.q = app.subs.q.filter(l => l.kind === 'echo' || !waiting.has(l)); }
  else app.audio.sfx('sfx.move');
  await app.scene.show(n, false, how);
  if (app.game === g && g.node() === n) g.checkWorld();
}
app.goto = goto;

/** a short level-styled wipe between places (ink, snow, steam, moonlight); off with reduced motion */
function transition() {
  const t = $('#trans'); if (!t || document.body.classList.contains('calm') || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  t.className = ''; void t.offsetWidth; t.className = 'on tr-' + ((app.theme && app.theme.transition) || 'ink');
  clearTimeout(t._tm); t._tm = setTimeout(() => { t.className = ''; }, 1300);
}

/** a writing on a wall, a sign, a scratch: only readable when you come close (look mode or zoom) */
function readWriting(w) {
  const g = app.game;
  if (!app.scene.isClose()) { app.subs.busy || app.subs.push([{ text: 'Мелко, не разобрать. Надо подойти ближе.', kind: 'thought' }]); return; }
  const r = g.readWriting(w.id);
  app.audio.sfx('sfx.paper');
  app.subs.push([{ text: w.text, kind: 'world' }]);
  const el2 = document.querySelector(`.writ[data-id="${w.id}"]`); el2 && el2.classList.add('read');
  if (r.got && r.got.length) {
    const pt = app.lastPt || { x: innerWidth / 2, y: innerHeight / 2 };
    feedbackGot(app, r.got, null, app.lastHs);
    app.updateCounts();
  }
}
app.readWriting = readWriting;

function stepsOverlay(t) {
  return new Promise(res => {
    const ov = $('#steps'), num = $('#steps-n');
    ov.classList.remove('hidden');
    const t0 = performance.now(), dur = (t.sec || 6) * 1000;
    let done = false;
    const end = () => { if (done) return; done = true; num.textContent = t.count; setTimeout(() => { ov.classList.add('hidden'); res(); }, 350); };
    ov.onclick = end; setTimeout(end, dur + 1500);   // the timer ends it even if the page was in the background and frames stopped
    let lastStep = -1;
    const fr = now => {
      if (done) return;
      const k = Math.min(1, (now - t0) / dur);
      const n = Math.round(t.count * k);
      num.textContent = n;
      const st = Math.floor(n / 40); if (st !== lastStep) { lastStep = st; app.audio.nz && app.audio.ctx && app.audio.nz(0.07, { f: 240, g: 0.2 }); }
      if (k >= 1) end(); else requestAnimationFrame(fr);
    };
    requestAnimationFrame(fr);
  });
}

// ---------- scene input ----------
let lastEmpty = 0;
function onTap(hs, x, y) {
  const g = app.game;
  if (pocketOpen()) closePocket(app);
  const wr = app.scene.hitWriting(x, y);
  if (wr && (!hs || app.scene.isClose())) { ripple(x, y, 'hit'); return readWriting(wr); }
  if (!hs) {
    ripple(x, y, 'empty');
    if (g.s.hand) { app.audio.sfx('sfx.nope'); toast('Не подходит.', 1500, { kind: 'warn' }); return; }
    if (performance.now() - lastEmpty > 4000) { lastEmpty = performance.now(); app.subs.busy || app.subs.push([{ text: 'Ничего примечательного.', kind: 'thought' }]); }
    return;
  }
  ripple(x, y, g.s.hand ? 'use' : 'hit');
  if (hs.onClick.go) return goto(hs.onClick.go);
  if (g.s.hand && hs.onClick.inspect) {
    // the selected bag thing used on the tapped spot (the tap twin of dragging it onto the scene)
    const objId = hs.onClick.inspect;
    app.lastHs = hs;
    const c = g.containerView(objId);
    if (!c || !(c.locked || c.dark)) {
      // 1.3: already done with this (the lamp is lit, the lock is open): an in-world line, nothing repeats
      const cd = g.cDef(objId), k = g.cKey(objId), it = g.item(g.s.hand) || {}, o = g.objects[objId] || {};
      let text = null;
      if (cd && cd.kind === 'dark' && it.light && g.s.lit[k]) text = o.already || g.alreadyLine('lit', objId);
      else if (cd && cd.lock && cd.lock.items.includes(g.s.hand) && g.s.open[k]) text = o.already || 'Замок уже открыт.';
      if (text) { toast(text, 2000, { kind: 'world' }); if (app.scene.paintDoneMarks) app.scene.paintDoneMarks(); return; }
      app.audio.sfx('sfx.nope'); shake($('#viewport'));
      toast('Не подходит.', 1600, { kind: 'warn' });
      return;
    }
    openInspect(app, objId, hs);
    const r = doUse(app, objId, hs, g.s.hand);
    if (r && r.ok) g.setHand(null);   // a successful use clears the selection
    if (app.scene.paintDoneMarks) app.scene.paintDoneMarks();
    return;
  }
  if (hs.onClick.inspect) {
    const objId = hs.onClick.inspect;
    app.lastHs = hs;
    const done = g.alreadyDone && g.alreadyDone(objId);
    if (done && !done.review) {
      toast(done.text, 2200, { kind: 'world' });
      if (app.scene && app.scene.paintDoneMarks) app.scene.paintDoneMarks();
      return;
    }
    if (g.objects[objId] && g.objects[objId].pickup && !(g.isSleepSpot(objId) && !g.pendingClues(objId).length)) return quickPickup(hs, objId, x, y);
    app.audio.sfx('sfx.tap');
    openInspect(app, objId, hs);
    setTimeout(() => { const r = g.tryEcho(hs, false); if (r && r.lines) closeSheet(); }, 50);
  }
  if (hs.onClick.doc) openReader(app, hs.onClick.doc);
}
/** 1.1: a plain thing or clue (items.json "pickup") is taken at once: it lifts off the picture and flies to the board
 *  or the bag, no framed close-up. Things with something to read keep the close-up (see authoring/board.py). */
function quickPickup(hs, objId, x, y) {
  const g = app.game, o = g.objects[objId];
  g.inspect(objId, hs.id, { defer: true });
  let got = [];
  const items = [];
  if (o.pickup === 'clue') got = g.collect(objId);
  else {
    const c = g.containerView(objId);
    if (c) c.contents.forEach(cx => { if (!cx.taken) { const r = g.takeContent(objId, cx.i); if (r.ok && r.type === 'item') items.push(r.id); else if (r.got) got.push(...r.got); } });
  }
  const echo = () => setTimeout(() => g.tryEcho(hs, false), 50);
  if (!got.length && !items.length) {
    app.audio.sfx('sfx.tap');
    const later = g.phaseLeft(objId);
    if (later) { toast(g.alreadyLine('later', objId), 2200, { kind: 'world' }); return echo(); }
    if (!app.subs.busy) app.subs.push([{ text: o.text || 'Больше ничего нового здесь не видно.', kind: 'world' }]);
    return echo();
  }
  app.audio.sfx('sfx.pickup');
  app.lastHs = hs;
  app.lastPt = { x, y, t: performance.now() };
  // clues: flashlight reveal on the picture, then auto-fly to the board (no bottom plashka, no second tap)
  feedbackGot(app, got, null, hs);
  const from = { left: x - 40, top: y - 40, width: 80, height: 80 };
  for (const id of items) {
    const it = g.item(id); if (!it) continue;
    toast(FOUND_ITEM, 2000, { kind: 'item', img: app.itemUrl(it.img, true) });
    queueFlight(app, from, app.cutUrl(it.img) || app.itemUrl(it.img, true), '#btn-pocket');
  }
  app.updateCounts(); drawPocket(app);
  if (o.text) app.subs.push([{ text: o.text, kind: 'world' }]);
  echo();
}
function onHold(hs) {
  const g = app.game;
  app.audio.sfx('echo');
  if (!hs || !hs.echo) { app.subs.push([{ text: 'Тишина. Ничего не отзывается.', kind: 'thought' }]); return; }
  const r = g.tryEcho(hs, true);
  if (!r) app.subs.push([{ text: 'Тишина. Ничего не отзывается.', kind: 'thought' }]);
  else if (r.silent) app.subs.push([{ text: r.silent, kind: 'thought' }]);
  else if (r.already) app.subs.push([{ text: 'Это место уже отозвалось. Отзвук записан в журнал.', kind: 'thought' }]);
}
function onDwell(hs) { if (hs && hs.dwell && !app.subs.busy) app.subs.push([{ text: hs.dwell, kind: 'thought' }]); }

// ---------- start screen ----------
function toStart() {
  $('#game').classList.add('hidden'); $('#start').classList.remove('hidden');
  if (app.audio.ctx) app.audio.ambience(null);
  $('#btn-continue').classList.toggle('hidden', !localStorage.getItem(SAVE_KEY));
  $('#start').classList.remove('listing');
}
app.toStart = toStart;
app.newGame = () => { localStorage.removeItem(SAVE_KEY); startGame(null); };
app.loadState = s => startGame(s);

async function boot() {
  initSheet();
  app.audio = new AudioManager(); app.audio.enabled = app.settings.sound; app.audio.voices = app.settings.voices !== false;
  app.subs = new Subs(app.audio);
  app.subs.onSave = (l, b) => {
    const id = app.game.saveVoice(l);
    l.saved = true; b.classList.add('saved');
    app.audio.sfx('sfx.pin');
    toast(id ? 'Голос записан на доску.' : 'Это уже на доске.', 1800, { kind: 'clue' });
    if (id) queueFlight(app, b, app.thumbUrl(id), '#btn-board');
  };
  app.applySettings();
  initCursor();
  initPhone();
  // the HUD height decides where toasts and the held-thing chip go (on a phone the place name wraps)
  const hudEl = $('#hud');
  if (hudEl && window.ResizeObserver) (ro => { ro.observe(hudEl); ro.observe($('#where')); })(new ResizeObserver(() => {
    document.documentElement.style.setProperty('--hud-h', hudEl.offsetHeight - 10 + 'px');
    const w = $('#where'); if (w) document.documentElement.style.setProperty('--where-b', Math.ceil(w.getBoundingClientRect().bottom) + 'px');   // 1.1: phone toasts sit under the place name
  }));
  // Esc: put down the selected thing first, then close the bag (capture phase: runs before the sheet's own Esc)
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !app.game || sheetOpen()) return;
    if (app.game.s.hand) { selectItem(app, null); e.stopPropagation(); return; }
    if (pocketOpen()) { closePocket(app); e.stopPropagation(); }
  }, true);
  document.addEventListener('pointerdown', e => { app.lastPt = { x: e.clientX, y: e.clientY, t: performance.now() }; }, true);
  try { app.cases = (await getJSON('cases/index.json')).cases; }
  catch (e) { app.cases = [{ id: 'case-01', number: 1, title: 'Уровень 1' }]; }
  $('#btn-new').addEventListener('click', () => {
    if (localStorage.getItem(SAVE_KEY) && !$('#btn-new').dataset.sure) { $('#btn-new').dataset.sure = '1'; $('#btn-new').textContent = 'Начать заново? Прогресс сотрётся'; return; }
    app.newGame();
  });
  $('#btn-continue').addEventListener('click', () => { try { startGame(JSON.parse(localStorage.getItem(SAVE_KEY))); } catch (e) { app.newGame(); } });
  $('#btn-howto').addEventListener('click', () => openSheet(howtoContent()));
  $('#btn-settings').addEventListener('click', () => openSheet(settingsContent(app)));
  $('#btn-cases').addEventListener('click', () => showCaseList());
  $('#btn-board').addEventListener('click', () => openBoard(app));
  $('#btn-journal').addEventListener('click', () => openJournal(app));
  $('#btn-look').addEventListener('click', () => app.setVerb('look'));
  $('#btn-menu').addEventListener('click', () => openMenu(app));
  $('#btn-pocket').addEventListener('click', () => { pocketOpen() ? closePocket(app) : openPocket(app); });
  $('#btn-think').addEventListener('click', () => {
    const r = app.game.nextHint(true);
    if (r.strict) toast('Строгий режим: подсказки выключены.');
    else if (r.none) app.subs.push([{ text: 'Кажется, всё главное уже ясно. Пора подписать папку.', kind: 'thought', who: 'Мысль' }]);
    else if (r.wait || r.max) app.subs.push([{ text: r.text || 'Надо ещё походить и посмотреть.', kind: 'thought', who: 'Мысль' },
      ...(r.point && r.point.text ? [{ text: r.point.text, kind: 'thought', who: 'Мысль' }] : [])]);
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden && app.game) localStorage.setItem(SAVE_KEY, JSON.stringify(app.game.s)); });
  const fromHash = (location.hash.match(/case-\d+/) || [])[0];
  $('#boot').classList.add('hidden');
  if (fromHash && app.cases.some(c => c.id === fromHash)) await chooseCase(fromHash);
  else showCaseList();
}

/** status of a case for the list: not started, in progress, signed */
function caseStatus(id) {
  try { const s = JSON.parse(localStorage.getItem(saveKeyOf(id)) || 'null'); if (!s) return ''; return s.outcome ? 'папка подписана' : 'в работе'; } catch (e) { return ''; }
}
function caseAccuracy(id) {
  try {
    const st = JSON.parse(localStorage.getItem('archive-of-shadows:accuracy') || 'null');
    const a = st && st.cases && st.cases[id];
    return a && a.total ? `${a.pct}%` : '';
  } catch (e) { return ''; }
}
function archiveAccuracyLine() {
  try {
    const st = JSON.parse(localStorage.getItem('archive-of-shadows:accuracy') || 'null');
    const o = st && st.overall;
    return o && o.total ? `Точность по архиву: ${o.pct}% (${o.correct} из ${o.total})` : '';
  } catch (e) { return ''; }
}
function showCaseList() {
  $('#game').classList.add('hidden'); $('#start').classList.remove('hidden');
  $('#start').classList.add('listing');
  document.body.dataset.theme = 'archive'; for (const k of [...document.body.style]) if (k.startsWith('--')) document.body.style.removeProperty(k);   // neutral look for the level list
  if (app.audio.ctx) app.audio.ambience(null);
  document.title = 'Архив теней';
  const list = $('#case-list'); list.innerHTML = '';
  for (const c of app.cases) {
    const st = caseStatus(c.id), acc = caseAccuracy(c.id);
    // 1.0: one short line per level (number and neutral title) and a difficulty mark; no long descriptions
    const b = el('button', { class: 'case-card', type: 'button', style: { '--k': list.children.length }, 'data-case': c.id, 'aria-label': `Уровень ${c.number}: ${c.title}. ${c.difficulty || ''}${acc ? '. Точность ' + acc : ''}` },
      el('span', { class: 'cc-line' }, el('span', { class: 'cc-num' }, 'Уровень ' + c.number + ':'), ' ', el('span', { class: 'cc-title' }, c.title)),
      el('span', { class: 'cc-diff d-' + (c.difficulty === 'Сложно' ? 'hard' : 'easy') }, c.difficulty || ''), el('span', { class: 'cc-status' }, st + (acc ? ' · ' + acc : '')));
    b.addEventListener('click', () => chooseCase(c.id));
    list.append(b);
  }
  const all = archiveAccuracyLine();
  let sum = document.getElementById('archive-acc');
  if (!sum) { sum = el('p', { class: 'small muted', id: 'archive-acc' }); list.after(sum); }
  sum.textContent = all;
}
let cover = null;
async function chooseCase(id) {
  const ix0 = (app.cases || []).find(x => x.id === id) || {};
  cover = null;
  if (ix0.title && !$('#start').classList.contains('hidden') && $('#start').classList.contains('listing')) {
    let th = null; try { th = (await getJSON(`cases/${id}/case.json`)).theme; } catch (e) { /* the pack load below reports it */ }
    cover = levelTransition(ix0, th);
  } else { $('#boot').classList.remove('hidden'); $('#boot').textContent = 'Загрузка…'; }
  setCase(id);
  // the pack loads while the curtain falls; the start screen changes only behind it
  try { data = (await Promise.all([loadPack(), cover ? cover.covered : null]))[0]; }
  catch (e) {
    // never leave the curtain down over a dead screen: lift it and offer to try again
    if (cover) cover.abort();
    const boot = $('#boot'); boot.classList.remove('hidden'); boot.textContent = '';
    boot.append(el('div', { class: 'boot-err' }, el('p', {}, 'Не удалось загрузить уровень. Проверьте связь.'),
      el('button', { type: 'button', class: 'btn primary', onclick: () => { boot.classList.add('hidden'); chooseCase(id); } }, 'Повторить'),
      el('button', { type: 'button', class: 'btn ghost', onclick: () => { boot.classList.add('hidden'); showCaseList(); } }, 'К списку уровней')));
    return;
  }
  localStorage.setItem(LAST_KEY, id);
  if (location.hash !== '#' + id) history.replaceState(null, '', '#' + id);
  const c = data.pack.case;
  document.title = `${c.series}. ${c.title}`;
  const ix = (app.cases || []).find(x => x.id === id) || {};
  $('#case-title').textContent = c.title;
  $('#case-num').textContent = 'Уровень ' + c.number + (ix.difficulty ? ' · ' + ix.difficulty : '');
  applyTheme(c.theme);
  $('#age-notice').textContent = c.ageNotice.replace(/^16\+\.?\s*/, '');
  $('#case-notice').textContent = c.notice;
  $('#case-frame').textContent = '';
  delete $('#btn-new').dataset.sure; $('#btn-new').textContent = 'Войти в слепок';
  document.body.dataset.case = id;
  $('#start').classList.remove('listing');
  toStart();
  $('#boot').classList.add('hidden');
  if (cover) cover.reveal();
}
app.showCaseList = showCaseList;

/** 1.1: a level opens with its own curtain (ink, snow, steam, moonlight), the level number and title, and a sound.
 *  covered: the screen is hidden (load behind it); reveal(): the curtain lifts. Reduced motion: a plain quick fade. */
function levelTransition(ix, th) {
  const ov = $('#lvl-trans'), kind = (th && th.transition) || 'ink';
  ov.className = 'lt-' + kind + ' lt-in';
  ov.dataset.theme = (th && th.id) || '';
  for (const [k, v] of Object.entries((th && th.vars) || {})) ov.style.setProperty(k.startsWith('--') ? k : '--th-' + k, v);
  ov.querySelector('.lt-num').textContent = 'Уровень ' + (ix.number || '');
  ov.querySelector('.lt-title').textContent = ix.title || '';
  const calm = document.body.classList.contains('calm') || matchMedia('(prefers-reduced-motion: reduce)').matches;
  app.audio.unlock(); app.audio.setEnabled(app.settings.sound); app.audio.stopVoice(); app.audio.sfx('sfx.level');
  const t0 = performance.now();
  const covered = new Promise(r => setTimeout(r, calm ? 60 : 340));
  let lifted = false;
  const reveal = () => {
    if (lifted) return; lifted = true; clearTimeout(guard);
    const left = Math.max(0, (calm ? 250 : 1300) - (performance.now() - t0));
    setTimeout(() => { ov.classList.remove('lt-in'); ov.classList.add('lt-out'); setTimeout(() => { ov.className = 'hidden'; }, calm ? 200 : 750); }, left);
  };
  // whatever happens to the loading, the curtain is gone after a while
  const guard = setTimeout(reveal, 25000);
  const abort = () => { lifted = true; clearTimeout(guard); ov.className = 'hidden'; };
  return { covered, reveal, abort };
}
app.levelTransition = levelTransition;

// ---------- 1.1 phone layout: the whole room fits the screen, the action buttons fold into one floating button ----------
export const PHONE_Q = '(max-width: 640px), (max-height: 500px)';
function initPhone() {
  const mq = matchMedia(PHONE_Q), fab = $('#fab'), btns = $('#hud-btns'), look = $('#btn-look'), verbs = $('#verbs');
  const setOpen = on => {
    document.body.classList.toggle('fab-open', on); fab.setAttribute('aria-expanded', on ? 'true' : 'false');
  };
  app.fabOpen = setOpen;
  const apply = () => {
    const phone = mq.matches;
    document.body.classList.toggle('phone', phone);
    if (phone && look.parentElement !== btns) btns.insertBefore(look, btns.firstChild);
    if (!phone && look.parentElement !== verbs) verbs.append(look);
    if (!phone) setOpen(false);
    if (app.scene) app.scene.fit(true);
  };
  (mq.addEventListener ? mq.addEventListener('change', apply) : mq.addListener(apply));
  apply();
  fab.addEventListener('click', e => { e.stopPropagation(); const on = !document.body.classList.contains('fab-open'); setOpen(on); app.audio.sfx('sfx.fab'); });
  // any action in the open menu folds it again; a tap elsewhere folds it too
  btns.addEventListener('click', e => { if (document.body.classList.contains('phone') && e.target.closest('.hud-btn')) setTimeout(() => setOpen(false), 120); });
  document.addEventListener('pointerdown', e => { if (document.body.classList.contains('fab-open') && !e.target.closest('#hud-btns, #fab')) setOpen(false); }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && document.body.classList.contains('fab-open')) { setOpen(false); e.stopPropagation(); } }, true);
}

// ---------- desktop cursor: high-contrast states and the held thing next to the pointer ----------
function initCursor() {
  // the custom cursor only for a real mouse: on at the first mouse move, off again on touch (hybrid laptops)
  const tag = el('div', { id: 'cursor-item', class: 'hidden', 'aria-hidden': 'true' });
  document.body.append(tag);
  const fine = on => document.body.classList.toggle('fine', on);
  if (matchMedia('(pointer: fine)').matches) fine(true);
  window.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') return;
    if (!document.body.classList.contains('fine')) fine(true);
    tag.style.transform = `translate(${e.clientX + 14}px, ${e.clientY + 14}px)`;
  }, { passive: true });
  window.addEventListener('pointerdown', e => { if (e.pointerType === 'touch') fine(false); }, { passive: true });
  app.cursorItem = url => { tag.classList.toggle('hidden', !url); if (url) tag.style.backgroundImage = `url(${url})`; };
}
boot();
