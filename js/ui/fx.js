// Visual effects: the pickup flight (a found thing lifts, glows and flies to the board or the bag), the process
// animations (a tool sprite does the job on a close-up photo: key turns, poker hooks, knife pries, flame spreads,
// hand searches a pocket) and small particle effects. Everything is skipped quickly under reduced motion.
import { el } from './common.js';

export const calm = () => document.body.classList.contains('calm') || matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = ms => new Promise(r => setTimeout(r, ms));
const center = r => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

/** pickup flight. from: element or rect; img: url; target: selector of a HUD button. Resolves on landing. */
export function pickupFlight(app, from, img, target, { sound = true } = {}) {
  let t = document.querySelector(target);
  // 1.1: on a phone the HUD buttons fold into one floating button; things then fly into it
  if (t && !t.getClientRects().length) t = document.querySelector('#fab') || t;
  if (!t || !img) return Promise.resolve();
  const fr = from && from.getBoundingClientRect ? from.getBoundingClientRect() : from && from.width ? from
    : { left: innerWidth / 2 - 50, top: innerHeight / 2 - 50, width: 100, height: 100 };
  const a = center(fr), b = center(t.getBoundingClientRect());
  const size = Math.max(64, Math.min(120, Math.min(fr.width, fr.height) || 96));
  document.body.classList.add('fx-raise');
  if (!calm()) { const pp = el('i', { class: 'pick-pop', style: { left: a.x + 'px', top: a.y + 'px' } }); document.body.append(pp); setTimeout(() => pp.remove(), 600); }
  const fly = el('div', { class: 'flyer', style: { width: size + 'px', height: size + 'px', left: (a.x - size / 2) + 'px', top: (a.y - size / 2) + 'px' } },
    el('div', { class: 'fl-glow' }), el('img', { src: img, alt: '' }));
  document.body.append(fly);
  const done = () => {
    fly.remove(); document.body.classList.remove('fx-raise');
    t.classList.remove('bump'); void t.offsetWidth; t.classList.add('bump');
    const cnt = t.querySelector('.count'); if (cnt) { cnt.classList.remove('tick'); void cnt.offsetWidth; cnt.classList.add('tick'); }
    burst(b.x, b.y, 10);
    if (sound) app.audio.sfx('sfx.land');
    setTimeout(() => t.classList.remove('bump'), 900);
  };
  if (calm() || !fly.animate) { setTimeout(done, 250); return wait(260); }
  if (sound) app.audio.sfx('sfx.whoosh');
  // 1) lift and highlight, 2) arc to the button and shrink into it
  const dx = b.x - a.x, dy = b.y - a.y, peak = -Math.max(80, Math.abs(dx) * 0.35);
  const frames = [{ transform: 'translate(0,0) scale(1) rotate(0deg)', offset: 0 }, { transform: 'translate(0,-26px) scale(1.35) rotate(-4deg)', offset: 0.32 }, { transform: 'translate(0,-30px) scale(1.4) rotate(3deg)', offset: 0.42 }];
  for (let k = 1; k <= 10; k++) {
    const u = k / 10, x = dx * u, sc = 1.4 - 1.1 * u;
    let y = -30 * (1 - u) + dy * u + peak * 4 * u * (1 - u);
    y = Math.max(y, 6 + size * sc / 2 - a.y);          // never leave the screen at the top
    frames.push({ transform: `translate(${x}px,${y}px) scale(${sc}) rotate(${3 + u * 14}deg)`, offset: 0.42 + 0.58 * u, opacity: u > 0.92 ? 0.6 : 1 });
  }
  const an = fly.animate(frames, { duration: 980, easing: 'cubic-bezier(.35,.05,.3,1)', fill: 'forwards' });
  return an.finished.then(done, done);
}


/**
 * Flashlight reveal of a found clue ON the location image (not a bottom plashka).
 * The scene darkens around the hotspot, a themed spotlight and gleam light the crop,
 * a short label sits near the spot (readable on a phone, auto-dismisses), then the clue
 * lifts off from that exact spot and flies to the board button. Overlay lives on #stage
 * so it tracks the scene's fit, pan and zoom (portrait and landscape).
 */
export function revealClue(app, { hs, clueId, title, img, target = '#btn-board', box = null } = {}) {
  const scene = app.scene;
  // a close-up that shows a hint stays open: then the light falls on the close-up picture itself
  const host = box && box.isConnected && box.getClientRects().length ? box : null;
  const rect0 = !host && hs && scene && scene.hotspotScreen ? scene.hotspotScreen(hs) : null;
  const uv = host ? [0.3, 0.28, 0.4, 0.44] : (rect0 && rect0.uv) || [0.38, 0.38, 0.24, 0.24];
  const [x, y, w, h] = uv;
  const cx = (x + w / 2) * 100, cy = (y + h / 2) * 100;
  const stage = host || (scene && scene.stage);
  let layer = document.getElementById('scene-reveal');
  if (!layer) layer = el('div', { id: 'scene-reveal', 'aria-hidden': 'true' });
  layer.classList.toggle('in-closeup', !!host);
  if (stage) stage.append(layer); else document.body.append(layer);
  const sr = Math.max(18, Math.max(w, h) * 100 * 2.2);
  layer.style.setProperty('--sx', cx + '%');
  layer.style.setProperty('--sy', cy + '%');
  layer.style.setProperty('--sr', sr + '%');
  layer.innerHTML = '';
  layer.append(
    el('div', { class: 'rv-veil' }),
    el('div', { class: 'rv-spot', style: { left: (x * 100) + '%', top: (y * 100) + '%', width: (w * 100) + '%', height: (h * 100) + '%' } },
      el('i', { class: 'rv-gleam' })));
  layer.classList.add('on');
  // the label lives in screen space next to the lit spot, so it stays readable when the whole room is small on a phone
  const old = document.getElementById('rv-label'); if (old) old.remove();
  const lab = el('div', { class: 'rv-label', id: 'rv-label', 'aria-live': 'polite', 'data-clue': clueId || '' }, title || '');
  document.body.append(lab);
  const place = () => {
    const hr = host && host.isConnected ? host.getBoundingClientRect() : null;
    const R = hr ? { left: hr.left + hr.width * x, top: hr.top + hr.height * y, width: hr.width * w, height: hr.height * h }
      : (hs && scene && scene.hotspotScreen ? scene.hotspotScreen(hs) : null);
    if (!R) { lab.style.left = '50%'; lab.style.top = '45%'; return; }
    const lw = lab.offsetWidth, lh = lab.offsetHeight, m = 8;
    let lx = R.left + R.width / 2 - lw / 2, ly = R.top + R.height + 10;
    if (ly + lh > innerHeight - m - 60) ly = R.top - lh - 10;          // no room below: above the spot
    lx = Math.max(m, Math.min(innerWidth - lw - m, lx)); ly = Math.max(m + 40, Math.min(innerHeight - lh - m, ly));
    lab.style.left = lx + 'px'; lab.style.top = ly + 'px';
  };
  place(); requestAnimationFrame(() => { place(); lab.classList.add('on'); });
  if (app.audio && !calm()) app.audio.sfx('sfx.clue');
  const hold = calm() ? 180 : 1150;
  // the label goes by itself; a tap anywhere skips the wait (the tap still does its own job underneath)
  let skip = null;
  const skipP = new Promise(r => { skip = () => r(); document.addEventListener('pointerdown', skip, { once: true, capture: true }); });
  return Promise.race([wait(hold), skipP.then(() => wait(60))]).then(() => {
    document.removeEventListener('pointerdown', skip, { capture: true });
    const hr = host && host.isConnected ? host.getBoundingClientRect() : null;
    const rect = hr ? { left: hr.left + hr.width * x, top: hr.top + hr.height * y, width: hr.width * w, height: hr.height * h }
      : hs && scene && scene.hotspotScreen ? scene.hotspotScreen(hs) : rect0;
    const from = rect ? { left: rect.left, top: rect.top, width: Math.max(24, rect.width), height: Math.max(24, rect.height) } : null;
    layer.classList.remove('on'); lab.classList.remove('on');
    setTimeout(() => { if (layer.parentNode) layer.remove(); if (lab.parentNode) lab.remove(); }, 450);
    return pickupFlight(app, from, img, target).then(() => {
      const btn = document.querySelector(target);
      const fab = document.querySelector('#fab');
      const tbtn = (btn && btn.getClientRects().length) ? btn : fab;
      if (tbtn) { tbtn.classList.add('pulse-badge'); setTimeout(() => tbtn.classList.remove('pulse-badge'), 1000); }
    });
  });
}

/** golden dust at a point */
export function burst(x, y, n = 12, color) {
  if (calm()) return;
  for (let i = 0; i < n; i++) {
    const p = el('i', { class: 'spark', style: { left: x + 'px', top: y + 'px', background: color || '' } });
    document.body.append(p);
    const ang = Math.random() * Math.PI * 2, r = 18 + Math.random() * 34;
    p.animate([{ transform: 'translate(-50%,-50%) scale(1)', opacity: 1 }, { transform: `translate(${Math.cos(ang) * r - 3}px,${Math.sin(ang) * r - 3}px) scale(.2)`, opacity: 0 }], { duration: 520 + Math.random() * 300, easing: 'ease-out' }).finished.then(() => p.remove());
  }
}

// ---------- flame and sparks on a canvas ----------
function flameCanvas(host) {
  const cv = el('canvas', { class: 'p-canvas' }); host.append(cv);
  const ctx = cv.getContext('2d'); let parts = [], flames = [], raf = 0, alive = true;
  const fit = () => { const r = host.getBoundingClientRect(); cv.width = Math.round(r.width * devicePixelRatio); cv.height = Math.round(r.height * devicePixelRatio); };
  fit();
  const S = () => cv.width / 400;
  const loop = () => {
    if (!alive) return;
    ctx.clearRect(0, 0, cv.width, cv.height); ctx.globalCompositeOperation = 'lighter';
    for (const f of flames) {          // flickering teardrop flame made of glowing blobs
      const x = f.x * cv.width, y = f.y * cv.height, s = S() * f.s * (0.9 + Math.random() * 0.2);
      for (let k = 0; k < 4; k++) {
        const g = ctx.createRadialGradient(x, y - s * (6 + k * 3), 0, x, y - s * (6 + k * 3), s * (14 - k * 2.5));
        g.addColorStop(0, k < 2 ? 'rgba(255,240,200,.9)' : 'rgba(255,180,70,.6)'); g.addColorStop(1, 'rgba(255,120,20,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(x + (Math.random() - 0.5) * s, y - s * (6 + k * 3), s * (6 - k), s * (12 - k * 2), 0, 0, Math.PI * 2); ctx.fill();
      }
      const halo = ctx.createRadialGradient(x, y - s * 8, 0, x, y - s * 8, s * 70); halo.addColorStop(0, 'rgba(255,170,60,.22)'); halo.addColorStop(1, 'rgba(255,140,40,0)');
      ctx.fillStyle = halo; ctx.fillRect(0, 0, cv.width, cv.height);
    }
    parts = parts.filter(p => (p.life -= 1) > 0);
    for (const p of parts) {
      p.vy += 0.12 * S(); p.x += p.vx; p.y += p.vy;
      ctx.fillStyle = `rgba(255,${180 + Math.random() * 60 | 0},90,${p.life / p.max})`;
      ctx.fillRect(p.x, p.y, 2.2 * S(), 2.2 * S());
    }
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);
  return {
    sparks(u, v, n = 24) { for (let i = 0; i < n; i++) { const ang = -Math.PI / 2 + (Math.random() - 0.5) * 2.6, sp = (2 + Math.random() * 5) * S(); parts.push({ x: u * cv.width, y: v * cv.height, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: 20 + Math.random() * 25 | 0, max: 45 }); } },
    flame(u, v, s = 1) { const f = { x: u, y: v, s }; flames.push(f); return f; },
    stop() { alive = false; cancelAnimationFrame(raf); cv.remove(); },
  };
}

/**
 * Play a process animation over a host element (the close-up). spec:
 *  motion: 'turn' | 'hook' | 'pry' | 'light' | 'search' | 'dials' | 'strike' | 'flint'
 *  bg, bgOpen: close-up photos (closed / open); tool: cut-out sprite url; at: [x%, y%] where the tool works
 *  flameAt: [x%, y%] tip of the tool for 'light'
 * Resolves when the action is done (about two seconds).
 */
export async function playProcess(app, host, spec) {
  const A = app.audio, at = spec.at || [50, 55], an = spec.anchor || [50, 50];
  const box = el('div', { class: 'proc m-' + spec.motion });
  const bg = el('div', { class: 'p-bg' + (spec.bg ? '' : ' none'), style: spec.bg ? { backgroundImage: `url(${spec.bg})` } : {} });
  const open = spec.bgOpen ? el('div', { class: 'p-open', style: { backgroundImage: `url(${spec.bgOpen})` } }) : null;
  // the tool: a wrapper pinned so that its working point (anchor: key bit, poker hook, knife tip) sits on `at`;
  // the picture inside moves and turns around that point
  const img = spec.tool ? el('img', { class: 'p-img', src: spec.tool, alt: '', style: { transformOrigin: `${an[0]}% ${an[1]}%` } }) : null;
  const tool = img ? el('div', { class: 'p-tool', style: { left: at[0] + '%', top: at[1] + '%', transform: `translate(${-an[0]}%, ${-an[1]}%)` } }, img) : null;
  const dark = el('div', { class: 'p-dark' });
  box.append(bg); if (open) box.append(open);
  if (spec.motion === 'light') box.append(dark);
  if (tool) box.append(tool);
  host.append(box);
  const fx = flameCanvas(box);
  const quick = calm() || !box.animate;
  // a tap on the close-up hurries the action along: nothing makes the player wait
  let skipped = false; const waiters = new Set();
  const wait = ms => skipped ? Promise.resolve() : new Promise(r => { const t = setTimeout(() => { waiters.delete(w); r(); }, ms), w = () => { clearTimeout(t); r(); }; waiters.add(w); });
  const hurry = () => { if (skipped) return; skipped = true; for (const w of [...waiters]) w(); waiters.clear(); try { box.getAnimations({ subtree: true }).forEach(a => { try { a.finish(); } catch (e) { /* not finishable */ } }); } catch (e) { /* no WAAPI */ } };
  host.addEventListener('pointerdown', hurry, { once: true });
  const T = (node, frames, o) => node && !quick ? node.animate(frames, Object.assign({ fill: 'forwards', easing: 'ease-in-out' }, o)) : null;
  const finish = async (ms = 200) => { await wait(ms); fx.stop(); box.classList.add('out'); setTimeout(() => box.remove(), 400); };
  // a point of the tool picture (in % of the picture) in % of the close-up, measured after layout
  const toolPoint = pt => {
    if (!img) return [at[0] / 100, at[1] / 100];
    const hb = box.getBoundingClientRect(), ib = tool.getBoundingClientRect();   // the resting place, not the moving picture
    return [(ib.left + ib.width * pt[0] / 100 - hb.left) / hb.width, (ib.top + ib.height * pt[1] / 100 - hb.top) / hb.height];
  };
  if (quick) {
    A.sfx({ turn: 'sfx.unlock', hook: 'sfx.scrape', pry: 'sfx.pry', light: 'sfx.match', search: 'sfx.rustle', dials: 'sfx.unlock', strike: 'sfx.match', flint: 'sfx.flint', open: 'sfx.tap' }[spec.motion] || 'sfx.tap');
    if (open) open.style.opacity = 1;
    await wait(300); await finish(0); return;
  }
  const reveal = (d = 600, delay = 0) => { T(open, [{ opacity: 0, transform: 'scale(1.03)' }, { opacity: 1, transform: 'scale(1)' }], { duration: d, delay }); T(bg, [{ filter: 'brightness(1)' }, { filter: 'brightness(.8)' }], { duration: d, delay }); };
  const shake = (node, delay) => T(node, [{ transform: 'translate(0,0)' }, { transform: 'translate(-3px,1px)' }, { transform: 'translate(3px,-1px)' }, { transform: 'translate(-2px,0)' }, { transform: 'translate(0,0)' }], { duration: 260, delay, fill: 'none' });
  const K = (o, tr, op = 1) => ({ offset: o, transform: tr, opacity: op });
  switch (spec.motion) {
    case 'turn': {   // key comes in, slides into the keyhole, turns a quarter around it, lid gives
      T(img, [K(0, 'translate(35%, 45%) rotate(-25deg) scale(1.2)', 0), K(0.35, 'translate(0,0) rotate(0deg) scale(1)'), K(0.5, 'translate(0,0) rotate(0deg) scale(.94)'),
        K(0.8, 'translate(0,0) rotate(80deg) scale(.94)'), K(0.9, 'translate(0,0) rotate(80deg) scale(.94)'), K(1, 'translate(0,0) rotate(80deg) scale(.94)', 0)], { duration: 2300 });
      await wait(900); A.sfx('sfx.dial'); await wait(700); A.sfx('sfx.unlock'); shake(bg, 0);
      await wait(500); A.sfx('sfx.lid'); reveal(700); await finish(900); break;
    }
    case 'hook': {   // poker comes in, its hook catches the handle, drags the damper aside; warm glow from the mouth
      T(img, [K(0, 'translate(30%, 40%) rotate(20deg)', 0), K(0.3, 'translate(0,0) rotate(6deg)'), K(0.42, 'translate(0,0) rotate(-6deg)'),
        K(0.8, 'translate(-55%, 4%) rotate(-10deg)'), K(0.9, 'translate(-60%, 4%) rotate(-10deg)'), K(1, 'translate(-60%, 4%) rotate(-10deg)', 0)], { duration: 2600 });
      await wait(950); A.sfx('sfx.tap'); await wait(250); A.sfx('sfx.scrape');
      T(bg, [{ transform: 'translateX(0)' }, { transform: 'translateX(-5%)' }], { duration: 900 });
      reveal(900, 300); await wait(700); fx.sparks(at[0] / 100, at[1] / 100, 14); A.sfx('sfx.fire'); await finish(900); break;
    }
    case 'pry': {    // knife tip into the gap, levered: wood jumps
      T(img, [K(0, 'translate(30%,-20%) rotate(-30deg)', 0), K(0.35, 'translate(0,0) rotate(-6deg)'), K(0.5, 'translate(0,0) rotate(-6deg)'),
        K(0.72, 'translate(0,-6%) rotate(16deg)'), K(0.88, 'translate(0,-6%) rotate(16deg)'), K(1, 'translate(0,-6%) rotate(16deg)', 0)], { duration: 2200 });
      await wait(1000); A.sfx('sfx.pry'); await wait(450); shake(bg, 0); fx.sparks(at[0] / 100, at[1] / 100, 6); reveal(600); await finish(900); break;
    }
    case 'light': {  // lit candle / lamp carried into the dark, light spreads from the flame
      T(img, [K(0, 'translate(0, 30%) scale(.92)', 0), K(0.5, 'translate(0,0) scale(1)'), K(1, 'translate(0,0) scale(1)')], { duration: 1200 });
      await wait(30);
      const fp = toolPoint(spec.flame || [50, 5]);
      const f = fx.flame(fp[0], fp[1] + 0.02, 0.9);
      box.style.setProperty('--fx', fp[0] * 100 + '%'); box.style.setProperty('--fy', fp[1] * 100 + '%');
      A.sfx('sfx.flame');
      await growHole(dark, 2000); f.s = 1.1; await finish(500); break;
    }
    case 'search': { // the cloth bulges under a groping hand
      T(bg, [{ transform: 'scale(1) skewX(0)' }, { transform: 'scale(1.03) skewX(1.5deg)' }, { transform: 'scale(1.01) skewX(-1.5deg)' }, { transform: 'scale(1.03) skewX(1deg)' }, { transform: 'scale(1) skewX(0)' }], { duration: 1300 });
      A.sfx('sfx.rustle'); await wait(650); A.sfx('sfx.rustle'); await finish(700); break;
    }
    case 'dials': {  // mechanism clicks, lid jumps open
      A.sfx('sfx.unlock'); shake(bg, 100);
      T(bg, [{ filter: 'brightness(1)' }, { filter: 'brightness(1.35)' }, { filter: 'brightness(1)' }], { duration: 700 });
      await wait(450); A.sfx('sfx.lid'); reveal(600); await finish(700); break;
    }
    case 'strike': case 'flint': {   // a match or the flint strikes, sparks, the wick catches
      T(img, [K(0, 'translate(25%,-40%) rotate(-15deg)', 0), K(0.3, 'translate(0,0) rotate(0deg)'), K(0.45, 'translate(-35%,12%) rotate(-10deg)'), K(0.6, 'translate(0,0) rotate(0deg)'),
        K(0.85, 'translate(-20%,6%) rotate(-5deg)'), K(1, 'translate(-20%,6%) rotate(-5deg)', 0)], { duration: 1900 });
      await wait(700); A.sfx(spec.motion === 'flint' ? 'sfx.flint' : 'sfx.match');
      const sp = toolPoint(spec.anchor || [50, 50]); fx.sparks(sp[0], sp[1], 30);
      await wait(380); if (spec.motion === 'flint') { const sp2 = toolPoint(spec.anchor || [50, 50]); fx.sparks(sp2[0], sp2[1], 22); }
      const w = spec.wick || at;
      const fl = fx.flame(w[0] / 100, w[1] / 100, 0.15); A.sfx('sfx.flame');
      for (let k = 0; k < 14; k++) { await wait(45); fl.s = Math.min(1, fl.s + 0.07); }
      await finish(600); break;
    }
    case 'open': { reveal(650); T(bg, [{ transform: 'scale(1)' }, { transform: 'scale(1.02)' }], { duration: 650 }); await finish(700); break; }
    default: await finish(300);
  }
}

function growHole(node, ms) {
  return new Promise(res => {
    const t0 = performance.now();
    const step = t => { const u = Math.min(1, (t - t0) / ms), r = u < 0.3 ? u / 0.3 * 6 : 6 + Math.pow((u - 0.3) / 0.7, 1.6) * 140; node.style.setProperty('--r', r + '%'); if (u < 1) requestAnimationFrame(step); else res(); };
    requestAnimationFrame(step);
  });
}
