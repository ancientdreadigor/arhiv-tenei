// Turning a thing in your hands: drag to rotate on both axes (CSS 3D). Cut-out things get volume (stacked
// slices), a moving highlight and a contact shadow; paper gets two faces. Writing on the back can be a clue.
// 0.5: no turn buttons. Press and drag (mouse or finger) turns the thing; only things that can be turned get this.
import { el, openSheet } from './common.js';
import { feedbackGot } from './inspect.js';

/** the turnable thing itself; compact: inside a close-up or the bag (a tap without a drag calls onTap) */
export function buildExamine(app, spec, { compact = false, onTap = null } = {}) {
  const g = app.game;
  let rx = -10, ry = 22, seenBack = false, timer = null;
  const holder = el('div', { class: 'ex-holder' + (compact ? ' compact' : '') });
  const stage = el('div', { class: 'ex-stage', tabindex: '0', 'aria-label': 'Вещь в руках. Её можно поворачивать.' });
  const cut = spec.img && app.cutUrl ? app.cutUrl(spec.img) : '';
  const obj = el('div', { class: 'ex-obj' + (spec.paper ? ' paper ' + spec.paper : '') + (cut ? ' cutout' : '') });
  const front = el('div', { class: 'face front' }), back = el('div', { class: 'face back' });
  const shine = el('div', { class: 'shine' });
  if (cut) {
    const m = app.itemManifest[spec.img];
    obj.style.aspectRatio = `${m.cutW} / ${m.cutH}`;
    for (const k of ['maskImage', 'webkitMaskImage']) shine.style[k] = `url(${cut})`;
    front.style.backgroundImage = `url(${cut})`;
    for (let k = 1; k <= 6; k++) obj.append(el('div', { class: 'slice', style: { backgroundImage: `url(${cut})`, transform: `translateZ(${-k * 1.6}px)`, filter: `brightness(${0.55 - k * 0.05})` } }));
    back.append(el('div', { class: 'back-ghost', style: { backgroundImage: `url(${cut})` } }));
    front.append(shine);
  } else if (spec.img) {
    const url = app.itemUrl(spec.img, false);
    front.style.backgroundImage = `url(${url})`;
    back.append(el('div', { class: 'back-ghost', style: { backgroundImage: `url(${url})` } }));
    const m = app.itemManifest[spec.img];
    if (m) obj.style.aspectRatio = `${m.w} / ${m.h}`;
    front.append(shine);
  } else {
    front.append(el('div', { class: 'paper-text' }, spec.front || ''), shine);
  }
  back.append(el('div', { class: 'back-text' }, spec.back ? spec.back.text : ''));
  obj.append(front, back, el('div', { class: 'edge' }));
  const shadow = el('div', { class: 'ex-shadow' });
  stage.append(shadow, obj);
  const status = el('p', { class: 'ins-result quiet ex-status' }, ' ');
  holder.append(stage, status);
  const apply = () => {
    obj.style.transform = `rotateX(${rx}deg) rotateY(${ry}deg)`;
    obj.style.setProperty('--lx', (50 - Math.sin(ry * Math.PI / 180) * 60) + '%');
    obj.style.setProperty('--ly', (40 + Math.sin(rx * Math.PI / 180) * 50) + '%');
    shadow.style.transform = `translateX(-50%) scaleX(${0.45 + 0.55 * Math.abs(Math.cos(ry * Math.PI / 180))})`;
    const facingBack = Math.cos(ry * Math.PI / 180) * Math.cos(rx * Math.PI / 180) < -0.35;
    obj.classList.toggle('showing-back', facingBack);
    holder.dataset.side = facingBack ? 'back' : 'front';
    if (facingBack && !seenBack) {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (seenBack) return; seenBack = true;
        const r = g.examineBack(spec);
        status.textContent = r.text || ''; status.classList.remove('quiet');
        if (r.got.length) feedbackGot(app, r.got, stage); else app.audio.sfx('sfx.paper');
      }, 350);
    } else if (!facingBack) clearTimeout(timer);
  };
  let idle = true; const t0 = performance.now();
  const breathe = t => { if (!idle || !stage.isConnected) return; ry += Math.sin((t - t0) / 900) * 0.15; apply(); requestAnimationFrame(breathe); };
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches && !document.body.classList.contains('calm')) requestAnimationFrame(breathe);
  let drag = null;
  stage.addEventListener('pointerdown', e => { idle = false; stage.setPointerCapture(e.pointerId); drag = { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, moved: 0 }; obj.classList.add('dragging'); e.stopPropagation(); });
  stage.addEventListener('pointermove', e => {
    if (!drag) {
      if (e.pointerType === 'mouse' && idle) { const r = stage.getBoundingClientRect(); obj.style.translate = `${((e.clientX - r.left) / r.width - 0.5) * 10}px ${((e.clientY - r.top) / r.height - 0.5) * 10}px`; }
      return;
    }
    ry += (e.clientX - drag.x) * 0.6; rx = Math.max(-75, Math.min(75, rx - (e.clientY - drag.y) * 0.5));
    drag.moved = Math.max(drag.moved, Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0));
    drag.x = e.clientX; drag.y = e.clientY; apply();
  });
  const end = e => {
    const d = drag; drag = null; obj.classList.remove('dragging');
    if (d && d.moved < 8 && e.type === 'pointerup' && onTap) onTap(e);
  };
  stage.addEventListener('pointerup', end); stage.addEventListener('pointercancel', end);
  stage.addEventListener('keydown', e => {
    idle = false;
    if (e.key === 'ArrowLeft') ry -= 20; else if (e.key === 'ArrowRight') ry += 20; else if (e.key === 'ArrowUp') rx = Math.min(75, rx + 15); else if (e.key === 'ArrowDown') rx = Math.max(-75, rx - 15); else return;
    e.preventDefault(); apply();
  });
  holder.stop = () => { idle = false; clearTimeout(timer); };
  apply();
  return holder;
}

export function openExamine(app, spec, { title = '', onClose = null } = {}) {
  const wrap = el('div', { class: 'examine' });
  wrap.append(el('h2', {}, title));
  const h = buildExamine(app, spec);
  wrap.append(h);
  openSheet(wrap, { onClose: () => { h.stop(); if (onClose) setTimeout(onClose, 0); } });
  app.audio.sfx('sfx.rustle');
}
