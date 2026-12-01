// Close look at an object: picture with a moving prop (drawer, lid, door, pocket, frame, dark corner, shelf) and
// the things inside that can be taken. No buttons sit on the thing (0.5): the picture itself is the control.
// Tap the picture = the one common interaction (take what lies in sight, open, search, feel, measure, peek);
// a thing in hand (chosen in the bag) is used on it by the same tap; the HUD verbs «Осмотреть» / «Взаимодействовать»
// pick what the next tap does; things that can be turned are turned by dragging them. No control ever hints.
import { el, openSheet, closeSheet, toast, shake } from './common.js';
import { pickupFlight, playProcess, revealClue } from './fx.js';
import { openCodeLock } from './codelock.js';
import { openReader } from './reader.js';
import { openExamine, buildExamine } from './examine.js';
import { cropStyle } from './art.js';

export function openInspect(app, objId, hs, pre) {
  const g = app.game;
  if (hs) app.lastHs = hs;
  const v = g.inspect(objId, hs && hs.id, { defer: true });
  const fresh = v.got.length > 0;
  let note = pre || null;
  const done = !fresh && g.s.inspectN[objId] > 1 && !hasNew(g, v) && g.alreadyDone(objId);
  if (!note && done) note = { text: done.text, kind: 'quiet' };
  render(app, objId, hs, v, note, { anim: false });
  feedbackGot(app, v.got, document.querySelector('.closeup'), hs);
  if (!fresh && g.s.inspectN[objId] === 1 && !v.actions.length && !v.container && !v.examine && !v.lupa) app.audio.sfx('sfx.tap');
}
function needsCloseup(g, v) {
  const c = v.container;
  if (c && (c.locked || c.dark || !c.open || (c.contents && c.contents.some(x => !x.taken)))) return true;
  if (v.actions && v.actions.length) return true;
  if (v.examine || v.lupa) return true;
  const o = g.objects[v.id] || {};
  if (o.doc) return true;
  const text = o.text || '';
  if (text && text.length > 140) return true;
  return false;
}

function hasNew(g, v) {
  const c = v.container;
  return (c && (c.locked || c.dark || !c.open || c.contents.some(x => !x.taken))) || v.actions.length > 0 || !!v.examine || g.pendingClues(v.id).length > 0;
}

/** the only words a find ever gets: short, neutral, the same for every case, no title, no hint, no buttons */
export const FOUND_CLUE = 'Добавлено в улики', FOUND_ITEM = 'В карман';

/** flashlight reveal on the location image + auto-fly to the board; no bottom plashka for clues */
export function feedbackGot(app, ids, fromEl, hs) {
  for (const id of ids || []) {
    const c = app.game.clueDefs[id];
    if (!c || app.handled.has(id)) continue;
    app.handled.add(id);
    const spot = hs || app.lastHs || null;
    queueReveal(app, id, c.card && c.card.title, spot, fromEl);
  }
  if (app.scene && app.scene.paintDoneMarks) app.scene.paintDoneMarks();
}
// reveals and flights go one after another so each is visible
let flightQ = Promise.resolve();
export function queueReveal(app, id, title, hs, fromEl) {
  const img = app.thumbUrl(id);
  flightQ = flightQ.then(() => revealClue(app, { hs, clueId: id, title, img, target: '#btn-board', box: fromEl || null })).catch(() => {});
  return flightQ;
}
export function queueFlight(app, fromEl, img, target) {
  const r = fromEl && fromEl.getBoundingClientRect ? fromEl.getBoundingClientRect() : null;
  let from = r && r.width ? { left: r.left, top: r.top, width: r.width, height: r.height } : null;
  if (!from && app.lastPt && performance.now() - app.lastPt.t < 4000) from = { left: app.lastPt.x - 48, top: app.lastPt.y - 48, width: 96, height: 96 };
  flightQ = flightQ.then(() => pickupFlight(app, from, img, target)).catch(() => {});
  return flightQ;
}

/** close-up pictures (closed / open) and motions for an object, from the case data */
export function objFx(app, objId) { return (app.game.objects[objId] || {}).fx || null; }

function picture(app, objId, hs, v) {
  const box = el('div', { class: 'closeup' });
  const img = el('div', { class: 'cimg' });
  box.append(img);
  const fx = objFx(app, objId), c = v.container;
  if (fx && (fx.closed || fx.open) && c) {
    const name = c.open && fx.open ? fx.open : fx.closed;
    Object.assign(img.style, { backgroundImage: `url(${app.fxUrl(name)})`, backgroundSize: 'cover', backgroundPosition: 'center' });
    box.classList.add('photo');
  } else if (fx && fx.sprite && c) {
    // a period mechanism in close-up: blurred surroundings, the thing itself in front with its shadow
    if (hs) Object.assign(img.style, cropStyle(app.scene.assetUrl(app.game.node().asset), hs.shape.xywh, 16 / 9, 2.4, 0.3));
    img.classList.add('blurred');
    box.append(el('img', { class: 'mech' + (c.open ? ' open' : ''), src: app.fxUrl(fx.sprite), alt: '' }));
  } else if (v.view && v.view.asset) Object.assign(img.style, { backgroundImage: `url(${app.scene.assetUrl(v.view.asset)})`, backgroundSize: 'cover', backgroundPosition: 'center' });
  else if (hs) Object.assign(img.style, cropStyle(app.scene.assetUrl(app.game.node().asset), hs.shape.xywh, 16 / 9, 1.35, 0.22));
  // a thing that can be turned is shown as itself: drag turns it, a tap (no drag) interacts
  if (v.examine) {
    box.classList.add('turnable');
    img.classList.add('blurred');
    box.append(buildExamine(app, v.examine, { compact: true, onTap: e => tapPicture(app, objId, hs, e) }));
    return box;
  }
  // tap = interact (or the HUD verb); press and hold = magnifier while held
  let on = false, holdT = null, down = null;
  const move = e => { const r = box.getBoundingClientRect(); img.style.transformOrigin = `${((e.clientX - r.left) / r.width) * 100}% ${((e.clientY - r.top) / r.height) * 100}%`; };
  const lupa = (yes, e) => { on = yes; box.classList.toggle('lupa', on); if (e) move(e); img.style.transform = on ? 'scale(2.5)' : ''; };
  box.addEventListener('pointerdown', e => {
    if (e.target.closest('.token')) return;
    down = { x: e.clientX, y: e.clientY, held: false };
    clearTimeout(holdT); holdT = setTimeout(() => { if (down) { down.held = true; lupa(true, e); } }, 450);
  });
  box.addEventListener('pointermove', e => { if (on) move(e); else if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 10) { clearTimeout(holdT); down = null; } });
  const up = e => {
    clearTimeout(holdT);
    if (!down) return;
    const d = down; down = null;
    if (d.held) { lupa(false); return; }
    if (e.type === 'pointerup' && !e.target.closest('.token')) tapPicture(app, objId, hs, e);
  };
  box.addEventListener('pointerup', up); box.addEventListener('pointercancel', up); box.addEventListener('pointerleave', e => { if (down && down.held) up(e); });
  box._lupa = lupa;
  return box;
}

function propLayer(app, objId, hs, v, anim) {
  const c = v.container; if (!c) return null;
  const g = app.game;
  const prop = el('div', { class: `prop prop-${c.kind}${c.open ? ' open' : ''}${c.locked ? ' locked' : ''}${c.dark ? ' dark' : ''}${anim ? ' anim' : ''}` });
  // no drawn shapes over the photo: the open state is a photo of its own (fx.open) or simply what lies inside
  if (c.kind === 'dark') {
    const shade = el('div', { class: 'shade' });
    prop.append(shade);
    if (!c.dark) {
      // candle light follows the finger / the mouse
      const mv = e => { const r = prop.getBoundingClientRect(); shade.style.setProperty('--lx', ((e.clientX - r.left) / r.width) * 100 + '%'); shade.style.setProperty('--ly', ((e.clientY - r.top) / r.height) * 100 + '%'); };
      prop.addEventListener('pointermove', mv); prop.addEventListener('pointerdown', mv);
    }
  }
  const tray = el('div', { class: 'tokens' });
  if (c.open) c.contents.forEach(x => {
    if (x.taken) return;
    const t = el('button', { class: 'token ' + x.type, type: 'button', 'aria-label': tokenLabel(app, x), title: tokenLabel(app, x) });
    const pic = el('span', { class: 'tpic' });
    const imgName = x.type === 'item' ? g.item(x.id).img : x.img;
    const cut = imgName && app.cutUrl(imgName);
    if (cut) { pic.style.backgroundImage = `url(${cut})`; t.classList.add('cut'); }
    else if (imgName) pic.style.backgroundImage = `url(${app.itemUrl(imgName, true)})`;
    else if (x.type === 'clue') pic.style.backgroundImage = `url(${app.thumbUrl(x.id)})`;
    t.append(pic, el('span', { class: 'tlbl' }, tokenLabel(app, x)));
    t.addEventListener('click', () => takeToken(app, objId, hs, x, t));
    tray.append(t);
  });
  prop.append(tray);
  return prop;
}

function tokenLabel(app, x) {
  const g = app.game;
  if (x.type === 'item') return g.item(x.id).title;
  if (x.type === 'clue') return g.clueDefs[x.id].card.title;
  return x.label || 'Взять';
}

function takeToken(app, objId, hs, x, node) {
  const g = app.game;
  const r = g.takeContent(objId, x.i);
  if (!r.ok) return;
  if (r.type === 'item') {
    const it = g.item(r.id);
    app.audio.sfx('sfx.pickup');
    toast(FOUND_ITEM, 2200, { kind: 'item', img: app.itemUrl(it.img, true) });
    queueFlight(app, node, app.cutUrl(it.img) || app.itemUrl(it.img, true), '#btn-pocket');
    app.updateCounts();
  } else {
    app.audio.sfx(r.type === 'state' ? 'sfx.rustle' : 'sfx.pickup');
    feedbackGot(app, r.got, node);
  }
  node.classList.add('taken');
  setTimeout(() => {
    const v2 = g.objView(objId);
    render(app, objId, hs, v2, { text: r.text });
    if (x.examine) openExamine(app, x.examine, { title: tokenLabel(app, x), onClose: () => render(app, objId, hs, g.objView(objId), null) });
    else if (r.doc) openReader(app, r.doc, () => render(app, objId, hs, g.objView(objId), null));
  }, 380);
}

export function render(app, objId, hs, v, note, opt = {}) {
  const g = app.game;
  const wrap = el('div', { class: 'inspect' });
  wrap.append(el('h2', {}, v.title));
  const pic = picture(app, objId, hs, v);
  const prop = propLayer(app, objId, hs, v, opt.anim);
  if (prop) pic.append(prop);
  wrap.append(pic);
  wrap.append(el('p', { class: 'ins-text' }, v.text));
  const c = v.container;
  if (c) {
    if (c.locked) wrap.append(el('p', { class: 'ins-state' }, c.lockText));
    else if (c.dark) wrap.append(el('p', { class: 'ins-state' }, c.darkText || 'Темно.'));
    else if (c.open && c.text && c.contents.some(x => !x.taken)) wrap.append(el('p', { class: 'ins-state' }, c.text));
    else if (c.open && c.empty && !c.contents.some(x => !x.taken)) wrap.append(el('p', { class: 'ins-state quiet' }, c.empty));
  }
  if (note && note.text) wrap.append(el('p', { class: 'ins-result' + (note.kind ? ' ' + note.kind : '') }, note.text));
  // 1.3: the level's bed (sofa, stove, bunk, cot): the only button on a close-up, it sleeps until the next morning
  if (g.isSleepSpot && g.isSleepSpot(objId)) {
    const sp = g.sleepSpot(), can = g.canSleep();
    wrap.append(el('div', { class: 'ins-sleep' },
      el('button', { type: 'button', class: 'btn sleep-btn', id: 'btn-sleep', disabled: can.ok ? null : '', onclick: () => {
        const r = g.sleep(); if (r && r.ok) { closeSheet(); } else if (r && r.text) toast(r.text, 2000, { kind: 'world' });
      } }, el('i', { class: 'ck-ico ph-night', 'aria-hidden': 'true' }), sp.label || 'Поспать до утра'),
      el('span', { class: 'small muted' }, can.ok ? `Сейчас ${g.phaseLabel().toLowerCase()}, ${g.timeStr()}. Проснётесь утром.` : (can.text || ''))));
  }
  // no buttons on the close-up: the HUD stays live above it (verbs, bag, board, journal)
  app.current = { objId, hs };
  openSheet(wrap, { onClose: () => { if (app.current && app.current.objId === objId) app.current = null; } });
}

/** one tap on the picture: the thing in hand is used on it; otherwise the HUD verb or the common interaction */
export function tapPicture(app, objId, hs, e) {
  const g = app.game;
  if (e && e.clientX != null) app.lastPt = { x: e.clientX, y: e.clientY, t: performance.now() };
  const verb = app.verb;
  if (g.s.hand) { const r = doUse(app, objId, hs, g.s.hand); if (r && r.ok && g.s.hand) g.setHand(null); return; }
  if (verb === 'look') {
    const box = document.querySelector('.closeup');
    if (box && box._lupa) { box._lupa(!box.classList.contains('lupa'), e); return; }
  }
  interact(app, objId, hs);
}


/** one generic verb: open what can be opened, otherwise do the next thing this object allows, otherwise look closer */
export function interact(app, objId, hs) {
  const g = app.game, v = g.objView(objId), c = v.container;
  // what lies in plain sight goes first: it flies from the finger to the board
  const seen = g.collect(objId);
  if (seen.length) {
    app.audio.sfx('sfx.tap');
    render(app, objId, hs, g.objView(objId), null);
    feedbackGot(app, seen, null, hs);
    return;
  }
  const pending = v.actions.find(a => !g.s.actDone[`${objId}:${v.state}:${a.i}`] || a.variants);
  if (c && !c.open && c.kind !== 'shelf') {
    // a blocked container lets a hand-only alternative (feeling in the dark, prying with fingers) happen instead
    if ((c.locked || c.dark) && pending && !g.s.hand) return doAction(app, objId, hs, pending.i);
    return doOpen(app, objId, hs);
  }
  if (pending) return doAction(app, objId, hs, pending.i);
  if (v.lupa && !g.s.flags['lupa.' + objId]) {
    g.s.flags['lupa.' + objId] = true;
    const got = g.grant(v.lupa.clues || []); g.save();
    app.audio.sfx('sfx.tap');
    render(app, objId, hs, g.objView(objId), { text: v.lupa.text });
    feedbackGot(app, got, document.querySelector('.closeup'));
    return;
  }
  app.audio.sfx('sfx.tap');
  const pic = document.querySelector('.closeup'); pic && pic.classList.remove('nudge'); void (pic && pic.offsetWidth); pic && pic.classList.add('nudge');
  render(app, objId, hs, g.objView(objId), { text: 'Ничего нового.', kind: 'quiet' });
}
async function doOpen(app, objId, hs) {
  const g = app.game;
  const v0 = g.objView(objId);
  if (v0.container && v0.container.code && !v0.container.open) return openCodeLock(app, objId, hs);
  const r = g.openContainer(objId);
  const pic = document.querySelector('.closeup');
  if (r.code) return openCodeLock(app, objId, hs);
  if (r.locked || r.dark) {
    app.audio.sfx(r.sfx || 'sfx.nope'); shake(pic);
    toast(r.locked ? 'Заперто.' : 'Темно, ничего не видно.', 1800, { kind: 'warn' });
    return;
  }
  const fx = objFx(app, objId);
  // 1.1: every opening has its own sound and a short motion, also for things without close-up photos
  if (r.sfx) app.audio.sfx(r.sfx);
  else if (!r.lit) app.audio.sfx(OPEN_SFX[v0.container.kind] || 'sfx.drawer');
  if (pic && fx && !r.lit) await runProcess(app, pic, objId, fx.search ? 'search' : 'open', null);
  render(app, objId, hs, g.objView(objId), r.lit ? { text: 'Стало светлее.' } : null, { anim: true });
  if (!r.lit) { const p2 = document.querySelector('.closeup'); if (p2) p2.classList.add('opened', 'op-' + (v0.container.kind || 'drawer')); }
}
const OPEN_SFX = { drawer: 'sfx.drawer', lid: 'sfx.box', door: 'sfx.door', pocket: 'sfx.rustle', search: 'sfx.rustle', shelf: 'sfx.pickup' };

/** the action itself on the close-up: tool sprite over the close-up photos */
export function runProcess(app, pic, objId, motion, itemId) {
  const g = app.game, fx = objFx(app, objId) || {}, it = itemId ? g.item(itemId) : null;
  const spec = { motion, at: fx.at || [50, 55], bg: fx.closed ? app.fxUrl(fx.closed) : null, bgOpen: fx.open ? app.fxUrl(fx.open) : null };
  if (fx.sprite) { spec.bg = null; spec.bgOpen = null; }
  if (it && motion !== 'open' && motion !== 'search') { spec.tool = app.cutUrl(it.img) || app.itemUrl(it.img, false); spec.anchor = it.anchor; spec.flame = it.flame; }
  if (motion === 'light') { spec.bg = null; spec.bgOpen = null; spec.at = [50, 86]; }
  pic.classList.add('busy');
  return playProcess(app, pic, spec).finally(() => pic.classList.remove('busy'));
}

export function doUse(app, objId, hs, itemId) {
  const g = app.game;
  const it = g.item(itemId);
  const before = g.objView(objId).container;
  const r = g.useItem(itemId, objId);
  const pic = document.querySelector('.closeup');
  if (r.already) {
    toast(r.text || 'Это уже сделано.', 2000, { kind: 'world' });
    if (app.scene && app.scene.paintDoneMarks) app.scene.paintDoneMarks();
    return r;
  }
  if (!r.ok) {
    app.audio.sfx(r.sfx && r.sfx !== 'sfx.nope' ? r.sfx : 'sfx.usefail');
    if (pic) shake(pic);
    toast(r.text || 'Не подходит.', 2000, { kind: 'warn' });
    return r;
  }
  const o = g.objects[objId], lockMotion = before && o.container && o.container.lock && o.container.lock.motion;
  const motion = (before && before.dark && it.light) ? 'light' : (lockMotion && lockMotion[itemId]) || (before && before.locked ? (it.motion && it.motion !== 'none' ? it.motion : null) : null);
  const show = () => render(app, objId, hs, g.objView(objId), { text: r.text }, { anim: true });
  if (pic && motion) runProcess(app, pic, objId, motion, itemId).then(show);
  else { if (r.sfx) app.audio.sfx(r.sfx); show(); }
  return r;
}

function doAction(app, objId, hs, i) {
  const g = app.game;
  const r = g.act(objId, i);
  if (r.puzzle) return openPuzzle(app, objId, hs, i, r.puzzle);
  after(app, objId, hs, r, g.objView(objId).actions.find(a => a.i === i) || {});
}

function after(app, objId, hs, r, a) {
  const g = app.game;
  app.audio.sfx(r.sfx || 'sfx.tap');
  if (r.go) { closeSheet(); app.goto(r.go); return; }
  if (r.steps) app.subs.push([{ text: Array.from({ length: r.steps }, (_, k) => k + 1).join('... ') + '.', kind: 'thought' }]);
  const anim = (g.objects[objId].actions || []).some(x => x.anim === 'peel');
  const show = () => {
    render(app, objId, hs, g.objView(objId), r.text ? { text: r.text } : (r.got && r.got.length ? null : { text: 'Ничего нового.', kind: 'quiet' }), { anim: true });
    if (anim) document.querySelector('.closeup') && document.querySelector('.closeup').classList.add('peel');
    feedbackGot(app, r.got, document.querySelector('.closeup'));
  };
  if (r.doc) { feedbackGot(app, r.got, document.querySelector('.closeup')); r.got = []; openReader(app, r.doc, show); return; }
  show();
}

function openPuzzle(app, objId, hs, i, pz) {
  const g = app.game;
  const wrap = el('div', { class: 'puz' });
  const seq = [];
  const info = el('p', { class: 'ins-result' }, pz.text);
  const shuffled = [...pz.steps].sort(() => Math.random() - 0.5);
  const btns = el('div', { class: 'puz' });
  const draw = () => {
    btns.innerHTML = '';
    for (const st of shuffled) btns.append(el('button', { class: 'pbtn' + (seq.includes(st.id) ? ' on' : ''), type: 'button', disabled: seq.includes(st.id), onclick: () => {
      seq.push(st.id);
      const k = seq.length - 1;
      if (pz.order[k] !== st.id) { seq.length = 0; info.textContent = pz.fail; app.audio.sfx('sfx.nope'); shake(btns); draw(); return; }
      app.audio.sfx('sfx.rustle');
      if (seq.length === pz.order.length) { const r = g.act(objId, i, true); r.text = [pz.ok, r.text].filter(Boolean).join(' '); after(app, objId, hs, r, {}); return; }
      draw();
    } }, st.label));
  };
  wrap.append(el('h2', {}, pz.title), info, btns, el('button', { class: 'pbtn small', type: 'button', onclick: () => render(app, objId, hs, g.objView(objId), null) }, 'Оставить как есть'));
  draw();
  openSheet(wrap);
}
