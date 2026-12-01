// A period code mechanism: digit dials on a strongbox, letter rings on a casket. Each ring is a CSS 3D drum turned
// by a swipe or the arrows. One neutral button tries the combination; the mechanism answers only "gives / does not".
import { el, openSheet, shake } from './common.js';
import { render, runProcess, objFx } from './inspect.js';

export function openCodeLock(app, objId, hs) {
  const g = app.game, v = g.objView(objId), c = v.container, code = c.code;
  const fx = objFx(app, objId) || {};
  const pos = code.rings.map(() => 0);
  const wrap = el('div', { class: 'codelock m-' + code.mech });
  wrap.append(el('h2', {}, v.title));
  const stage = el('div', { class: 'closeup cl-stage' });
  if (fx.sprite) stage.append(el('img', { class: 'mech', src: app.fxUrl(fx.sprite), alt: '' }));
  const drums = el('div', { class: 'drums', role: 'group', 'aria-label': code.mech === 'letters' ? 'Кольца с буквами' : 'Кольца с цифрами' });
  const faces = [];
  code.rings.forEach((ring, k) => {
    const n = ring.length, step = 360 / n, R = Math.round(26 / Math.tan(Math.PI / n));
    const drum = el('div', { class: 'drum', tabindex: '0', 'aria-label': `Кольцо ${k + 1}` });
    const cyl = el('div', { class: 'cyl', style: { '--R': R + 'px' } });
    ring.forEach((sym, i) => cyl.append(el('span', { class: 'face', style: { transform: `rotateX(${-i * step}deg) translateZ(${R}px)` } }, sym)));
    const set = d => { pos[k] = (pos[k] + d + n) % n; cyl.style.transform = `translateZ(${-R}px) rotateX(${pos[k] * step}deg)`; drum.setAttribute('aria-valuetext', ring[pos[k]]); app.audio.sfx('sfx.dial'); status.textContent = ' '; status.className = 'ins-result quiet'; };
    // turning: swipe up/down on the ring, wheel, keys, or the small arrows
    let y0 = null;
    drum.addEventListener('pointerdown', e => { y0 = e.clientY; drum.setPointerCapture(e.pointerId); });
    drum.addEventListener('pointermove', e => { if (y0 == null) return; const d = e.clientY - y0; if (Math.abs(d) > 22) { set(d > 0 ? -1 : 1); y0 = e.clientY; } });
    drum.addEventListener('pointerup', () => { y0 = null; }); drum.addEventListener('pointercancel', () => { y0 = null; });
    drum.addEventListener('wheel', e => { e.preventDefault(); set(e.deltaY > 0 ? 1 : -1); }, { passive: false });
    drum.addEventListener('keydown', e => { if (e.key === 'ArrowUp') { set(-1); e.preventDefault(); } else if (e.key === 'ArrowDown') { set(1); e.preventDefault(); } });
    drum.append(cyl, el('i', { class: 'drum-shade' }));
    const col = el('div', { class: 'dcol' },
      el('button', { class: 'dbtn up', type: 'button', 'aria-label': 'Повернуть вверх', onclick: () => set(-1) }, '▲'),
      drum,
      el('button', { class: 'dbtn dn', type: 'button', 'aria-label': 'Повернуть вниз', onclick: () => set(1) }, '▼'));
    drums.append(col); faces.push({ cyl, R, step });
    cyl.style.transform = `translateZ(${-R}px) rotateX(0deg)`;
  });
  stage.append(drums);
  wrap.append(stage);
  wrap.append(el('p', { class: 'ins-text' }, code.text || ''));
  const status = el('p', { class: 'ins-result quiet' }, code.jammed ? (code.jamText || ' ') : ' ');
  wrap.append(status);
  const tryBtn = el('button', { class: 'pbtn primary', type: 'button', id: 'cl-try', onclick: async () => {
    const values = pos.map((p, k) => code.rings[k][p]);
    const r = g.tryCode(objId, values);
    if (r.ok) {
      tryBtn.disabled = true;
      stage.classList.add('solved');
      await runProcess(app, stage, objId, 'dials', null);
      render(app, objId, hs, g.objView(objId), { text: r.text }, { anim: true });
      return;
    }
    app.audio.sfx(r.jammed ? 'sfx.locked' : 'sfx.usefail'); shake(drums);
    status.textContent = r.text || 'Не поддаётся.'; status.className = 'ins-result';
  } }, 'Попробовать');
  wrap.append(el('div', { class: 'actions' }, tryBtn,
    el('button', { class: 'pbtn small', type: 'button', onclick: () => render(app, objId, hs, g.objView(objId), null) }, 'Оставить')));
  openSheet(wrap);
  app.audio.sfx('sfx.tap');
}
