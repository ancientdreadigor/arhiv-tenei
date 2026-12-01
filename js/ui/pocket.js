// The bag: things that are not clues but help to find them, lying on cloth (a worn leather satchel in Petersburg,
// an embroidered linen torba in the village). Short tap selects a thing (it lifts, glows, and can be turned in the palm).
// Tap it again, tap the cloth or press Esc to put it down. Tap a second thing to combine it with the selected one
// (same recipes, sound and animation as drag-and-drop). Drag remains a second method. Long-press or the small
// «Смотреть» button opens a close-up inspect without combining. The selection stays when the bag closes.
// No text says what goes where.
import { el, toast, shake, closeSheet, sheetOpen, openSheet } from './common.js';
import { buildExamine } from './examine.js';
import { doUse, render as renderInspect } from './inspect.js';
import { playProcess, burst, calm } from './fx.js';

let ctx = null, busy = false;
const hash = s => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return (h >>> 0) / 4294967296; };
const box = () => document.getElementById('pocket');

export function openPocket(app, opt = {}) {
  ctx = opt;
  const b = box();
  const was = !b.classList.contains('hidden');
  b.classList.remove('hidden', 'closing');
  if (opt.forObj) closeSheet();
  if (!was) { app.audio.sfx('sfx.bag.open'); b.classList.remove('opening'); void b.offsetWidth; b.classList.add('opening'); }
  draw(app);
}
export function closePocket(app) {
  const b = box(); if (!b || b.classList.contains('hidden')) { ctx = null; return; }
  ctx = null;
  if (app && app.audio) app.audio.sfx('sfx.bag.close');
  if (calm()) { b.classList.add('hidden'); return; }
  b.classList.add('closing');
  setTimeout(() => { if (b.classList.contains('closing')) b.classList.add('hidden'); b.classList.remove('closing'); }, 220);
}
export const pocketOpen = () => { const b = box(); return !!b && !b.classList.contains('hidden') && !b.classList.contains('closing'); };

/** select / deselect with feedback; the selection is the thing in hand */
export function select(app, id) {
  const g = app.game, prev = g.s.hand;
  if (id === prev) return;
  g.setHand(id || null);
  app.audio.sfx(id ? 'sfx.select' : 'sfx.deselect');
}

export function draw(app) {
  const g = app.game, b = box();
  if (!b || b.classList.contains('hidden')) return;
  const theme = document.body.dataset.theme || 'petersburg';
  b.innerHTML = '';
  b.className = b.className.replace(/\bbag-\S+/g, '').trim();
  b.classList.add('bag', 'bag-' + theme);
  const title = (app && app.theme && app.theme.pocket) || (theme === 'winter' ? 'Торба' : 'Сумка');
  b.append(el('div', { class: 'bag-flap' }, el('b', {}, title),
    el('span', { class: 'bag-sub small' }, ctx && ctx.forObj ? 'Выберите вещь.' : g.s.inv.length ? '' : 'Пусто.'),
    el('button', { class: 'pk-close', type: 'button', 'aria-label': 'Закрыть', onclick: () => closePocket(app) }, '×')));
  const bed = el('div', { class: 'bag-bed', role: 'listbox', 'aria-label': title });
  bed.addEventListener('click', e => { if (e.target === bed && g.s.hand && !(ctx && ctx.forObj)) { select(app, null); } });
  g.s.inv.forEach((id, i) => {
    const it = g.item(id), j = hash(id), rot = Math.round((j - 0.5) * 18);
    const cut = app.cutUrl(it.img);
    const used = g.itemUsed && g.itemUsed(id);
    const t = el('button', { class: 'pk-item bi' + (g.s.hand === id ? ' sel' : '') + (it.lit ? ' lit' : '') + (cut ? ' cut' : '') + (used ? ' used' : ''), type: 'button', role: 'option', 'data-id': id,
      'aria-selected': g.s.hand === id ? 'true' : 'false', 'aria-pressed': g.s.hand === id ? 'true' : 'false', title: it.title, style: { '--rot': rot + 'deg', '--i': i } },
      el('span', { class: 'ring' }),
      el('span', { class: 'tpic', style: { backgroundImage: `url(${cut || app.itemUrl(it.img, true)})` } }),
      el('span', { class: 'tshadow' }),
      el('span', { class: 'tlbl' }, it.title),
      used ? el('span', { class: 'bi-used', 'aria-hidden': 'true' }, '✓') : null);
    const look = el('button', { class: 'pk-look', type: 'button', 'aria-label': 'Смотреть: ' + it.title, title: 'Смотреть', onclick: ev => { ev.stopPropagation(); inspectItem(app, id); } }, 'Смотреть');
    const wrap = el('div', { class: 'bi-wrap' + (g.s.hand === id ? ' sel' : '') + (used ? ' used' : '') }, t, look);
    wireItem(app, t, id);
    bed.append(wrap);
  });
  b.append(bed);
  const info = el('div', { class: 'bag-info' });
  if (g.s.hand && g.hasItem(g.s.hand)) {
    const it = g.item(g.s.hand);
    // the chosen thing lies in the palm: drag to turn it (no turn button)
    info.append(buildExamine(app, { ...(it.examine || {}), img: it.img }, { compact: true }),
      el('div', { class: 'bi-txt' }, el('b', {}, it.title), el('span', { class: 'small' }, it.text || '')),
      el('div', { class: 'bi-acts' },
        el('button', { class: 'pbtn small', type: 'button', id: 'pk-look-hand', onclick: () => inspectItem(app, g.s.hand) }, 'Смотреть'),
        el('button', { class: 'pbtn small', type: 'button', id: 'pk-drop', onclick: () => { select(app, null); } }, 'Положить')));
  }
  b.append(info);
}

function wireItem(app, node, id) {
  const g = app.game;
  let st = null;
  node.addEventListener('pointerdown', e => {
    if (busy || e.button > 0) return;
    st = { x: e.clientX, y: e.clientY, drag: false, pid: e.pointerId };
    st.hold = setTimeout(() => {
      if (!st || st.drag) return;
      st.held = true;
      inspectItem(app, id);
    }, 450);
  });
  node.addEventListener('pointermove', e => {
    if (!st || st.pid !== e.pointerId) return;
    if (!st.drag && Math.hypot(e.clientX - st.x, e.clientY - st.y) > 9 && !(ctx && ctx.forObj)) {
      if (st.hold) { clearTimeout(st.hold); st.hold = null; }
      st.drag = true; node.setPointerCapture(e.pointerId);
      st.ghost = el('div', { class: 'bag-ghost' }, el('span', { class: 'tpic', style: { backgroundImage: node.querySelector('.tpic').style.backgroundImage } }));
      document.body.append(st.ghost); node.classList.add('dragging'); app.audio.sfx('sfx.select');
    }
    if (st.drag) {
      st.ghost.style.left = e.clientX + 'px'; st.ghost.style.top = e.clientY + 'px';
      const over = targetAt(e.clientX, e.clientY, id);
      document.querySelectorAll('.bi.drop').forEach(n => n !== over && n.classList.remove('drop'));
      if (over) over.classList.add('drop');
    }
  });
  const end = e => {
    if (!st) return;
    const s = st; st = null;
    if (s.hold) clearTimeout(s.hold);
    if (s.held) { node.dataset.inspected = '1'; setTimeout(() => delete node.dataset.inspected, 0); return; }
    if (!s.drag) return;
    s.ghost.remove(); node.classList.remove('dragging');
    document.querySelectorAll('.bi.drop').forEach(n => n.classList.remove('drop'));
    if (e.type === 'pointercancel') return;
    const over = targetAt(e.clientX, e.clientY, id);
    if (over) combine(app, id, over.dataset.id, node, over);
    node.dataset.dragged = '1'; setTimeout(() => delete node.dataset.dragged, 0);
  };
  node.addEventListener('pointerup', end); node.addEventListener('pointercancel', end);
  node.addEventListener('click', () => { if (node.dataset.dragged || node.dataset.inspected || busy) return; tapItem(app, id, node); });
}

function targetAt(x, y, self) {
  const n = document.elementsFromPoint(x, y).map(e => e.closest && e.closest('.bi')).find(e => e && e.dataset.id !== self);
  return n || null;
}

function tapItem(app, id, node) {
  const g = app.game;
  if (ctx && ctx.forObj) {
    const { forObj, hs } = ctx;
    g.setHand(id); closePocket(app);
    renderInspect(app, forObj, hs, g.objView(forObj), null);
    const r = doUse(app, forObj, hs, id);
    g.setHand(null);                 // used or not, the thing goes back into the bag
    return r;
  }
  if (g.s.hand === id) { select(app, null); return; }
  if (g.s.hand && g.s.hand !== id) {
    const nodeA = document.querySelector('.bi[data-id="' + g.s.hand + '"]');
    return combine(app, g.s.hand, id, nodeA, node);
  }
  select(app, id);
  if (sheetOpen()) closePocket(app); // a close-up is open: the next tap on its picture uses the thing
}

/** close-up inspect without selecting for combine: long-press or the «Смотреть» button */
function inspectItem(app, id) {
  const g = app.game, it = g.item(id); if (!it) return;
  const wrap = el('div', { class: 'bag-inspect' },
    el('h3', {}, it.title),
    buildExamine(app, { ...(it.examine || {}), img: it.img }, { compact: false }),
    el('p', { class: 'small' }, it.text || ''),
    el('button', { class: 'pbtn small', type: 'button', onclick: () => closeSheet() }, 'Закрыть'));
  openSheet(wrap);
}


/** drag one thing onto another */
export async function combine(app, a, b, nodeA, nodeB) {
  const g = app.game;
  const A = g.item(a), B = g.item(b);
  const rule = (A.combine || []).find(r => r.with === b) || (B.combine || []).find(r => r.with === a);
  if (!rule) {
    app.audio.sfx('sfx.usefail'); shake(nodeB || nodeA);
    toast('Ничего не выходит.', 1600, { kind: 'warn' });
    return { nope: true };
  }
  busy = true;
  try { await combineAnim(app, a, b, rule, nodeA, nodeB); } finally { busy = false; }
  const r = g.combineItems(a, b);
  if (r.ok) {
    app.audio.sfx('sfx.combine');
    g.setHand(null);                 // a successful combine clears the selection
    toast(r.text, 3200, { kind: 'item', img: app.itemUrl(g.item(r.made).img, true) });
    app.updateCounts(); draw(app);
    const made = document.querySelector(`.bi[data-id="${r.made}"]`);
    if (made) { made.classList.add('born'); const q = made.getBoundingClientRect(); burst(q.left + q.width / 2, q.top + q.height / 2, 14); }
  }
  return r;
}

async function combineAnim(app, a, b, rule, nodeA, nodeB) {
  const g = app.game, bed = document.querySelector('.bag-bed');
  if (!bed) return;
  // the thing that gets lit sits in the middle; the striker (match, flint) does its job next to it
  const lit = (rule.consume || [])[0] || b, striker = lit === a ? b : a;
  const host = el('div', { class: 'combine-fx' });
  const litCut = app.cutUrl(g.item(lit).img) || app.itemUrl(g.item(lit).img, false);
  host.append(el('img', { class: 'cf-base', src: litCut, alt: '' }));
  bed.append(host);
  const tool = rule.tool ? app.fxUrl(rule.tool) : (app.cutUrl(g.item(striker).img) || app.itemUrl(g.item(striker).img, false));
  const S = g.item(striker), L = g.item(lit), made = g.item(rule.makes) || {};
  const motion = S.motion === 'flint' ? 'flint' : 'strike';
  // the wick of the thing that gets lit, from its flame point (the base picture is centred, 70% high)
  const base = host.querySelector('.cf-base'), fl = made.flame || L.flame || [50, 8];
  await new Promise(r => base.complete ? r() : (base.onload = r, base.onerror = r));
  const hb = host.getBoundingClientRect(), bb = base.getBoundingClientRect();
  const wick = [((bb.left + bb.width * fl[0] / 100 - hb.left) / hb.width) * 100, ((bb.top + bb.height * fl[1] / 100 - hb.top) / hb.height) * 100];
  return playProcess(app, host, { motion, tool, anchor: rule.tool ? [6, 88] : S.anchor, at: [wick[0] + 6, wick[1] - 2], wick }).finally(() => host.remove());
}
